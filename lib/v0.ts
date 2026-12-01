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
  const modelIds = getV0ModelCandidates(quality, customV0Model || process.env.V0_MODEL);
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
              modelId: 'v0-mini',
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
    ? `\n- Prepared by agency brand "${settings.brandName.trim()}" — match their positioning subtly where appropriate without overshadowing the prospect's business.`
    : '';
  const customGuidance = settings?.customInstructions?.trim()
    ? `\n- Additional studio instructions: ${settings.customInstructions.trim()}`
    : '';

  if (quality === 'high') {
    return `You are v0 by Vercel. Generate an ultra-luxurious, award-winning, state-of-the-art flagship web application and high-converting landing page component in React + Next.js + Tailwind CSS.

CRITICAL SYNTAX & COMPILER INSTRUCTIONS:
- Generate 100% syntactically valid TypeScript/React JSX.
- NEVER output dangling or stray semicolons inside JSX tags, element attributes, or style objects (e.g. NEVER write style={{ color: 'red'; }} or <Component prop={val;} />).
- All JavaScript code must be valid and properly enclosed in standard hooks (useState, useEffect, useMemo) or handler functions.
- Import standard icons from 'lucide-react'.
- Provide rich interactive elements with React state (cost/quote calculator slider, appointment booking drawer, tabbed capability matrix, customer review badges).
- Export default single component.${brandGuidance}${customGuidance}`;
  }

  return `You are v0 by Vercel. Generate a clean, polished, responsive React + Next.js + Tailwind CSS landing page component for a real business.

REALISM RULES (critical):
- Write specific, realistic copy for this exact business type — real service names, believable prices, local touches. ZERO lorem ipsum, zero "Your text here", zero generic "We are the best" filler.
- No placeholder images. Use tasteful gradient blocks, initials avatars, and Lucide icons instead.
- The page must look like a real small-business site a owner would recognize as their own upgraded.${brandGuidance}${customGuidance}

STRUCTURE:
1. Sticky nav: business name, 3-4 anchor links, phone number button, high-contrast "Book Now" CTA.
2. Hero: benefit headline mentioning their city, one-line value prop, primary booking CTA, trust chip (rating/reviews).
3. Services: 3 cards with realistic service names and market-appropriate prices.
4. Booking section: working multi-step quote/booking form (service -> date/time -> confirm) with React state.
5. Social proof: 2 short review cards with names, star ratings, and local flavor.
6. Footer: contact, hours, quick-call button.

CODE RULES:
- 100% valid TypeScript/React JSX. No stray semicolons in JSX or style objects.
- Import icons from 'lucide-react'. Export default single component.`;
}

function getV0ModelCandidates(quality: DemoQuality, configured?: string) {
  if (quality === 'high') {
    const preferred = configured && configured !== 'v0-mini' ? configured : 'v0-pro';
    const candidates = [preferred, 'v0-pro', 'v0-max-fast', 'v0-mini'];
    return [...new Set(candidates.filter(Boolean))];
  }

  const preferred = configured || 'v0-mini';
  const candidates = [preferred, 'v0-mini', 'v0-max-fast'];
  return [...new Set(candidates.filter(Boolean))];
}

function compactV0Prompt(lead: Lead, quality: DemoQuality, settings?: AppSettings): string {
  const maxChars = quality === 'high' ? 4500 : Number(process.env.V0_MAX_PROMPT_CHARS || 3400);
  const fullPrompt = buildDemoPrompt(lead, quality, settings);

  const cleanWeakness = (lead.weakness || '').replace(/['";]/g, ' ').trim();
  const cleanCompany = (lead.company_name || '').replace(/['";]/g, ' ').trim();
  const cleanNiche = (lead.niche || 'local services').replace(/['";]/g, ' ').trim();
  const brandDirective = settings?.brandName?.trim() ? `\n- Prepared by: ${settings.brandName.trim()}` : '';
  const customDirective = settings?.customInstructions?.trim()
    ? `\n- Custom instructions: ${settings.customInstructions.trim()}`
    : '';

  const compact = `${fullPrompt}

v0 Directive (${quality === 'high' ? 'Ultra High-End Mode' : 'Standard Fast Mode'}):
- Business: "${cleanCompany}" — a ${cleanNiche} business in ${lead.city || 'their city'}.
- Conversion gap being fixed: "${cleanWeakness}".
- Services + prices must be realistic for a ${cleanNiche} business in ${lead.city || 'that market'} (research-typical ranges, no $1 or $99,999 nonsense).${brandDirective}${customDirective}
- Modern Tailwind CSS styling, zero placeholder text, zero placeholder images.
- Full interactive self-contained component with Lucide icons.
- Strict TSX syntax: No stray semicolons in JSX tags or style objects.`;

  return compact.length > maxChars ? `${compact.slice(0, maxChars)}\n\nBuild the full site now.` : compact;
}

function getSyntaxSafePrompt(lead: Lead, settings?: AppSettings): string {
  const cleanCompany = (lead.company_name || 'Business').replace(/['";]/g, ' ').trim();
  const cleanCity = (lead.city || 'Local Area').replace(/['";]/g, ' ').trim();
  const cleanNiche = (lead.niche || 'Professional Services').replace(/['";]/g, ' ').trim();
  const cleanWeakness = (lead.weakness || 'Missing streamlined mobile booking path').replace(/['";]/g, ' ').trim();
  const brandLine = settings?.brandName?.trim() ? `\nPrepared by: ${settings.brandName.trim()}.` : '';
  const customLine = settings?.customInstructions?.trim() ? `\nCustom instructions: ${settings.customInstructions.trim()}` : '';

  return `Build a clean, high-converting React + Tailwind CSS landing page for "${cleanCompany}" in ${cleanCity}.
Niche: ${cleanNiche}.
Phone: ${lead.phone || 'Available online'}. Address: ${lead.address || cleanCity}. Rating: ${typeof lead.rating === 'number' ? `${lead.rating}/5 (${lead.reviews_count || 0} reviews)` : 'Not listed'}.
Conversion gap to solve: "${cleanWeakness}".${brandLine}${customLine}

RULES:
- Clean, 100% valid TypeScript/React JSX syntax.
- Zero stray semicolons inside JSX tags or inline style objects.
- Include sticky navigation bar with phone CTA, hero with value proposition, 3 service cards with pricing, 1-click booking scheduler widget, 2 customer review cards, and mobile footer.
- Use Lucide icons from 'lucide-react'.
- Export default single component.`;
}
