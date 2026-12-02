import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  DigitalSignal,
  Lead,
  LeadModelCalibrationStage,
  LeadModelDemoLift,
  LeadModelFeatureWeight,
  LeadModelInsight,
  LeadModelMetrics,
  LeadModelSegmentKind,
  LeadModelSegmentStats,
  LeadModelState,
  LeadModelSummary,
  LeadModelTrainer,
  LearnedSearchGuidance,
  OutreachEvent,
} from '@/lib/types';

export const LEAD_FEATURE_NAMES = [
  'has_email',
  'has_phone',
  'has_website',
  'has_instagram',
  'has_linkedin',
  'rating_norm',
  'reviews_log',
  'low_perf',
  'low_seo',
  'no_viewport',
  'no_booking_cta',
  'is_spa',
  'high_ticket_niche',
] as const;

export type LeadFeatureName = (typeof LEAD_FEATURE_NAMES)[number];
export type LeadFeatureVector = Record<LeadFeatureName, number>;

export interface LeadPrediction {
  score: number;
  probability: number;
  reasons: string[];
}

interface FeatureMetadata {
  label: string;
  positiveWhenPresent: string;
  negativeWhenPresent: string;
  penaltyWhenMissing?: string;
}

const FEATURE_META: Record<LeadFeatureName, FeatureMetadata> = {
  has_email: {
    label: 'Email contact',
    positiveWhenPresent: 'Verified email contact',
    negativeWhenPresent: 'Email outreach underperforming',
    penaltyWhenMissing: 'Missing email contact',
  },
  has_phone: {
    label: 'Phone number',
    positiveWhenPresent: 'Direct phone number available',
    negativeWhenPresent: 'Phone contact underperforming',
    penaltyWhenMissing: 'Missing phone number',
  },
  has_website: {
    label: 'Website URL',
    positiveWhenPresent: 'Active website to audit & demo',
    negativeWhenPresent: 'Website presence negative signal',
    penaltyWhenMissing: 'No website URL',
  },
  has_instagram: {
    label: 'Instagram profile',
    positiveWhenPresent: 'Active Instagram presence',
    negativeWhenPresent: 'Instagram-sourced leads underperforming',
  },
  has_linkedin: {
    label: 'LinkedIn profile',
    positiveWhenPresent: 'LinkedIn profile available',
    negativeWhenPresent: 'LinkedIn presence negative signal',
  },
  rating_norm: {
    label: 'Review rating',
    positiveWhenPresent: 'Strong customer rating',
    negativeWhenPresent: 'Higher ratings converting less',
    penaltyWhenMissing: 'Low or missing review rating',
  },
  reviews_log: {
    label: 'Review volume',
    positiveWhenPresent: 'Established review volume',
    negativeWhenPresent: 'High review count underperforming',
    penaltyWhenMissing: 'Low review volume',
  },
  low_perf: {
    label: 'Slow performance',
    positiveWhenPresent: 'Slow mobile performance (strong redesign hook)',
    negativeWhenPresent: 'Slow performance leads converting less',
  },
  low_seo: {
    label: 'SEO gap',
    positiveWhenPresent: 'SEO gaps create clear upgrade hook',
    negativeWhenPresent: 'SEO gap leads converting less',
  },
  no_viewport: {
    label: 'Missing mobile viewport',
    positiveWhenPresent: 'Missing mobile viewport (urgent mobile fix)',
    negativeWhenPresent: 'Missing viewport leads converting less',
  },
  no_booking_cta: {
    label: 'Missing booking CTA',
    positiveWhenPresent: 'Missing booking CTA (clear conversion hook)',
    negativeWhenPresent: 'Missing booking CTA leads converting less',
  },
  is_spa: {
    label: 'SPA architecture',
    positiveWhenPresent: 'Client-rendered SPA layout',
    negativeWhenPresent: 'Client-rendered SPA converting less',
  },
  high_ticket_niche: {
    label: 'High-ticket niche',
    positiveWhenPresent: 'High-ticket commercial niche',
    negativeWhenPresent: 'High-ticket niche underperforming',
    penaltyWhenMissing: 'Lower-ticket niche',
  },
};

const PRIOR_WEIGHTS: LeadFeatureVector = {
  has_email: 0.9,
  has_phone: 0.45,
  has_website: 0.35,
  has_instagram: 0.15,
  has_linkedin: 0.2,
  rating_norm: 0.55,
  reviews_log: 0.4,
  low_perf: 0.5,
  low_seo: 0.35,
  no_viewport: 0.45,
  no_booking_cta: 0.65,
  is_spa: 0.05,
  high_ticket_niche: 0.75,
};

const PRIOR_BIAS = -1.35;
const MODEL_VERSION = 1;
const LAPLACE_ALPHA = 2;
const L2_LAMBDA = 0.04;
const LEARNING_RATE = 0.35;
const TRAINING_EPOCHS = 320;

const HIGH_TICKET_REGEX =
  /(law|legal|attorney|med|clinic|spa|dental|dentist|orthodont|roof|solar|hvac|plumb|electric|real estate|realtor|property|finance|wealth|consult|b2b|saas|agency|construct|remodel|cosmetic|implant|chiro|surger|dermat)/i;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function sigmoid(z: number): number {
  const safeZ = clamp(z, -20, 20);
  return 1 / (1 + Math.exp(-safeZ));
}

function logit(p: number): number {
  const safeP = clamp(p, 0.02, 0.98);
  return Math.log(safeP / (1 - safeP));
}

function createEmptySegmentStats(): LeadModelSegmentStats {
  return {
    niche: {},
    source: {},
    city: {},
    matched_keyword: {},
    weakness: {},
  };
}

/** Creates an empty, untrained lead model state. */
export function createEmptyLeadModel(): LeadModelState {
  return {
    version: MODEL_VERSION,
    bias: 0,
    weights: {},
    segmentStats: createEmptySegmentStats(),
    baselineWinRate: 0.5,
    sampleCount: 0,
    positiveCount: 0,
    accuracy: 0,
    updatedAt: new Date(0).toISOString(),
  };
}

function parseSignalNumericScore(value: string): number | null {
  const match = value.match(/(\d+(?:\.\d+)?)\s*(?:\/\s*100|%)/);
  if (match) {
    const parsed = Number(match[1]);
    return Number.isFinite(parsed) ? parsed : null;
  }
  const plain = Number(value.trim());
  return Number.isFinite(plain) ? plain : null;
}

function hasSignalMatching(signals: DigitalSignal[], predicate: (s: DigitalSignal) => boolean): boolean {
  return signals.some(predicate);
}

/** Extracts the 13 normalized numeric features from a lead record. */
export function extractLeadFeatures(lead: Partial<Lead>): LeadFeatureVector {
  const signals = Array.isArray(lead.signals) ? lead.signals : [];
  const weaknessText = `${lead.weakness || ''} ${lead.qualification_reason || ''}`.toLowerCase();

  const hasEmail = Boolean(lead.email && lead.email.trim()) ? 1 : 0;
  const hasPhone = Boolean(lead.phone && lead.phone.trim()) ? 1 : 0;
  const hasWebsite = Boolean(lead.website_url && lead.website_url.trim()) ? 1 : 0;
  const hasInstagram =
    Boolean(lead.instagram_url && lead.instagram_url.trim()) ||
    hasSignalMatching(signals, (s) => s.label.toLowerCase().includes('instagram'))
      ? 1
      : 0;
  const hasLinkedin =
    Boolean(lead.linkedin_url && lead.linkedin_url.trim()) ||
    hasSignalMatching(signals, (s) => s.label.toLowerCase().includes('linkedin'))
      ? 1
      : 0;

  const ratingNorm =
    typeof lead.rating === 'number' && Number.isFinite(lead.rating) && lead.rating > 0
      ? clamp(lead.rating / 5, 0, 1)
      : 0;

  const reviewsLog =
    typeof lead.reviews_count === 'number' && Number.isFinite(lead.reviews_count) && lead.reviews_count > 0
      ? clamp(Math.log1p(lead.reviews_count) / Math.log1p(500), 0, 1)
      : 0;

  const lowPerf =
    hasSignalMatching(signals, (s) => {
      if (!s.label.toLowerCase().startsWith('performance')) return false;
      const numeric = parseSignalNumericScore(s.value);
      return (numeric !== null && numeric < 60) || s.severity === 'critical';
    }) ||
    /(mobile performance|slow|page speed|load time|performance is weak)/i.test(weaknessText)
      ? 1
      : 0;

  const lowSeo =
    hasSignalMatching(signals, (s) => {
      if (!s.label.toLowerCase().startsWith('seo')) return false;
      const numeric = parseSignalNumericScore(s.value);
      return (numeric !== null && numeric < 80) || s.severity === 'critical' || s.severity === 'warning';
    }) ||
    /(seo fundamentals|meta description|page title|crawlable|local search visibility)/i.test(weaknessText)
      ? 1
      : 0;

  const isSpa = hasSignalMatching(signals, (s) =>
    /spa layout|spa client-rendered|single page app/i.test(`${s.label} ${s.value}`)
  )
    ? 1
    : 0;

  const noViewport =
    hasSignalMatching(signals, (s) => {
      const label = s.label.toLowerCase();
      const value = s.value.toLowerCase();
      return label.includes('viewport') && (value.includes('missing') || s.severity === 'critical') && !value.includes('spa');
    }) || /missing a responsive viewport|responsive mobile viewport/i.test(weaknessText)
      ? 1
      : 0;

  const noBookingCta =
    hasSignalMatching(signals, (s) => {
      const label = s.label.toLowerCase();
      const value = s.value.toLowerCase();
      return (
        (label.includes('conversion cta') || label.includes('booking')) &&
        (value.includes('no obvious') || value.includes('missing') || s.severity === 'critical')
      );
    }) || /(booking|consultation|demo cta|quote|appointment|capture)/i.test(weaknessText)
      ? 1
      : 0;

  const highTicketNiche = HIGH_TICKET_REGEX.test(`${lead.niche || ''} ${lead.matched_keyword || ''}`) ? 1 : 0;

  return {
    has_email: hasEmail,
    has_phone: hasPhone,
    has_website: hasWebsite,
    has_instagram: hasInstagram,
    has_linkedin: hasLinkedin,
    rating_norm: ratingNorm,
    reviews_log: reviewsLog,
    low_perf: lowPerf,
    low_seo: lowSeo,
    no_viewport: noViewport,
    no_booking_cta: noBookingCta,
    is_spa: isSpa,
    high_ticket_niche: highTicketNiche,
  };
}

/** Maps raw lead weakness & audit signals into a normalized weakness category label. */
export function classifyWeaknessPattern(lead: Partial<Lead>): string {
  const features = extractLeadFeatures(lead);
  const text = `${lead.weakness || ''} ${lead.qualification_reason || ''}`.toLowerCase();

  if (features.no_booking_cta) return 'Missing Booking / Quote CTA';
  if (features.low_perf) return 'Slow Mobile Performance';
  if (features.no_viewport) return 'Missing Mobile Viewport';
  if (features.low_seo) return 'Weak SEO Fundamentals';
  if (features.is_spa) return 'Client-Rendered SPA Layout';
  if (/could not be reliably loaded|unreachable|timeout|broken/i.test(text)) return 'Unreachable / Broken Website';
  if (/accessibility|tap target/i.test(text)) return 'Mobile Accessibility Gaps';
  if (/missing email|missing direct|contact info/i.test(text)) return 'Missing Direct Contact Info';
  if (/social|instagram|review|trust/i.test(text)) return 'Low Trust / Social Proof';

  const trimmed = (lead.weakness || '').trim();
  if (!trimmed) return 'General Conversion Gap';
  return trimmed.length > 48 ? `${trimmed.slice(0, 45).trimEnd()}...` : trimmed;
}

interface LabeledSample {
  lead: Partial<Lead>;
  features: LeadFeatureVector;
  y: number;
  weight: number;
}

function resolveLeadTrainingTarget(
  lead: Partial<Lead>,
  leadEvents: Partial<OutreachEvent>[]
): { y: number; weight: number } | null {
  const eventTypes = new Set(leadEvents.map((e) => e.event_type));

  if (lead.status === 'converted' || eventTypes.has('converted')) {
    return { y: 1.0, weight: 1.5 };
  }
  if (lead.hot_rating === 'hot') {
    return { y: 1.0, weight: 1.4 };
  }
  if (lead.hot_rating === 'cold') {
    return { y: 0.0, weight: 1.4 };
  }
  if (lead.suppressed || eventTypes.has('unsubscribed') || eventTypes.has('bounced')) {
    return { y: 0.0, weight: 1.3 };
  }
  if (lead.status === 'replied' || (lead.replies ?? 0) > 0 || eventTypes.has('replied')) {
    return { y: 1.0, weight: 1.3 };
  }
  if ((lead.clicks ?? 0) > 0 || eventTypes.has('clicked')) {
    return { y: 0.9, weight: 1.0 };
  }
  if (lead.hot_rating === 'warm') {
    return { y: 0.7, weight: 0.7 };
  }
  if (lead.status === 'skipped') {
    return { y: 0.0, weight: 1.0 };
  }
  if ((lead.opens ?? 0) > 0 || eventTypes.has('opened')) {
    return { y: 0.65, weight: 0.5 };
  }
  if (lead.status === 'outreach_sent' || eventTypes.has('sent')) {
    return { y: 0.0, weight: 0.5 };
  }

  return null;
}

function recordSegmentObservation(
  bucket: Record<string, { label: string; total: number; wins: number }>,
  rawValue: string | undefined,
  isWin: boolean
): void {
  const clean = (rawValue || '').trim();
  if (!clean) return;
  const key = clean.toLowerCase();
  const existing = bucket[key];
  if (existing) {
    existing.total += 1;
    if (isWin) existing.wins += 1;
  } else {
    bucket[key] = {
      label: clean,
      total: 1,
      wins: isWin ? 1 : 0,
    };
  }
}

function finalizeSegmentBucket(
  rawBucket: Record<string, { label: string; total: number; wins: number }>,
  kind: LeadModelSegmentKind,
  baselineWinRate: number
): Record<string, LeadModelInsight> {
  const result: Record<string, LeadModelInsight> = {};
  for (const [key, entry] of Object.entries(rawBucket)) {
    const winRate = (entry.wins + LAPLACE_ALPHA * baselineWinRate) / (entry.total + LAPLACE_ALPHA);
    const rawWinRate = entry.total > 0 ? entry.wins / entry.total : baselineWinRate;
    result[key] = {
      key,
      label: entry.label,
      kind,
      total: entry.total,
      wins: entry.wins,
      winRate: Number(winRate.toFixed(4)),
      rawWinRate: Number(rawWinRate.toFixed(4)),
      lift: Number((winRate - baselineWinRate).toFixed(4)),
    };
  }
  return result;
}

/**
 * Trains an L2-regularized logistic regression classifier + Laplace-smoothed
 * segment win-rate statistics from leads and outreach events.
 */
export function trainLeadModel(
  leads: Partial<Lead>[],
  events: Partial<OutreachEvent>[] = []
): LeadModelState {
  const eventsByLeadId = new Map<string, Partial<OutreachEvent>[]>();
  for (const evt of events) {
    if (!evt.lead_id) continue;
    const list = eventsByLeadId.get(evt.lead_id) || [];
    list.push(evt);
    eventsByLeadId.set(evt.lead_id, list);
  }

  const samples: LabeledSample[] = [];
  for (const lead of leads) {
    const leadEvents = lead.id ? eventsByLeadId.get(lead.id) || [] : [];
    const target = resolveLeadTrainingTarget(lead, leadEvents);
    if (!target) continue;
    samples.push({
      lead,
      features: extractLeadFeatures(lead),
      y: target.y,
      weight: target.weight,
    });
  }

  if (samples.length === 0) {
    return createEmptyLeadModel();
  }

  const positiveCount = samples.filter((s) => s.y >= 0.5).length;
  const baselineWinRate = positiveCount / samples.length;

  const weights: Record<string, number> = {};
  for (const name of LEAD_FEATURE_NAMES) {
    weights[name] = 0;
  }
  let bias = logit(baselineWinRate);

  const totalWeight = samples.reduce((sum, s) => sum + s.weight, 0) || 1;

  for (let epoch = 0; epoch < TRAINING_EPOCHS; epoch++) {
    const stepLr = LEARNING_RATE / (1 + 0.005 * epoch);
    let gradBias = 0;
    const gradW: Record<LeadFeatureName, number> = {
      has_email: 0,
      has_phone: 0,
      has_website: 0,
      has_instagram: 0,
      has_linkedin: 0,
      rating_norm: 0,
      reviews_log: 0,
      low_perf: 0,
      low_seo: 0,
      no_viewport: 0,
      no_booking_cta: 0,
      is_spa: 0,
      high_ticket_niche: 0,
    };

    for (const sample of samples) {
      let z = bias;
      for (const name of LEAD_FEATURE_NAMES) {
        z += weights[name] * sample.features[name];
      }
      const p = sigmoid(z);
      const err = (p - sample.y) * sample.weight;
      gradBias += err;
      for (const name of LEAD_FEATURE_NAMES) {
        gradW[name] += err * sample.features[name];
      }
    }

    bias -= stepLr * (gradBias / totalWeight);
    for (const name of LEAD_FEATURE_NAMES) {
      const regGrad = gradW[name] / totalWeight + L2_LAMBDA * weights[name];
      weights[name] -= stepLr * regGrad;
    }
  }

  // Round weights slightly for compact JSON persistence
  for (const name of LEAD_FEATURE_NAMES) {
    weights[name] = Number(weights[name].toFixed(5));
  }
  bias = Number(bias.toFixed(5));

  // Evaluate training accuracy
  let correct = 0;
  for (const sample of samples) {
    let z = bias;
    for (const name of LEAD_FEATURE_NAMES) {
      z += weights[name] * sample.features[name];
    }
    const predictedPositive = sigmoid(z) >= 0.5;
    const actualPositive = sample.y >= 0.5;
    if (predictedPositive === actualPositive) correct += 1;
  }
  const accuracy = Number((correct / samples.length).toFixed(4));

  // Compute Laplace-smoothed segment stats
  const rawSegments: Record<LeadModelSegmentKind, Record<string, { label: string; total: number; wins: number }>> = {
    niche: {},
    source: {},
    city: {},
    matched_keyword: {},
    weakness: {},
  };

  for (const sample of samples) {
    const isWin = sample.y >= 0.5;
    recordSegmentObservation(rawSegments.niche, sample.lead.niche, isWin);
    recordSegmentObservation(rawSegments.source, sample.lead.source, isWin);
    recordSegmentObservation(rawSegments.city, sample.lead.city, isWin);
    recordSegmentObservation(rawSegments.matched_keyword, sample.lead.matched_keyword, isWin);
    recordSegmentObservation(rawSegments.weakness, classifyWeaknessPattern(sample.lead), isWin);
  }

  // Compute demo vs no-demo win-rate lift across labeled leads
  let withDemoCount = 0;
  let withDemoWins = 0;
  let withoutDemoCount = 0;
  let withoutDemoWins = 0;
  for (const sample of samples) {
    const isWin = sample.y >= 0.5;
    const hasDemo = Boolean(
      (sample.lead.demo_url && sample.lead.demo_url.trim()) ||
        (sample.lead.v0_chat_id && sample.lead.v0_chat_id.trim()) ||
        sample.lead.status === 'demo_ready'
    );
    if (hasDemo) {
      withDemoCount += 1;
      if (isWin) withDemoWins += 1;
    } else {
      withoutDemoCount += 1;
      if (isWin) withoutDemoWins += 1;
    }
  }
  const demoLift: LeadModelDemoLift = {
    withDemoWinRate: withDemoCount > 0 ? Number((withDemoWins / withDemoCount).toFixed(4)) : 0,
    withoutDemoWinRate: withoutDemoCount > 0 ? Number((withoutDemoWins / withoutDemoCount).toFixed(4)) : 0,
    withDemoCount,
    withoutDemoCount,
  };

  const segmentStats: LeadModelSegmentStats = {
    niche: finalizeSegmentBucket(rawSegments.niche, 'niche', baselineWinRate),
    source: finalizeSegmentBucket(rawSegments.source, 'source', baselineWinRate),
    city: finalizeSegmentBucket(rawSegments.city, 'city', baselineWinRate),
    matched_keyword: finalizeSegmentBucket(rawSegments.matched_keyword, 'matched_keyword', baselineWinRate),
    weakness: finalizeSegmentBucket(rawSegments.weakness, 'weakness', baselineWinRate),
  };

  return {
    version: MODEL_VERSION,
    trainer: 'ts-online',
    bias,
    weights,
    segmentStats,
    baselineWinRate: Number(baselineWinRate.toFixed(4)),
    sampleCount: samples.length,
    positiveCount,
    accuracy,
    demoLift,
    metrics: {
      modelFamily: 'LogisticRegression(L2,TS)',
      cvAccuracy: accuracy,
    },
    updatedAt: new Date().toISOString(),
  };
}

function findMatchingSegmentInsights(
  lead: Partial<Lead>,
  segmentStats: LeadModelSegmentStats
): Array<{ kind: LeadModelSegmentKind; insight: LeadModelInsight }> {
  const matches: Array<{ kind: LeadModelSegmentKind; insight: LeadModelInsight }> = [];
  const lookups: Array<[LeadModelSegmentKind, string | undefined]> = [
    ['niche', lead.niche],
    ['source', lead.source],
    ['city', lead.city],
    ['matched_keyword', lead.matched_keyword],
    ['weakness', classifyWeaknessPattern(lead)],
  ];

  for (const [kind, rawVal] of lookups) {
    const key = (rawVal || '').trim().toLowerCase();
    if (!key) continue;
    const insight = segmentStats[kind]?.[key];
    if (insight && insight.total >= 2) {
      matches.push({ kind, insight });
    }
  }
  return matches;
}

/**
 * Predicts conversion likelihood for a lead using the trained model (or prior
 * baseline weights when untrained) plus segment lift adjustments, returning a
 * 1..100 score, raw probability, and human-readable explanation reasons.
 */
export function predictLeadQuality(lead: Partial<Lead>, model: LeadModelState): LeadPrediction {
  const isTrained = model.sampleCount >= 2 && Object.keys(model.weights || {}).length > 0;
  const activeWeights = isTrained ? model.weights : PRIOR_WEIGHTS;
  const activeBias = isTrained ? model.bias : PRIOR_BIAS;

  const features = extractLeadFeatures(lead);
  const hasScaler = Boolean(isTrained && model.featureMeans && model.featureScales);
  let z = activeBias;

  const reasonCandidates: Array<{ text: string; magnitude: number }> = [];

  for (const name of LEAD_FEATURE_NAMES) {
    const weight = activeWeights[name] ?? 0;
    const rawValue = features[name];
    let modelValue = rawValue;
    if (hasScaler) {
      const mean = model.featureMeans?.[name];
      const scale = model.featureScales?.[name];
      if (typeof mean === 'number' && Number.isFinite(mean)) {
        const safeScale = typeof scale === 'number' && Number.isFinite(scale) && scale > 1e-8 ? scale : 1;
        modelValue = (rawValue - mean) / safeScale;
      }
    }
    z += weight * modelValue;

    const meta = FEATURE_META[name];
    const impactMagnitude = hasScaler ? Math.abs(weight * modelValue) : Math.abs(weight * rawValue);
    if (rawValue >= 0.45 && Math.abs(weight) >= 0.15) {
      reasonCandidates.push({
        text: weight >= 0 ? meta.positiveWhenPresent : meta.negativeWhenPresent,
        magnitude: impactMagnitude,
      });
    } else if (rawValue < 0.2 && weight >= 0.25 && meta.penaltyWhenMissing) {
      reasonCandidates.push({
        text: meta.penaltyWhenMissing,
        magnitude: hasScaler ? Math.abs(weight * modelValue) : Math.abs(weight * 0.65),
      });
    }
  }

  // Apply bounded segment lift adjustment when trained on >= 4 samples
  if (isTrained && model.sampleCount >= 4 && model.segmentStats) {
    const segmentMatches = findMatchingSegmentInsights(lead, model.segmentStats);
    let segmentLogitDelta = 0;
    let bestSegment: { kind: LeadModelSegmentKind; insight: LeadModelInsight; lift: number } | null = null;

    for (const match of segmentMatches) {
      const lift = match.insight.lift ?? match.insight.winRate - model.baselineWinRate;
      segmentLogitDelta += clamp(lift * 1.1, -0.45, 0.45);
      if (!bestSegment || Math.abs(lift) > Math.abs(bestSegment.lift)) {
        bestSegment = { ...match, lift };
      }
    }

    z += clamp(segmentLogitDelta, -0.9, 0.9);

    if (bestSegment && Math.abs(bestSegment.lift) >= 0.08) {
      const pct = Math.round(bestSegment.insight.winRate * 100);
      const kindLabel = bestSegment.kind === 'matched_keyword' ? 'keyword' : bestSegment.kind;
      reasonCandidates.push({
        text:
          bestSegment.lift > 0
            ? `Proven ${kindLabel}: ${bestSegment.insight.label} (${pct}% win rate)`
            : `Lower-converting ${kindLabel}: ${bestSegment.insight.label} (${pct}% win rate)`,
        magnitude: Math.abs(bestSegment.lift) * 2.2,
      });
    }
  }

  const probability = Number(sigmoid(z).toFixed(4));
  const score = Math.round(clamp(probability * 100, 1, 100));

  const seen = new Set<string>();
  const reasons: string[] = [];
  for (const item of reasonCandidates.sort((a, b) => b.magnitude - a.magnitude)) {
    if (seen.has(item.text)) continue;
    seen.add(item.text);
    reasons.push(item.text);
    if (reasons.length >= 4) break;
  }

  if (reasons.length === 0) {
    reasons.push(isTrained ? 'Baseline model fit' : 'Prior heuristic fit (model untrained)');
  }

  return { score, probability, reasons };
}

export function getCalibrationStage(sampleCount: number): LeadModelCalibrationStage {
  if (sampleCount >= 20) return 'calibrated';
  if (sampleCount >= 5) return 'warming';
  return 'cold_start';
}

function selectTopWinningSegments(
  bucket: Record<string, LeadModelInsight> | undefined,
  baselineWinRate: number,
  limit = 3
): LeadModelInsight[] {
  if (!bucket) return [];
  return Object.values(bucket)
    .filter((item) => {
      const lift = item.lift ?? item.winRate - baselineWinRate;
      return item.total >= 2 && item.wins > 0 && lift > 0 && item.winRate > baselineWinRate;
    })
    .sort((a, b) => {
      if (Math.abs(b.winRate - a.winRate) > 0.01) return b.winRate - a.winRate;
      return b.wins - a.wins;
    })
    .slice(0, limit);
}

/**
 * Builds concise search guidance highlighting top winning niches, keywords,
 * cities, and sources to bias future query expansion. Guarded against cold-start
 * (< 5 labeled samples) and single-sample overfitting (requires total >= 2).
 */
export function buildLearnedSearchGuidance(model: LeadModelState): LearnedSearchGuidance {
  if (!model || getCalibrationStage(model.sampleCount) === 'cold_start') {
    return {
      summary: '',
      boostNiches: [],
      boostKeywords: [],
      boostCities: [],
      boostSources: [],
    };
  }

  const topNiches = selectTopWinningSegments(model.segmentStats?.niche, model.baselineWinRate, 3);
  const topKeywords = selectTopWinningSegments(
    model.segmentStats?.matched_keyword,
    model.baselineWinRate,
    3
  );
  const topCities = selectTopWinningSegments(model.segmentStats?.city, model.baselineWinRate, 3);
  const topSources = selectTopWinningSegments(model.segmentStats?.source, model.baselineWinRate, 3);

  const boostNiches = topNiches.map((i) => i.label);
  const boostKeywords = topKeywords.map((i) => i.label);
  const boostCities = topCities.map((i) => i.label);
  const boostSources = topSources.map((i) => i.label);

  const parts: string[] = [];
  if (boostNiches.length > 0) parts.push(`winning niches: ${boostNiches.join(', ')}`);
  if (boostKeywords.length > 0) parts.push(`high-converting keywords: ${boostKeywords.join(', ')}`);
  if (boostCities.length > 0) parts.push(`top cities: ${boostCities.join(', ')}`);
  if (boostSources.length > 0) parts.push(`best sources: ${boostSources.join(', ')}`);

  const summary =
    parts.length > 0
      ? `Learned from ${model.sampleCount} labeled leads (${Math.round(model.accuracy * 100)}% accuracy): favor ${parts.join('; ')}.`
      : '';

  return {
    summary,
    boostNiches,
    boostKeywords,
    boostCities,
    boostSources,
  };
}

function rankSegmentBucket(bucket: Record<string, LeadModelInsight> | undefined, limit = 5): LeadModelInsight[] {
  if (!bucket) return [];
  return Object.values(bucket)
    .sort((a, b) => {
      if (Math.abs(b.winRate - a.winRate) > 0.005) return b.winRate - a.winRate;
      if (b.total !== a.total) return b.total - a.total;
      return b.wins - a.wins;
    })
    .slice(0, limit);
}

/** Converts raw LeadModelState into the API/UI summary payload. */
export function toLeadModelSummary(model: LeadModelState): LeadModelSummary {
  const isTrained = model.sampleCount >= 2;
  const featureWeights: LeadModelFeatureWeight[] = LEAD_FEATURE_NAMES.map((name) => ({
    feature: name,
    label: FEATURE_META[name].label,
    weight: Number((model.weights[name] ?? 0).toFixed(3)),
  }));

  const topPositiveDrivers = featureWeights
    .filter((item) => item.weight > 0.02)
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 5);

  const topNegativeDrivers = featureWeights
    .filter((item) => item.weight < -0.02)
    .sort((a, b) => a.weight - b.weight)
    .slice(0, 5);

  return {
    sampleCount: model.sampleCount,
    positiveCount: model.positiveCount,
    accuracy: model.accuracy,
    baselineWinRate: model.baselineWinRate,
    isTrained,
    calibrationStage: getCalibrationStage(model.sampleCount),
    trainer: model.trainer ?? (isTrained ? 'ts-online' : undefined),
    demoLift: model.demoLift,
    metrics: model.metrics,
    updatedAt: model.updatedAt,
    topPositiveDrivers,
    topNegativeDrivers,
    topNiches: rankSegmentBucket(model.segmentStats?.niche),
    topSources: rankSegmentBucket(model.segmentStats?.source),
    topCities: rankSegmentBucket(model.segmentStats?.city),
    topKeywords: rankSegmentBucket(model.segmentStats?.matched_keyword),
    topWeaknesses: rankSegmentBucket(model.segmentStats?.weakness),
    searchGuidance: buildLearnedSearchGuidance(model),
  };
}

function isMissingLeadModelTableError(message: string): boolean {
  return /lead_models|schema cache|relation .* does not exist|could not find the table/i.test(message);
}

async function getAdminSupabaseSafe(): Promise<SupabaseClient | null> {
  try {
    const mod = await import('@/lib/supabase');
    return mod.getSupabaseAdmin();
  } catch {
    return null;
  }
}

function parseFeatureNumberMap(raw: unknown): Record<string, number> | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const out: Record<string, number> = {};
  let count = 0;
  for (const name of LEAD_FEATURE_NAMES) {
    const val = obj[name];
    if (typeof val === 'number' && Number.isFinite(val)) {
      out[name] = val;
      count += 1;
    }
  }
  return count > 0 ? out : undefined;
}

function deserializeModelRow(row: Record<string, unknown>): LeadModelState {
  const rawWeights = (row.weights && typeof row.weights === 'object' ? row.weights : {}) as Record<string, unknown>;
  const nestedFeatures =
    rawWeights.features && typeof rawWeights.features === 'object'
      ? (rawWeights.features as Record<string, unknown>)
      : rawWeights.weights && typeof rawWeights.weights === 'object'
        ? (rawWeights.weights as Record<string, unknown>)
        : rawWeights;

  const weights: Record<string, number> = {};
  for (const name of LEAD_FEATURE_NAMES) {
    const val = nestedFeatures[name];
    if (typeof val === 'number' && Number.isFinite(val)) {
      weights[name] = val;
    }
  }

  const rawSegments =
    row.segment_stats && typeof row.segment_stats === 'object'
      ? (row.segment_stats as Partial<LeadModelSegmentStats>)
      : {};

  const segmentStats: LeadModelSegmentStats = {
    niche: rawSegments.niche || {},
    source: rawSegments.source || {},
    city: rawSegments.city || {},
    matched_keyword: rawSegments.matched_keyword || {},
    weakness: rawSegments.weakness || {},
  };

  const sampleCount = typeof row.sample_count === 'number' ? row.sample_count : Number(row.sample_count) || 0;
  const accuracy = typeof row.accuracy === 'number' ? row.accuracy : Number(row.accuracy) || 0;
  const bias = typeof rawWeights.bias === 'number' ? rawWeights.bias : 0;
  const version = typeof rawWeights.version === 'number' ? rawWeights.version : MODEL_VERSION;
  const baselineWinRate = typeof rawWeights.baselineWinRate === 'number' ? rawWeights.baselineWinRate : 0.5;
  const positiveCount =
    typeof rawWeights.positiveCount === 'number'
      ? rawWeights.positiveCount
      : Math.round(baselineWinRate * sampleCount);
  const rawDemoLift =
    rawWeights.demoLift && typeof rawWeights.demoLift === 'object'
      ? (rawWeights.demoLift as Record<string, unknown>)
      : null;
  const demoLift: LeadModelDemoLift | undefined =
    rawDemoLift &&
    typeof rawDemoLift.withDemoWinRate === 'number' &&
    typeof rawDemoLift.withoutDemoWinRate === 'number' &&
    typeof rawDemoLift.withDemoCount === 'number' &&
    typeof rawDemoLift.withoutDemoCount === 'number'
      ? {
          withDemoWinRate: rawDemoLift.withDemoWinRate,
          withoutDemoWinRate: rawDemoLift.withoutDemoWinRate,
          withDemoCount: rawDemoLift.withDemoCount,
          withoutDemoCount: rawDemoLift.withoutDemoCount,
        }
      : undefined;

  const trainer: LeadModelTrainer | undefined =
    rawWeights.trainer === 'python-sklearn' || rawWeights.trainer === 'ts-online'
      ? rawWeights.trainer
      : undefined;
  const featureMeans = parseFeatureNumberMap(rawWeights.featureMeans);
  const featureScales = parseFeatureNumberMap(rawWeights.featureScales);
  const rawMetrics =
    rawWeights.metrics && typeof rawWeights.metrics === 'object'
      ? (rawWeights.metrics as Record<string, unknown>)
      : null;
  const metrics: LeadModelMetrics | undefined =
    rawMetrics && typeof rawMetrics.modelFamily === 'string'
      ? {
          modelFamily: rawMetrics.modelFamily,
          ...(typeof rawMetrics.rocAuc === 'number' ? { rocAuc: rawMetrics.rocAuc } : {}),
          ...(typeof rawMetrics.f1 === 'number' ? { f1: rawMetrics.f1 } : {}),
          ...(typeof rawMetrics.cvAccuracy === 'number' ? { cvAccuracy: rawMetrics.cvAccuracy } : {}),
          ...(typeof rawMetrics.brierScore === 'number' ? { brierScore: rawMetrics.brierScore } : {}),
          ...(typeof rawMetrics.bestC === 'number' ? { bestC: rawMetrics.bestC } : {}),
          ...(typeof rawMetrics.gbmBenchmarkAuc === 'number'
            ? { gbmBenchmarkAuc: rawMetrics.gbmBenchmarkAuc }
            : {}),
        }
      : undefined;

  const updatedAt = typeof row.updated_at === 'string' ? row.updated_at : new Date().toISOString();

  return {
    version,
    ...(trainer ? { trainer } : {}),
    bias,
    weights,
    ...(featureMeans ? { featureMeans } : {}),
    ...(featureScales ? { featureScales } : {}),
    segmentStats,
    baselineWinRate,
    sampleCount,
    positiveCount,
    accuracy,
    demoLift,
    ...(metrics ? { metrics } : {}),
    updatedAt,
  };
}

/**
 * Loads the persisted LeadModelState for a user, gracefully falling back to
 * an empty prior model if Supabase or the `lead_models` table is unavailable.
 */
export async function loadUserLeadModel(
  userId: string,
  supabaseClient?: SupabaseClient | null
): Promise<LeadModelState> {
  if (!userId) return createEmptyLeadModel();
  const supabase = supabaseClient ?? (await getAdminSupabaseSafe());
  if (!supabase) return createEmptyLeadModel();

  try {
    const { data, error } = await supabase
      .from('lead_models')
      .select('user_id, weights, segment_stats, sample_count, accuracy, updated_at')
      .eq('user_id', userId)
      .maybeSingle();

    if (error) {
      if (!isMissingLeadModelTableError(error.message)) {
        console.error(JSON.stringify({ level: 'error', context: 'loadUserLeadModel', message: error.message }));
      }
      return createEmptyLeadModel();
    }

    if (!data) return createEmptyLeadModel();
    return deserializeModelRow(data as Record<string, unknown>);
  } catch (err) {
    console.error(
      JSON.stringify({
        level: 'error',
        context: 'loadUserLeadModel',
        message: err instanceof Error ? err.message : String(err),
      })
    );
    return createEmptyLeadModel();
  }
}

/**
 * Persists a trained LeadModelState for a user. Returns false gracefully if
 * the `lead_models` table has not been migrated yet.
 */
export async function saveUserLeadModel(
  userId: string,
  model: LeadModelState,
  supabaseClient?: SupabaseClient | null
): Promise<boolean> {
  if (!userId) return false;
  const supabase = supabaseClient ?? (await getAdminSupabaseSafe());
  if (!supabase) return false;

  try {
    const { error } = await supabase.from('lead_models').upsert({
      user_id: userId,
      weights: {
        version: model.version,
        bias: model.bias,
        baselineWinRate: model.baselineWinRate,
        positiveCount: model.positiveCount,
        demoLift: model.demoLift,
        ...(model.trainer ? { trainer: model.trainer } : {}),
        ...(model.featureMeans ? { featureMeans: model.featureMeans } : {}),
        ...(model.featureScales ? { featureScales: model.featureScales } : {}),
        ...(model.metrics ? { metrics: model.metrics } : {}),
        features: model.weights,
      },
      segment_stats: model.segmentStats,
      sample_count: model.sampleCount,
      accuracy: model.accuracy,
      updated_at: model.updatedAt || new Date().toISOString(),
    });

    if (error) {
      if (!isMissingLeadModelTableError(error.message)) {
        console.error(JSON.stringify({ level: 'error', context: 'saveUserLeadModel', message: error.message }));
      }
      return false;
    }

    return true;
  } catch (err) {
    console.error(
      JSON.stringify({
        level: 'error',
        context: 'saveUserLeadModel',
        message: err instanceof Error ? err.message : String(err),
      })
    );
    return false;
  }
}

function getPythonTrainerPaths() {
  const root = process.cwd();
  const scriptPath = path.resolve(root, 'ml', 'train_lead_model.py');
  const venvUnix = path.resolve(root, 'ml', '.venv', 'bin', 'python');
  const venvWin = path.resolve(root, 'ml', '.venv', 'Scripts', 'python.exe');
  const pythonBin = fs.existsSync(venvUnix) ? venvUnix : fs.existsSync(venvWin) ? venvWin : 'python3';
  return { scriptPath, pythonBin };
}

/**
 * Returns true when running in a non-serverless environment with the local
 * Python training script present and TypeScript-only override disabled.
 */
export function isLocalPythonTrainerAvailable(): boolean {
  if (process.env.VERCEL || process.env.FORCE_TS_LEAD_MODEL === '1') {
    return false;
  }
  const { scriptPath } = getPythonTrainerPaths();
  return fs.existsSync(scriptPath);
}

/**
 * Attempts to train the lead model using the local Python scikit-learn script
 * via stdin/stdout JSON. Returns null gracefully if disabled, on Vercel, or
 * if Python/scikit-learn is unavailable or fails.
 */
export async function tryRunLocalPythonTrainer(
  leads: Partial<Lead>[],
  events: Partial<OutreachEvent>[] = []
): Promise<LeadModelState | null> {
  if (!isLocalPythonTrainerAvailable()) {
    return null;
  }

  const { scriptPath, pythonBin } = getPythonTrainerPaths();
  const payload = JSON.stringify({ leads, events });

  return new Promise<LeadModelState | null>((resolve) => {
    try {
      const child = execFile(
        pythonBin,
        [scriptPath, '--stdin'],
        { timeout: 15_000, maxBuffer: 4 * 1024 * 1024 },
        (err, stdout) => {
          if (err || !stdout) {
            resolve(null);
            return;
          }
          try {
            const parsed = JSON.parse(stdout) as Partial<LeadModelState>;
            if (
              parsed &&
              typeof parsed === 'object' &&
              parsed.trainer === 'python-sklearn' &&
              typeof parsed.sampleCount === 'number' &&
              parsed.weights &&
              typeof parsed.weights === 'object' &&
              parsed.segmentStats &&
              typeof parsed.segmentStats === 'object'
            ) {
              resolve(parsed as LeadModelState);
              return;
            }
          } catch {
            // Fall back to TS online trainer on malformed output
          }
          resolve(null);
        }
      );

      if (child.stdin) {
        child.stdin.on('error', () => {
          // Ignore EPIPE if subprocess exited immediately (e.g. missing sklearn)
        });
        child.stdin.end(payload);
      } else {
        resolve(null);
      }
    } catch {
      resolve(null);
    }
  });
}

/**
 * Retrains a user's LeadModelState from their stored `leads` and
 * `outreach_events`, preferring local Python scikit-learn when available
 * and falling back to pure TypeScript logistic regression, then persists
 * best-effort.
 */
export async function retrainUserLeadModel(
  supabase: SupabaseClient,
  userId: string
): Promise<LeadModelState> {
  if (!userId) return createEmptyLeadModel();

  const { data: leadsData, error: leadsError } = await supabase
    .from('leads')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(500);

  if (leadsError) {
    console.error(JSON.stringify({ level: 'error', context: 'retrainUserLeadModel:leads', message: leadsError.message }));
    return loadUserLeadModel(userId, supabase);
  }

  const leads = (leadsData || []) as Lead[];
  if (leads.length === 0) {
    const empty = createEmptyLeadModel();
    await saveUserLeadModel(userId, empty, supabase);
    return empty;
  }

  const leadIds = leads.map((l) => l.id).filter(Boolean);
  const events: OutreachEvent[] = [];

  for (let i = 0; i < leadIds.length; i += 200) {
    const chunk = leadIds.slice(i, i + 200);
    const { data: eventsData, error: eventsError } = await supabase
      .from('outreach_events')
      .select('id, lead_id, event_type, created_at, event_data')
      .in('lead_id', chunk)
      .limit(2000);

    if (eventsError) {
      console.warn(
        JSON.stringify({ level: 'warn', context: 'retrainUserLeadModel:events', message: eventsError.message })
      );
      break;
    }
    if (Array.isArray(eventsData)) {
      events.push(...(eventsData as OutreachEvent[]));
    }
  }

  const pythonModel = await tryRunLocalPythonTrainer(leads, events);
  const model = pythonModel ?? trainLeadModel(leads, events);
  await saveUserLeadModel(userId, model, supabase);
  return model;
}
