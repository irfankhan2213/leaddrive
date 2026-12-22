import type { AppSettings, DemoQuality, Lead, V0DemoResult } from '@/lib/types';
import { fetchWithTimeout } from '@/lib/http';
import { buildDemoPrompt } from '@/lib/pipeline';

type V0ChatResponse = {
  id?: string;
  url?: string;
  demo?: string;
  webUrl?: string;
  apiUrl?: string;
  latestVersion?: { id?: string; demoUrl?: string; status?: string };
};

/**
 * Extracts and deduplicates all available v0 API keys into a prioritized failover pool.
 */
export function getV0ApiKeyPool(customKey?: string, settings?: AppSettings): string[] {
  const rawKeys: string[] = [];

  // 1. Explicitly passed custom keys or settings keys (supports comma and newline separation)
  if (customKey && customKey.trim()) {
    rawKeys.push(...customKey.split(/[\n,;]+/).map((k) => k.trim()));
  }
  if (settings?.v0ApiKey && settings.v0ApiKey.trim()) {
    rawKeys.push(...settings.v0ApiKey.split(/[\n,;]+/).map((k) => k.trim()));
  }

  // 2. Environment variable keys
  if (process.env.V0_API_KEY && process.env.V0_API_KEY.trim()) {
    rawKeys.push(...process.env.V0_API_KEY.split(/[\n,;]+/).map((k) => k.trim()));
  }
  if (process.env.V0_BACKUP_API_KEYS && process.env.V0_BACKUP_API_KEYS.trim()) {
    rawKeys.push(...process.env.V0_BACKUP_API_KEYS.split(/[\n,;]+/).map((k) => k.trim()));
  }


  // Filter valid v0 format keys and deduplicate
  const cleanKeys = Array.from(new Set(rawKeys.filter((k) => k && k.length > 10)));
  return cleanKeys;
}

const TOTAL_V0_BUDGET_MS = 130_000;
const MAX_PENDING_POLLS = 3;
const PENDING_POLL_INTERVAL_MS = 2_500;

function extractDemoUrl(chat?: V0ChatResponse | null): string | undefined {
  if (!chat) return undefined;
  return chat.latestVersion?.demoUrl || chat.demo || chat.webUrl || chat.url;
}

async function pollV0Chat(
  chatId: string,
  apiKey: string,
  deadline: number
): Promise<V0ChatResponse | null> {
  let latest: V0ChatResponse | null = null;
  for (let attempt = 0; attempt < MAX_PENDING_POLLS; attempt++) {
    const remaining = deadline - Date.now();
    if (remaining <= 1_500) break;

    const waitMs = Math.min(PENDING_POLL_INTERVAL_MS, Math.max(0, remaining - 1_500));
    if (waitMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }

    const reqRemaining = deadline - Date.now();
    if (reqRemaining <= 1_000) break;

    try {
      const pollRes = await fetchWithTimeout(
        `https://api.v0.dev/v1/chats/${encodeURIComponent(chatId)}`,
        {
          method: 'GET',
          headers: { Authorization: `Bearer ${apiKey}` }
        },
        Math.min(15_000, reqRemaining)
      );
      if (!pollRes.ok) break;
      latest = (await pollRes.json()) as V0ChatResponse;
      if (extractDemoUrl(latest)) {
        return latest;
      }
      if (latest.latestVersion?.status && latest.latestVersion.status !== 'pending') {
        break;
      }
    } catch {
      break;
    }
  }
  return latest;
}

/**
 * Creates a v0 live demo with automatic multi-key failover and syntax-safe prompt compilation.
 */
export async function createV0Demo(
  lead: Lead,
  customV0ApiKey?: string,
  customV0Model?: string,
  qualityOverride?: DemoQuality,
  settings?: AppSettings
): Promise<V0DemoResult> {
  const keyPool = getV0ApiKeyPool(customV0ApiKey, settings);

  if (keyPool.length === 0) {
    return {
      provider: 'v0',
      status: 'failed',
      error: 'No valid v0 API key configured. Please add your v0 API Key in Settings or .env.local.'
    };
  }

  const quality: DemoQuality = qualityOverride || lead.demo_quality || 'low';
  const useChatGptPlan =
    settings?.v0UseChatGptPlan ?? process.env.V0_USE_CHATGPT_PLAN !== 'false';
  const modelIds = getV0ModelCandidates(
    quality,
    customV0Model || process.env.V0_MODEL,
    useChatGptPlan
  );
  const primaryPrompt = compactV0Prompt(lead, quality, settings);
  const deadline = Date.now() + TOTAL_V0_BUDGET_MS;

  let lastError = '';
  let chat: V0ChatResponse | null = null;
  let keyAttempt = 0;
  const authFailedKeys = new Set<string>();

  // 1. Primary Loop: Shift across available API keys within total wall-clock budget
  for (const apiKey of keyPool) {
    if (deadline - Date.now() <= 2_000) break;
    keyAttempt++;
    const maskedKey = `${apiKey.slice(0, 7)}...${apiKey.slice(-6)}`;

    for (const modelId of modelIds) {
      const remainingMs = deadline - Date.now();
      if (remainingMs <= 2_000) break;

      try {
        const chatRes = await fetchWithTimeout(
          'https://api.v0.dev/v1/chats',
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${apiKey}`,
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({
              system: getSystemInstruction(quality, settings),
              message: primaryPrompt,
              chatPrivacy: 'unlisted',
              responseMode: 'sync',
              modelConfiguration: {
                modelId,
                imageGenerations: false,
                thinking: false
              }
            })
          },
          Math.min(90_000, remainingMs)
        );

        if (chatRes.ok) {
          const resJson = (await chatRes.json()) as V0ChatResponse;
          if (extractDemoUrl(resJson)) {
            chat = resJson;
            break;
          }

          if (resJson.id && resJson.latestVersion?.status === 'pending') {
            const polled = await pollV0Chat(resJson.id, apiKey, deadline);
            chat = polled || resJson;
            break;
          }

          lastError = `Key #${keyAttempt} [${maskedKey}] (${modelId}) -> ${chatRes.status}: Missing demo URL in response.`;
          continue;
        }

        const errText = await chatRes.text().catch(() => '');
        lastError = `Key #${keyAttempt} [${maskedKey}] (${modelId}) -> ${chatRes.status}: ${errText.slice(0, 160)}`;

        // If key is unauthorized, depleted, or rate-limited, skip remaining models immediately
        if ([401, 402, 429].includes(chatRes.status)) {
          authFailedKeys.add(apiKey);
          break;
        }
      } catch (err) {
        lastError = `Key #${keyAttempt} Network error: ${err instanceof Error ? err.message : String(err)}`;
      }
    }

    if (chat) break;
  }

  // 2. Syntax-Safe Fallback Pass: Run once on the first non-auth-failed key within budget
  const fallbackKey = keyPool.find((key) => !authFailedKeys.has(key));
  const remainingForFallback = deadline - Date.now();
  if (!chat && fallbackKey && remainingForFallback > 3_000) {
    const fallbackPrompt = getSyntaxSafePrompt(lead, settings);
    try {
      const chatRes = await fetchWithTimeout(
        'https://api.v0.dev/v1/chats',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${fallbackKey}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            system: getSystemInstruction('low', settings),
            message: fallbackPrompt,
            chatPrivacy: 'unlisted',
            responseMode: 'sync',
            modelConfiguration: {
              modelId: useChatGptPlan ? 'v0-pro' : 'v0-mini',
              imageGenerations: false,
              thinking: false
            }
          })
        },
        Math.min(60_000, remainingForFallback)
      );

      if (chatRes.ok) {
        const resJson = (await chatRes.json()) as V0ChatResponse;
        if (extractDemoUrl(resJson)) {
          chat = resJson;
        } else if (resJson.id && resJson.latestVersion?.status === 'pending') {
          const polled = await pollV0Chat(resJson.id, fallbackKey, deadline);
          chat = polled || resJson;
        }
      } else {
        const errText = await chatRes.text().catch(() => '');
        lastError = lastError || `Fallback (${chatRes.status}): ${errText.slice(0, 160)}`;
      }
    } catch (err) {
      lastError = lastError || `Fallback error: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  if (!chat) {
    return {
      provider: 'v0',
      status: 'failed',
      error: lastError || 'v0 AI site building failed across all configured API keys.'
    };
  }

  const versionId = chat.latestVersion?.id;
  const publicDemoUrl = extractDemoUrl(chat);

  if (!publicDemoUrl) {
    return {
      chatId: chat.id,
      versionId,
      provider: 'v0',
      status: 'failed',
      error: 'v0 completed generation but did not return a public demo URL.'
    };
  }

  return {
    chatId: chat.id,
    versionId,
    demoUrl: publicDemoUrl,
    deploymentUrl: chat.latestVersion?.demoUrl || chat.demo,
    webUrl: chat.webUrl || chat.url,
    provider: 'v0',
    status: 'ready'
  };
}

function getSystemInstruction(quality: DemoQuality, settings?: AppSettings): string {
  const brandGuidance = settings?.brandName?.trim()
    ? `\n- Prepared by "${settings.brandName.trim()}" — keep the prospect's business front and center.`
    : '';
  const customGuidance = settings?.customInstructions?.trim()
    ? `\n- Additional studio instructions: ${settings.customInstructions.trim()}`
    : '';

  const realismLevel =
    quality === 'high'
      ? 'Build an authentic, conversion-focused, interactive React + Next.js + Tailwind CSS redesign for a real business — polished craft without generic SaaS buzzwords or fabricated metrics.'
      : 'Build a clean, fast, conversion-focused React + Next.js + Tailwind CSS landing page for a real business.';

  return `You are v0 by Vercel. ${realismLevel}

NON-NEGOTIABLE RULES:
- Include 'use client' at the top if using React hooks (useState, useMemo, useEffect).
- Write specific, believable copy and realistic market pricing for this exact business — zero lorem ipsum, zero placeholder images, and zero invented star/review numbers.
- Render a custom inline SVG brand monogram, use 'lucide-react' icons, and ensure mobile action controls have >= 44px tap targets (min-h-[44px]).
- Generate 100% syntactically valid TSX: NEVER emit stray semicolons inside JSX tags, attributes, or style objects (e.g. never style={{ color: 'red'; }}).
- Export a single default React component.${brandGuidance}${customGuidance}`;
}

export function getV0ModelCandidates(
  quality: DemoQuality,
  configured?: string,
  useChatGptPlan = true
): string[] {
  const trimmed = configured?.trim();
  const preferred =
    useChatGptPlan && trimmed === 'v0-max-fast' ? 'v0-pro' : trimmed;

  const sequence = useChatGptPlan
    ? quality === 'high'
      ? [preferred, 'v0-pro', 'v0-max', 'v0-mini']
      : [preferred, 'v0-pro', 'v0-mini']
    : quality === 'high'
    ? [preferred, 'v0-pro', 'v0-max', 'v0-max-fast', 'v0-mini']
    : [preferred, 'v0-pro', 'v0-mini', 'v0-max-fast'];

  return [...new Set(sequence.filter((model): model is string => Boolean(model)))];
}

function compactV0Prompt(lead: Lead, quality: DemoQuality, settings?: AppSettings): string {
  const maxChars =
    quality === 'high'
      ? Number(process.env.V0_MAX_PROMPT_CHARS || 4500)
      : Number(process.env.V0_MAX_PROMPT_CHARS || 3400);

  const primary = buildDemoPrompt(lead, quality, settings);
  if (primary.length <= maxChars) return primary;

  // Drop lower-priority audit signals first instead of truncating mid-sentence.
  const withoutSignals = buildDemoPrompt({ ...lead, signals: [] }, quality, settings);
  if (withoutSignals.length <= maxChars) return withoutSignals;

  // Compose bounded sections cleanly within maxChars at paragraph boundaries.
  const sections = withoutSignals.split('\n\n');
  const kept: string[] = [];
  let length = 0;
  for (const section of sections) {
    const nextLength = length + (kept.length > 0 ? 2 : 0) + section.length;
    if (nextLength > maxChars) continue;
    kept.push(section);
    length = nextLength;
  }

  return kept.length > 0 ? kept.join('\n\n') : getSyntaxSafePrompt(lead, settings);
}

function getSyntaxSafePrompt(lead: Lead, settings?: AppSettings): string {
  const cleanCompany = (lead.company_name || 'Business').replace(/['";]/g, ' ').trim();
  const cleanCity = (lead.city || 'Local Area').replace(/['";]/g, ' ').trim();
  const cleanNiche = (lead.niche || 'Professional Services').replace(/['";]/g, ' ').trim();
  const cleanWeakness = (lead.weakness || 'Missing streamlined mobile booking path').replace(/['";]/g, ' ').trim();
  const phone = lead.phone?.trim();
  const ratingText =
    typeof lead.rating === 'number'
      ? `${lead.rating}/5 (${lead.reviews_count || 0} reviews)`
      : 'Not listed';
  const brandLine = settings?.brandName?.trim() ? `\nPrepared by: ${settings.brandName.trim()}.` : '';
  const customLine = settings?.customInstructions?.trim() ? `\nStudio instructions: ${settings.customInstructions.trim()}` : '';

  return `Build a clean, high-converting React + Tailwind CSS landing page for "${cleanCompany}" in ${cleanCity}.
Niche: ${cleanNiche}.
Phone: ${phone || 'Online booking'} | Address: ${lead.address || cleanCity} | Rating: ${ratingText}.
Conversion gap to solve: "${cleanWeakness}".${brandLine}${customLine}

REQUIREMENTS:
- Include 'use client' if using React hooks, custom inline SVG monogram, and 'lucide-react' icons (zero external placeholder images).
- Sticky header with click-to-call${phone ? ` (tel:${phone.replace(/[^\d+]/g, '')})` : ''} and booking CTA, benefit-led hero, Before vs After fix block, 3 realistic service cards with pricing, interactive booking/quote calculator widget, local testimonials + FAQ accordion, and sticky mobile action bar (min-h-[44px]).
- 100% valid TSX with zero stray semicolons inside JSX tags or inline style objects; export default single component.`;
}
