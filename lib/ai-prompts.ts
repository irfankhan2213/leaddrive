import type { Lead } from '@/lib/types';

export interface KeywordPromptOptions {
  audience: string;
  locations?: string;
  source?: string;
  learnedGuidance?: string;
  minQueries?: number;
  maxQueries?: number;
  strategyLabel?: string;
}

export interface LeadAnalysisPromptOptions {
  includeSignals?: boolean;
  prospectJson?: string;
}

/**
 * Builds the shared keyword/search-query expansion prompt used across
 * Gemini, Anthropic, and Vertex AI providers.
 */
export function buildKeywordGenerationPrompt(options: KeywordPromptOptions): string {
  const {
    audience,
    locations = '',
    source = 'google_maps',
    learnedGuidance,
    minQueries = 5,
    maxQueries = 8,
    strategyLabel
  } = options;

  const currentYear = new Date().getFullYear();
  const locationText = locations.trim() || 'Global';
  const guidanceBlock = learnedGuidance?.trim()
    ? `\nLearned Campaign Performance Guidance (favor patterns proven to convert when relevant to this audience):\n${learnedGuidance.trim()}\n`
    : '';
  const strategyLine = strategyLabel ? `\nTarget Strategy: ${strategyLabel}` : '';

  return `Generate ${minQueries} to ${maxQueries} highly realistic, high-intent discovery search queries to find cold prospects for an outreach campaign.

Target Context:
- Target audience / niche: ${audience}
- Locations: ${locationText}
- Lead source: ${source}${strategyLine}
${guidanceBlock}
Follow these query expansion strategies:
1. Current year & timeline queries (e.g. "${audience} ${currentYear} in ${locations.trim() || 'US'}")
2. Sub-niche & category variations (e.g. "${audience} services", "commercial ${audience}")
3. Registrations, directories & tracking lists (e.g. "${audience} directory", "top rated ${audience}")
4. High-intent commercial queries (e.g. "best ${audience} in ${locations.trim() || 'US'}")

Return ONLY a valid JSON array of ${minQueries} to ${maxQueries} string search queries (no markdown preamble):
["query 1", "query 2", "query 3", "query 4", "query 5"]`;
}

/**
 * Builds the shared AIDA conversion-audit and outreach copywriting prompt
 * used across Gemini, Anthropic, and Vertex AI lead analyzers.
 */
export function buildLeadAnalysisPrompt(lead: Lead, options: LeadAnalysisPromptOptions = {}): string {
  const { includeSignals = false } = options;
  const existingSignals = Array.isArray(lead.signals)
    ? lead.signals.map((s) => `${s.label}: ${s.value}`).join(', ')
    : '';

  const schemaFields = [
    `  "fit_score": 1-100`,
    `  "weakness": "specific digital presence weakness in 1 sentence"`,
    `  "qualification_reason": "why this prospect is worth a personalized demo"`,
    `  "outreach_subject": "2-6 word curiosity-driven subject line"`,
    `  "outreach_body": "AIDA-structured cold email under 120 words with {{demo_url}} placeholder"`
  ];

  if (includeSignals) {
    schemaFields.push(
      `  "signals": [{"label": "Signal Name", "value": "Short concrete finding", "severity": "positive|warning|critical"}]`
    );
  }

  return `You are an elite B2B conversion auditor and cold outreach copywriter. Analyze this prospect and generate a high-converting cold email using the AIDA framework.

FRAMEWORK: AIDA (Attention -> Interest -> Desire -> Action)
- Attention: Open with a specific observation about their business weakness (the trigger for outreach)
- Interest: Frame the business impact of this weakness in 1 sentence
- Desire: Introduce the custom demo as a PRIVATELY built exclusive asset, include a niche-specific social proof line (e.g. "businesses like yours typically see a 30-60% lift with this fix")
- Action: End with a zero-friction CTA like "Worth a quick look?" (NEVER "Schedule a call" or "Let's hop on a meeting")

RULES:
- Under 120 words total for outreach_body
- Use {{demo_url}} placeholder where the demo link goes
- Single-sentence paragraphs for mobile readability
- Never use "I hope this finds you well", "I wanted to reach out", or "touching base"
- Subject line must be 2-6 words, curiosity-driven (e.g. "Quick idea for {Company}", "Noticed this on {Company}'s site")
- The demo should feel like a gift, not a sales pitch — use language like "privately built", "put together for your team"
${includeSignals ? '- Include 3 to 4 concise audit signals in "signals"\n' : ''}
Return ONLY a valid JSON object:
{
${schemaFields.join(',\n')}
}

Prospect:
- Company Name: "${lead.company_name}"
- Website: "${lead.website_url || 'No Website'}"
- City: "${lead.city || 'Unknown'}"
- Niche: "${lead.niche || 'Local Business'}"
- Phone: "${lead.phone || 'Unknown'}"
- Rating / Reviews: ${lead.rating ? `${lead.rating}/5 (${lead.reviews_count || 0} reviews)` : 'None'}
- Existing Audit Signals: ${existingSignals || 'Standard audit'}
${options.prospectJson ? `\nFull Prospect JSON:\n${options.prospectJson}` : ''}`;
}

export function extractJsonObjectText(text: string): string {
  const trimmed = text.replace(/```json|```/g, '').trim();
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start === -1 || end === -1 || end < start) return '{}';
  return trimmed.slice(start, end + 1);
}

export function extractJsonArrayText(text: string): string {
  const trimmed = text.replace(/```json|```/g, '').trim();
  const start = trimmed.indexOf('[');
  const end = trimmed.lastIndexOf(']');
  if (start === -1 || end === -1 || end < start) return '[]';
  return trimmed.slice(start, end + 1);
}
