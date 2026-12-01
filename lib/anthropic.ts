import {
  buildKeywordGenerationPrompt,
  buildLeadAnalysisPrompt,
  extractJsonArrayText,
  extractJsonObjectText
} from '@/lib/ai-prompts';
import { fetchWithTimeout } from '@/lib/http';
import type { Lead } from '@/lib/types';

export async function generateCampaignKeywordsAnthropic(
  audience: string,
  locations: string,
  source: string,
  apiKey: string,
  model = 'claude-3-5-haiku-20241022',
  learnedGuidance?: string
): Promise<string[]> {
  if (!apiKey) return [];

  const prompt = buildKeywordGenerationPrompt({
    audience,
    locations,
    source,
    learnedGuidance,
    minQueries: 5,
    maxQueries: 8
  });

  try {
    const res = await fetchWithTimeout(
      'https://api.anthropic.com/v1/messages',
      {
        method: 'POST',
        headers: {
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          model: model || 'claude-3-5-haiku-20241022',
          max_tokens: 512,
          messages: [{ role: 'user', content: prompt }]
        })
      },
      30_000
    );

    if (!res.ok) return [];

    const payload = (await res.json()) as {
      content?: Array<{ text?: string }>;
    };
    const text = payload.content?.[0]?.text || '[]';
    const parsed = JSON.parse(extractJsonArrayText(text)) as string[];
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.map((k) => String(k).trim()).filter(Boolean);
    }
  } catch {
    return [];
  }

  return [];
}

export async function analyzeLeadWithAnthropic(
  lead: Lead,
  apiKey: string,
  model = 'claude-3-5-haiku-20241022'
): Promise<Partial<Lead>> {
  if (!apiKey) return {};

  const prompt = buildLeadAnalysisPrompt(lead, {
    prospectJson: JSON.stringify(lead, null, 2)
  });

  try {
    const res = await fetchWithTimeout(
      'https://api.anthropic.com/v1/messages',
      {
        method: 'POST',
        headers: {
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          model: model || 'claude-3-5-haiku-20241022',
          max_tokens: 800,
          messages: [{ role: 'user', content: prompt }]
        })
      },
      45_000
    );

    if (!res.ok) return {};

    const payload = (await res.json()) as {
      content?: Array<{ text?: string }>;
    };
    const text = payload.content?.[0]?.text || '{}';
    return JSON.parse(extractJsonObjectText(text)) as Partial<Lead>;
  } catch {
    return {};
  }
}
