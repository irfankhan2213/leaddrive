import test from 'node:test';
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Lead, LeadModelState, OutreachEvent } from '../types';
import type * as LeadModelModule from '../lead-model';

const {
  buildLearnedSearchGuidance,
  createEmptyLeadModel,
  extractLeadFeatures,
  isLocalPythonTrainerAvailable,
  LEAD_FEATURE_NAMES,
  loadUserLeadModel,
  predictLeadQuality,
  retrainUserLeadModel,
  saveUserLeadModel,
  toLeadModelSummary,
  trainLeadModel,
  tryRunLocalPythonTrainer,
} = (await import(new URL('../lead-model.ts', import.meta.url).href)) as typeof LeadModelModule;

function makeLead(overrides: Partial<Lead> & { id: string }): Lead {
  return {
    company_name: 'Test Co',
    niche: 'Local Services',
    source: 'google_maps',
    status: 'qualified',
    fit_score: 70,
    weakness: 'Missing booking CTA',
    qualification_reason: 'Test lead',
    signals: [],
    demo_type: 'website',
    demo_prompt: '',
    outreach_subject: 'Quick idea',
    outreach_body: 'Hi there',
    opens: 0,
    clicks: 0,
    replies: 0,
    created_at: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

test('extractLeadFeatures extracts all 13 normalized features from fields and signals', () => {
  const lead = makeLead({
    id: 'l-features',
    niche: 'Cosmetic Dental Clinic',
    email: 'owner@brightsmile.com',
    phone: '+1 512 555 0199',
    website_url: 'https://brightsmile.com',
    instagram_url: 'https://instagram.com/brightsmile',
    linkedin_url: 'https://linkedin.com/company/brightsmile',
    rating: 4.8,
    reviews_count: 180,
    weakness: 'Mobile performance is weak enough to lose high-intent visitors.',
    signals: [
      { label: 'Performance', value: '38/100', severity: 'critical' },
      { label: 'SEO', value: '62/100', severity: 'warning' },
      { label: 'Mobile viewport', value: 'Missing responsive viewport signal', severity: 'critical' },
      { label: 'Conversion CTA', value: 'No obvious booking/demo CTA detected', severity: 'critical' },
      { label: 'Architecture', value: 'SPA layout detected', severity: 'warning' },
    ],
  });

  const features = extractLeadFeatures(lead);

  for (const name of LEAD_FEATURE_NAMES) {
    assert.equal(typeof features[name], 'number', `feature ${name} should be numeric`);
  }
  assert.equal(features.has_email, 1);
  assert.equal(features.has_phone, 1);
  assert.equal(features.has_website, 1);
  assert.equal(features.has_instagram, 1);
  assert.equal(features.has_linkedin, 1);
  assert.ok(features.rating_norm > 0.9 && features.rating_norm <= 1);
  assert.ok(features.reviews_log > 0.5 && features.reviews_log <= 1);
  assert.equal(features.low_perf, 1);
  assert.equal(features.low_seo, 1);
  assert.equal(features.no_viewport, 1);
  assert.equal(features.no_booking_cta, 1);
  assert.equal(features.is_spa, 1);
  assert.equal(features.high_ticket_niche, 1);
});

test('trainLeadModel separates hot/converted leads from cold/skipped leads and generates guidance', () => {
  const leads: Lead[] = [
    // Winning leads: Dental / Austin / Google Maps / high-ticket + email + low perf + no booking CTA
    makeLead({
      id: 'win-1',
      company_name: 'Austin Dental Studio',
      niche: 'Dental Clinics',
      city: 'Austin',
      source: 'google_maps',
      matched_keyword: 'cosmetic dentist Austin',
      email: 'team@austindental.com',
      phone: '512-555-0101',
      website_url: 'https://austindental.com',
      rating: 4.9,
      reviews_count: 240,
      status: 'converted',
      hot_rating: 'hot',
      weakness: 'No obvious booking CTA on mobile',
      signals: [
        { label: 'Performance', value: '42/100', severity: 'critical' },
        { label: 'Conversion CTA', value: 'No obvious booking/demo CTA detected', severity: 'critical' },
      ],
    }),
    makeLead({
      id: 'win-2',
      company_name: 'Lone Star Orthodontics',
      niche: 'Dental Clinics',
      city: 'Austin',
      source: 'google_maps',
      matched_keyword: 'cosmetic dentist Austin',
      email: 'hello@lonestarortho.com',
      phone: '512-555-0102',
      website_url: 'https://lonestarortho.com',
      rating: 4.7,
      reviews_count: 150,
      status: 'replied',
      replies: 1,
      weakness: 'Mobile performance is weak enough to lose visitors',
      signals: [
        { label: 'Performance', value: '45/100', severity: 'critical' },
        { label: 'Conversion CTA', value: 'No obvious booking/demo CTA detected', severity: 'critical' },
      ],
    }),
    makeLead({
      id: 'win-3',
      company_name: 'Hill Country Med Spa',
      niche: 'Med Spa',
      city: 'Austin',
      source: 'google_maps',
      matched_keyword: 'med spa Austin',
      email: 'care@hillcountryspa.com',
      phone: '512-555-0103',
      website_url: 'https://hillcountryspa.com',
      rating: 4.8,
      reviews_count: 190,
      status: 'outreach_sent',
      hot_rating: 'hot',
      weakness: 'No obvious booking CTA detected',
      signals: [
        { label: 'Performance', value: '48/100', severity: 'critical' },
        { label: 'Conversion CTA', value: 'No obvious booking/demo CTA detected', severity: 'critical' },
      ],
    }),
    makeLead({
      id: 'win-4',
      company_name: 'Barton Creek Implant Center',
      niche: 'Dental Clinics',
      city: 'Austin',
      source: 'google_maps',
      matched_keyword: 'cosmetic dentist Austin',
      email: 'info@bartoncreekdental.com',
      phone: '512-555-0104',
      website_url: 'https://bartoncreekdental.com',
      rating: 4.9,
      reviews_count: 310,
      status: 'qualified',
      weakness: 'Slow mobile performance and missing booking flow',
      signals: [{ label: 'Performance', value: '40/100', severity: 'critical' }],
    }),
    // Losing leads: generic retail / Dallas / csv / missing email/phone / cold or skipped
    makeLead({
      id: 'loss-1',
      company_name: 'Bob Gift Shop',
      niche: 'Gift Shop',
      city: 'Dallas',
      source: 'csv',
      matched_keyword: 'gift shop Dallas',
      rating: 3.1,
      reviews_count: 4,
      status: 'skipped',
      hot_rating: 'cold',
      weakness: 'Modern fast website already has booking',
      signals: [{ label: 'Performance', value: '92/100', severity: 'positive' }],
    }),
    makeLead({
      id: 'loss-2',
      company_name: 'Metro Bakery',
      niche: 'Bakery',
      city: 'Dallas',
      source: 'csv',
      matched_keyword: 'bakery Dallas',
      rating: 3.4,
      reviews_count: 6,
      status: 'skipped',
      weakness: 'General layout polish',
      signals: [{ label: 'Performance', value: '90/100', severity: 'positive' }],
    }),
    makeLead({
      id: 'loss-3',
      company_name: 'Corner Laundromat',
      niche: 'Laundromat',
      city: 'Dallas',
      source: 'csv',
      matched_keyword: 'laundromat Dallas',
      rating: 2.9,
      reviews_count: 2,
      status: 'outreach_sent',
      hot_rating: 'cold',
      weakness: 'Minor copy tweak',
      signals: [{ label: 'Performance', value: '88/100', severity: 'positive' }],
    }),
    makeLead({
      id: 'loss-4',
      company_name: 'Quick Print Kiosk',
      niche: 'Printing',
      city: 'Dallas',
      source: 'csv',
      matched_keyword: 'printing Dallas',
      rating: 3.2,
      reviews_count: 5,
      status: 'outreach_sent',
      suppressed: true,
      weakness: 'Minor spacing tweak',
      signals: [{ label: 'Performance', value: '94/100', severity: 'positive' }],
    }),
    // Unlabeled lead should be ignored in sampleCount
    makeLead({
      id: 'unlabeled-1',
      company_name: 'Fresh Prospect',
      niche: 'Dental Clinics',
      status: 'new',
    }),
  ];

  // win-4 gains positive label via outreach conversion event
  const events: OutreachEvent[] = [
    {
      id: 'evt-1',
      lead_id: 'win-4',
      event_type: 'converted',
      created_at: '2026-01-02T00:00:00.000Z',
    },
  ];

  const model = trainLeadModel(leads, events);

  assert.equal(model.sampleCount, 8);
  assert.equal(model.positiveCount, 4);
  assert.ok(model.accuracy >= 0.85, `Expected high training accuracy, got ${model.accuracy}`);
  assert.ok(model.weights.has_email > 0, 'has_email should have positive weight');
  assert.ok(model.weights.high_ticket_niche > 0, 'high_ticket_niche should have positive weight');

  // Predict on unseen hot-profile vs cold-profile lead
  const hotCandidate = makeLead({
    id: 'test-hot',
    company_name: 'Zilker Dental Care',
    niche: 'Dental Clinics',
    city: 'Austin',
    source: 'google_maps',
    matched_keyword: 'cosmetic dentist Austin',
    email: 'dr@zilkerdental.com',
    phone: '512-555-0199',
    website_url: 'https://zilkerdental.com',
    rating: 4.8,
    reviews_count: 200,
    weakness: 'Slow mobile performance and missing booking CTA',
    signals: [
      { label: 'Performance', value: '41/100', severity: 'critical' },
      { label: 'Conversion CTA', value: 'No obvious booking/demo CTA detected', severity: 'critical' },
    ],
  });

  const coldCandidate = makeLead({
    id: 'test-cold',
    company_name: 'Random Copy Shop',
    niche: 'Printing',
    city: 'Dallas',
    source: 'csv',
    matched_keyword: 'printing Dallas',
    rating: 3.0,
    reviews_count: 3,
    weakness: 'Minor copy tweak',
    signals: [{ label: 'Performance', value: '95/100', severity: 'positive' }],
  });

  const hotPred = predictLeadQuality(hotCandidate, model);
  const coldPred = predictLeadQuality(coldCandidate, model);

  assert.ok(hotPred.score >= 75, `Expected hot candidate score >= 75, got ${hotPred.score}`);
  assert.ok(coldPred.score <= 30, `Expected cold candidate score <= 30, got ${coldPred.score}`);
  assert.ok(hotPred.probability > coldPred.probability + 0.4);
  assert.ok(hotPred.reasons.length >= 2);
  assert.ok(coldPred.reasons.length >= 1);

  // Verify Laplace-smoothed segment stats & search guidance
  const guidance = buildLearnedSearchGuidance(model);
  assert.ok(guidance.boostNiches.includes('Dental Clinics'));
  assert.ok(guidance.boostKeywords.includes('cosmetic dentist Austin'));
  assert.ok(guidance.boostCities.includes('Austin'));
  assert.ok(guidance.summary.includes('Dental Clinics'));
  assert.ok(guidance.summary.includes('Austin'));

  const summary = toLeadModelSummary(model);
  assert.equal(summary.isTrained, true);
  assert.equal(summary.calibrationStage, 'warming');
  assert.ok(summary.topPositiveDrivers.length > 0);
  assert.equal(summary.topNiches[0].label, 'Dental Clinics');
  assert.ok(summary.topNiches[0].winRate > 0.7 && summary.topNiches[0].winRate < 1);
  // Single-sample segments (Med Spa has total=1) must not be boosted into guidance
  assert.ok(!guidance.boostNiches.includes('Med Spa'));
});

test('calibrationStage transitions cold_start -> warming -> calibrated, demoLift computes demo vs no-demo win rates, and cold-start guidance stays empty', () => {
  // Cold start (< 5 samples): guidance must remain empty even with 100% wins
  const coldStartLeads: Lead[] = [
    makeLead({ id: 'cs-1', niche: 'Law Firms', city: 'Chicago', matched_keyword: 'injury lawyer', hot_rating: 'hot', demo_url: 'https://demo.example.com/1' }),
    makeLead({ id: 'cs-2', niche: 'Law Firms', city: 'Chicago', matched_keyword: 'injury lawyer', hot_rating: 'hot', demo_url: 'https://demo.example.com/2' }),
    makeLead({ id: 'cs-3', niche: 'Bakery', city: 'Miami', matched_keyword: 'bakery', hot_rating: 'cold' }),
  ];
  const coldStartModel = trainLeadModel(coldStartLeads);
  const coldStartSummary = toLeadModelSummary(coldStartModel);
  assert.equal(coldStartSummary.calibrationStage, 'cold_start');
  assert.equal(coldStartSummary.searchGuidance.summary, '');
  assert.deepEqual(coldStartSummary.searchGuidance.boostNiches, []);
  assert.deepEqual(coldStartSummary.demoLift, {
    withDemoWinRate: 1,
    withoutDemoWinRate: 0,
    withDemoCount: 2,
    withoutDemoCount: 1,
  });

  // Calibrated (>= 20 samples) with mixed demo vs no-demo outcomes
  const calibratedLeads: Lead[] = [];
  for (let i = 0; i < 10; i++) {
    calibratedLeads.push(
      makeLead({
        id: `cal-demo-win-${i}`,
        niche: 'Dental Clinics',
        city: 'Austin',
        matched_keyword: 'dentist Austin',
        email: `win${i}@dental.com`,
        demo_url: `https://demo.example.com/${i}`,
        hot_rating: i < 8 ? 'hot' : 'cold',
      })
    );
  }
  for (let i = 0; i < 10; i++) {
    calibratedLeads.push(
      makeLead({
        id: `cal-nodemo-${i}`,
        niche: 'Bakery',
        city: 'Dallas',
        matched_keyword: 'bakery Dallas',
        hot_rating: i < 2 ? 'hot' : 'cold',
      })
    );
  }

  const calibratedModel = trainLeadModel(calibratedLeads);
  const calibratedSummary = toLeadModelSummary(calibratedModel);
  assert.equal(calibratedSummary.calibrationStage, 'calibrated');
  assert.equal(calibratedSummary.sampleCount, 20);
  assert.deepEqual(calibratedSummary.demoLift, {
    withDemoWinRate: 0.8,
    withoutDemoWinRate: 0.2,
    withDemoCount: 10,
    withoutDemoCount: 10,
  });
  assert.ok(calibratedSummary.searchGuidance.boostNiches.includes('Dental Clinics'));
  assert.ok(!calibratedSummary.searchGuidance.boostNiches.includes('Bakery'));
});

test('predictLeadQuality falls back cleanly on untrained empty model', () => {
  const empty = createEmptyLeadModel();
  const lead = makeLead({
    id: 'prior-1',
    niche: 'HVAC Services',
    email: 'dispatch@coolair.com',
    website_url: 'https://coolair.com',
    rating: 4.6,
    reviews_count: 85,
  });

  const pred = predictLeadQuality(lead, empty);
  assert.ok(pred.score >= 1 && pred.score <= 100);
  assert.ok(pred.probability > 0 && pred.probability < 1);
  assert.ok(pred.reasons.length >= 1);
  assert.equal(buildLearnedSearchGuidance(empty).summary, '');
});

test('loadUserLeadModel, saveUserLeadModel, and retrainUserLeadModel handle missing table gracefully and persist when available', async () => {
  const missingTableClient = {
    from(table: string) {
      if (table === 'lead_models') {
        return {
          select() {
            return {
              eq() {
                return {
                  async maybeSingle() {
                    return {
                      data: null,
                      error: { message: 'relation "public.lead_models" does not exist' },
                    };
                  },
                };
              },
            };
          },
          async upsert() {
            return { error: { message: 'Could not find the table public.lead_models in the schema cache' } };
          },
        };
      }
      throw new Error(`Unexpected table ${table}`);
    },
  } as unknown as SupabaseClient;

  const loadedFallback = await loadUserLeadModel('user-1', missingTableClient);
  assert.equal(loadedFallback.sampleCount, 0);

  const savedFallback = await saveUserLeadModel('user-1', loadedFallback, missingTableClient);
  assert.equal(savedFallback, false);

  // Working mock client for retrainUserLeadModel
  let persistedRow: Record<string, unknown> | null = null;
  const mockLeads = [
    makeLead({ id: 'a1', niche: 'Law Firms', city: 'Chicago', email: 'a@law.com', hot_rating: 'hot' }),
    makeLead({ id: 'a2', niche: 'Law Firms', city: 'Chicago', email: 'b@law.com', status: 'converted' }),
    makeLead({ id: 'a3', niche: 'Bakery', city: 'Miami', status: 'skipped', hot_rating: 'cold' }),
  ];
  const mockEvents = [{ id: 'e1', lead_id: 'a2', event_type: 'converted', created_at: '2026-01-02T00:00:00.000Z' }];

  const workingClient = {
    from(table: string) {
      if (table === 'leads') {
        return {
          select() {
            return {
              eq() {
                return {
                  order() {
                    return {
                      async limit() {
                        return { data: mockLeads, error: null };
                      },
                    };
                  },
                };
              },
            };
          },
        };
      }
      if (table === 'outreach_events') {
        return {
          select() {
            return {
              in() {
                return {
                  async limit() {
                    return { data: mockEvents, error: null };
                  },
                };
              },
            };
          },
        };
      }
      if (table === 'lead_models') {
        return {
          async upsert(row: Record<string, unknown>) {
            persistedRow = row;
            return { error: null };
          },
          select() {
            return {
              eq() {
                return {
                  async maybeSingle() {
                    return { data: persistedRow, error: null };
                  },
                };
              },
            };
          },
        };
      }
      throw new Error(`Unexpected table ${table}`);
    },
  } as unknown as SupabaseClient;

  const retrained = await retrainUserLeadModel(workingClient, 'user-1');
  assert.equal(retrained.sampleCount, 3);
  assert.equal(retrained.positiveCount, 2);
  assert.ok(persistedRow !== null);

  const reloaded = await loadUserLeadModel('user-1', workingClient);
  assert.equal(reloaded.sampleCount, 3);
  assert.equal(reloaded.positiveCount, 2);
  assert.equal(reloaded.segmentStats.niche['law firms'].wins, 2);
});

test('predictLeadQuality applies StandardScaler featureMeans/featureScales parity and surfaces trainer/metrics in summary and persistence', async () => {
  const pythonLikeModel: LeadModelState = {
    version: 1,
    trainer: 'python-sklearn',
    bias: 0.2,
    weights: {
      has_email: 1.5,
      high_ticket_niche: 1.0,
    },
    featureMeans: {
      has_email: 0.5,
      high_ticket_niche: 0.5,
    },
    featureScales: {
      has_email: 0.5,
      high_ticket_niche: 0.5,
    },
    segmentStats: {
      niche: {},
      source: {},
      city: {},
      matched_keyword: {},
      weakness: {},
    },
    baselineWinRate: 0.5,
    sampleCount: 12,
    positiveCount: 6,
    accuracy: 0.9167,
    metrics: {
      modelFamily: 'LogisticRegression(L2,StandardScaler)',
      rocAuc: 0.94,
      f1: 0.91,
      cvAccuracy: 0.9167,
      brierScore: 0.08,
      bestC: 1.0,
    },
    updatedAt: '2026-01-03T00:00:00.000Z',
  };

  // Lead with email (raw=1 -> z=+1) and high_ticket_niche (raw=1 -> z=+1)
  // Expected logit = 0.2 + 1.5*(1-0.5)/0.5 + 1.0*(1-0.5)/0.5 = 2.7 -> sigmoid(2.7) ~= 0.937
  const positiveLead = makeLead({
    id: 'scaled-pos',
    niche: 'Dental Clinics',
    email: 'owner@dental.com',
  });
  const posPred = predictLeadQuality(positiveLead, pythonLikeModel);
  const expectedPosProb = 1 / (1 + Math.exp(-2.7));
  assert.ok(Math.abs(posPred.probability - expectedPosProb) < 0.001);

  // Lead without email (raw=0 -> z=-1) and non-high-ticket niche (raw=0 -> z=-1)
  // Expected logit = 0.2 + 1.5*(-1) + 1.0*(-1) = -2.3 -> sigmoid(-2.3) ~= 0.0911
  const negativeLead = makeLead({
    id: 'scaled-neg',
    niche: 'Bakery',
    email: '',
  });
  const negPred = predictLeadQuality(negativeLead, pythonLikeModel);
  const expectedNegProb = 1 / (1 + Math.exp(2.3));
  assert.ok(Math.abs(negPred.probability - expectedNegProb) < 0.001);

  const summary = toLeadModelSummary(pythonLikeModel);
  assert.equal(summary.trainer, 'python-sklearn');
  assert.equal(summary.metrics?.rocAuc, 0.94);
  assert.equal(summary.metrics?.f1, 0.91);

  // Verify persistence round-trips trainer, featureMeans, featureScales, and metrics
  let storedRow: Record<string, unknown> | null = null;
  const memoryClient = {
    from() {
      return {
        async upsert(row: Record<string, unknown>) {
          storedRow = row;
          return { error: null };
        },
        select() {
          return {
            eq() {
              return {
                async maybeSingle() {
                  return { data: storedRow, error: null };
                },
              };
            },
          };
        },
      };
    },
  } as unknown as SupabaseClient;

  const ok = await saveUserLeadModel('user-scaled', pythonLikeModel, memoryClient);
  assert.equal(ok, true);
  const loaded = await loadUserLeadModel('user-scaled', memoryClient);
  assert.equal(loaded.trainer, 'python-sklearn');
  assert.equal(loaded.featureMeans?.has_email, 0.5);
  assert.equal(loaded.featureScales?.has_email, 0.5);
  assert.equal(loaded.metrics?.rocAuc, 0.94);
});

test('isLocalPythonTrainerAvailable and tryRunLocalPythonTrainer respect VERCEL/FORCE_TS_LEAD_MODEL opt-outs and fall back cleanly', async () => {
  const prevVercel = process.env.VERCEL;
  const prevForce = process.env.FORCE_TS_LEAD_MODEL;
  try {
    process.env.FORCE_TS_LEAD_MODEL = '1';
    assert.equal(isLocalPythonTrainerAvailable(), false);
    const forcedOff = await tryRunLocalPythonTrainer([makeLead({ id: 'fb-1', hot_rating: 'hot' })], []);
    assert.equal(forcedOff, null);

    delete process.env.FORCE_TS_LEAD_MODEL;
    process.env.VERCEL = '1';
    assert.equal(isLocalPythonTrainerAvailable(), false);
    const vercelOff = await tryRunLocalPythonTrainer([makeLead({ id: 'fb-2', hot_rating: 'hot' })], []);
    assert.equal(vercelOff, null);
  } finally {
    if (prevVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = prevVercel;
    if (prevForce === undefined) delete process.env.FORCE_TS_LEAD_MODEL;
    else process.env.FORCE_TS_LEAD_MODEL = prevForce;
  }
});
