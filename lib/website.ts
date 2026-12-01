import type { DigitalSignal, Lead } from '@/lib/types';

export interface WebsiteSnapshot {
  ok: boolean;
  url: string;
  title?: string;
  description?: string;
  hasViewport: boolean;
  hasBookingCue: boolean;
  hasContactCue: boolean;
  hasSocialCue: boolean;
  htmlSize: number;
  scrapedEmail?: string;
  scrapedPhone?: string;
  scrapedLinkedin?: string;
  scrapedInstagram?: string;
  isSpa: boolean;
  responseTimeMs: number;
  error?: string;
}

const MAX_REDIRECT_HOPS = 3;
const MAX_HTML_BYTES = 512 * 1024; // 512KB

/**
 * Validates that a target URL uses http/https and does not resolve syntactically
 * to loopback, private, link-local, ULA, or numeric-obfuscated internal hosts.
 */
export function validateExternalUrl(rawUrl: string): { ok: true; url: URL } | { ok: false; error: string } {
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawUrl);
  } catch {
    return { ok: false, error: 'Invalid URL format.' };
  }

  if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
    return { ok: false, error: 'Invalid protocol.' };
  }

  const authorityMatch = rawUrl.trim().match(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/(?:[^@/?#]+@)?(\[[^\]]+\]|[^/:?#]+)/);
  const rawHost = (authorityMatch?.[1] || '').toLowerCase();
  const normalizedHost = parsedUrl.hostname.toLowerCase();

  if (!normalizedHost || isBlockedHost(normalizedHost) || (rawHost && isBlockedHost(rawHost))) {
    return { ok: false, error: 'Domain inspection skipped for internal/mock host.' };
  }

  return { ok: true, url: parsedUrl };
}

function isBlockedHost(hostInput: string): boolean {
  const host = hostInput.trim().toLowerCase().replace(/\.$/, '');
  if (!host) return true;

  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.includes('.example') ||
    host.includes('example.com') ||
    host.includes('example.org') ||
    host.includes('example.net')
  ) {
    return true;
  }

  // Strip IPv6 brackets and optional zone id (e.g. fe80::1%eth0)
  const unbracketed = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
  const bareIp = unbracketed.split('%')[0];

  // IPv6 literal checks (::, ::1, fc00::/7 ULA, fe80::/10 link-local, ff00::/8 multicast, ::ffff:v4)
  if (bareIp.includes(':')) {
    const words = parseIpv6Words(bareIp);
    if (!words) return true;
    return isBlockedIpv6Words(words);
  }

  // Decimal, hex, octal, or shorthand numeric IP literals (e.g. 2130706433, 0x7f000001, 0177.0.0.1, 127.1)
  if (
    /^\d+$/.test(bareIp) ||
    /^0x[0-9a-f]+$/i.test(bareIp) ||
    /(^|\.)0x[0-9a-f]+(\.|$)/i.test(bareIp) ||
    /(^|\.)0[0-7]+(\.|$)/.test(bareIp) ||
    /^\d+(?:\.\d+){1,2}$/.test(bareIp)
  ) {
    return true;
  }

  // Dotted IPv4 literal checks
  const ipv4Match = bareIp.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const octets = ipv4Match.slice(1, 5).map(Number);
    if (octets.some((n) => n < 0 || n > 255)) return true;
    return isBlockedIpv4Octets(octets[0], octets[1], octets[2], octets[3]);
  }

  return false;
}

function isBlockedIpv4Octets(a: number, b: number, _c: number, _d: number): boolean {
  if (a === 0) return true; // 0.0.0.0/8 (includes 0.0.0.0)
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 127) return true; // 127.0.0.0/8
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a >= 224) return true; // 224.0.0.0/4 multicast & 240.0.0.0/4 reserved
  return false;
}

function parseIpv6Words(ip: string): number[] | null {
  // Handle IPv4-embedded suffix like ::ffff:127.0.0.1
  let normalized = ip;
  const lastColon = ip.lastIndexOf(':');
  const tail = lastColon >= 0 ? ip.slice(lastColon + 1) : '';
  if (tail.includes('.')) {
    const v4Match = tail.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (!v4Match) return null;
    const octets = v4Match.slice(1, 5).map(Number);
    if (octets.some((n) => n < 0 || n > 255)) return null;
    const hi = ((octets[0] << 8) | octets[1]).toString(16);
    const lo = ((octets[2] << 8) | octets[3]).toString(16);
    normalized = `${ip.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const parts = normalized.split('::');
  if (parts.length > 2) return null;

  const parseSegment = (seg: string): number[] | null => {
    if (!seg) return [];
    const tokens = seg.split(':');
    const out: number[] = [];
    for (const token of tokens) {
      if (!/^[0-9a-f]{1,4}$/i.test(token)) return null;
      out.push(parseInt(token, 16));
    }
    return out;
  };

  if (parts.length === 1) {
    const words = parseSegment(parts[0]);
    return words && words.length === 8 ? words : null;
  }

  const left = parseSegment(parts[0]);
  const right = parseSegment(parts[1]);
  if (!left || !right || left.length + right.length >= 8) return null;
  const zeros = new Array<number>(8 - left.length - right.length).fill(0);
  return [...left, ...zeros, ...right];
}

function isBlockedIpv6Words(w: number[]): boolean {
  const allZeroPrefix = w[0] === 0 && w[1] === 0 && w[2] === 0 && w[3] === 0 && w[4] === 0;
  // :: (unspecified) and ::1 (loopback)
  if (allZeroPrefix && w[5] === 0 && w[6] === 0 && (w[7] === 0 || w[7] === 1)) return true;
  // fc00::/7 (Unique Local Addresses: fc00..fdff)
  if ((w[0] & 0xfe00) === 0xfc00) return true;
  // fe80::/10 (Link-local: fe80..febf)
  if ((w[0] & 0xffc0) === 0xfe80) return true;
  // ff00::/8 (Multicast)
  if ((w[0] & 0xff00) === 0xff00) return true;
  // ::ffff:0:0/96 (IPv4-mapped IPv6) and ::/96 (IPv4-compatible)
  if (allZeroPrefix && (w[5] === 0xffff || w[5] === 0)) {
    const a = (w[6] >> 8) & 0xff;
    const b = w[6] & 0xff;
    const c = (w[7] >> 8) & 0xff;
    const d = w[7] & 0xff;
    return isBlockedIpv4Octets(a, b, c, d);
  }
  return false;
}

async function readResponseTextCapped(res: Response, maxBytes: number): Promise<string> {
  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    try {
      while (totalBytes < maxBytes) {
        const { done, value } = await reader.read();
        if (done || !value) break;
        const remaining = maxBytes - totalBytes;
        if (value.byteLength > remaining) {
          chunks.push(value.subarray(0, remaining));
          totalBytes += remaining;
          await reader.cancel().catch(() => {});
          break;
        }
        chunks.push(value);
        totalBytes += value.byteLength;
      }
    } finally {
      reader.releaseLock();
    }

    const merged = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return new TextDecoder('utf-8', { fatal: false }).decode(merged);
  }

  const text = await res.text();
  return text.length > maxBytes ? text.slice(0, maxBytes) : text;
}

export async function inspectWebsite(url: string): Promise<WebsiteSnapshot> {
  // Security & Fast path: Validate URL scheme and host to prevent SSRF against internal resources
  const initialCheck = validateExternalUrl(url);
  if (!initialCheck.ok) {
    return createErrorSnapshot(url, initialCheck.error);
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 2500);
  const startTime = Date.now();

  const headers = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 LeadDriveBot/1.0',
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
  };

  try {
    let currentUrl = initialCheck.url;
    let res: Response | null = null;

    for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
      res = await fetch(currentUrl.toString(), {
        signal: controller.signal,
        redirect: 'manual',
        headers
      });

      if (res.status >= 300 && res.status < 400) {
        await res.body?.cancel().catch(() => {});
        if (hop >= MAX_REDIRECT_HOPS) {
          return createErrorSnapshot(url, 'Too many redirects.', Date.now() - startTime);
        }
        const location = res.headers.get('location');
        if (!location) {
          return createErrorSnapshot(url, 'Redirect response missing Location header.', Date.now() - startTime);
        }
        let resolvedNext: string;
        try {
          resolvedNext = new URL(location, currentUrl).toString();
        } catch {
          return createErrorSnapshot(url, 'Invalid redirect URL.', Date.now() - startTime);
        }
        const redirectCheck = validateExternalUrl(resolvedNext);
        if (!redirectCheck.ok) {
          return createErrorSnapshot(url, redirectCheck.error, Date.now() - startTime);
        }
        currentUrl = redirectCheck.url;
        continue;
      }

      break;
    }

    if (!res) {
      return createErrorSnapshot(url, 'Fetch failed.', Date.now() - startTime);
    }

    const responseTimeMs = Date.now() - startTime;
    const html = await readResponseTextCapped(res, MAX_HTML_BYTES);
    const lower = html.toLowerCase();
    const domain = currentUrl.hostname.replace(/^www\./i, '');

    const emails = extractEmailsFromHtml(html, domain);
    const phones = extractPhonesFromHtml(html);
    const linkedin = extractLinkedinFromHtml(html);
    const instagram = extractInstagramFromHtml(html);
    const isSpa = /<div[^>]+id=["'](root|app|__next|gatsby-focus-wrapper)["']/i.test(html) ||
                  /__NEXT_DATA__|window\.__NUXT__|react-root|gatsby/i.test(html);

    return {
      ok: res.ok,
      url,
      title: extractTag(html, /<title[^>]*>([\s\S]*?)<\/title>/i),
      description: extractTag(html, /<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["'][^>]*>/i),
      hasViewport: /<meta[^>]+name=["']viewport["']/i.test(html),
      hasBookingCue: /(book now|schedule|appointment|free consultation|request a demo|start trial|get a quote|contact us)/i.test(lower),
      hasContactCue: /(contact|call us|email|phone|tel:|mailto:)/i.test(lower),
      hasSocialCue: /(instagram\.com|linkedin\.com|facebook\.com|twitter\.com|x\.com)/i.test(lower),
      htmlSize: html.length,
      scrapedEmail: emails[0],
      scrapedPhone: phones[0],
      scrapedLinkedin: linkedin,
      scrapedInstagram: instagram,
      isSpa,
      responseTimeMs
    };
  } catch (err) {
    return createErrorSnapshot(url, err instanceof Error ? err.message : 'Fetch failed.', Date.now() - startTime);
  } finally {
    clearTimeout(timeout);
  }
}

function createErrorSnapshot(url: string, error: string, responseTimeMs = 0): WebsiteSnapshot {
  return {
    ok: false,
    url,
    hasViewport: false,
    hasBookingCue: false,
    hasContactCue: false,
    hasSocialCue: false,
    htmlSize: 0,
    isSpa: false,
    responseTimeMs,
    error
  };
}

export function applyWebsiteSnapshot(lead: Lead, snapshot: WebsiteSnapshot): Lead {
  const updatedEmail = lead.email || snapshot.scrapedEmail;
  const updatedPhone = lead.phone || snapshot.scrapedPhone;
  const updatedLinkedin = lead.linkedin_url || snapshot.scrapedLinkedin;
  const updatedInstagram = lead.instagram_url || snapshot.scrapedInstagram;

  const signals: DigitalSignal[] = [
    ...lead.signals,
    {
      label: 'Website scrape',
      value: snapshot.ok ? snapshot.title || snapshot.url : snapshot.error || 'Could not fetch site',
      severity: snapshot.ok ? 'positive' : 'warning'
    },
    {
      label: 'Mobile viewport',
      value: snapshot.hasViewport ? 'Responsive viewport found' : snapshot.isSpa ? 'SPA layout detected' : 'Missing responsive viewport signal',
      severity: snapshot.hasViewport || snapshot.isSpa ? 'positive' : 'critical'
    },
    {
      label: 'Conversion CTA',
      value: snapshot.hasBookingCue
        ? 'Booking/demo CTA detected'
        : snapshot.isSpa
        ? 'SPA client-rendered layout (CTA dynamic)'
        : 'No obvious booking/demo CTA detected',
      severity: snapshot.hasBookingCue ? 'positive' : snapshot.isSpa ? 'warning' : 'critical'
    }
  ];

  if (snapshot.scrapedEmail) {
    signals.push({
      label: 'Scraped Email',
      value: snapshot.scrapedEmail,
      severity: 'positive'
    });
  }

  if (snapshot.scrapedInstagram) {
    signals.push({
      label: 'Instagram Profile',
      value: snapshot.scrapedInstagram,
      severity: 'positive'
    });
  }

  if (snapshot.scrapedLinkedin) {
    signals.push({
      label: 'LinkedIn Profile',
      value: 'Found company profile link',
      severity: 'positive'
    });
  }

  const weakness = pickWebsiteWeakness(lead, snapshot);

  return {
    ...lead,
    email: updatedEmail,
    phone: updatedPhone,
    linkedin_url: updatedLinkedin,
    instagram_url: updatedInstagram,
    signals,
    weakness,
    qualification_reason: snapshot.ok
      ? `${lead.qualification_reason} Website scan: ${summarizeSnapshot(snapshot)}.`
      : `${lead.qualification_reason}`
  };
}

function pickWebsiteWeakness(lead: Lead, snapshot: WebsiteSnapshot) {
  if (!snapshot.ok && !snapshot.error?.includes('inspection skipped')) {
    return `The website could not be reliably loaded for analysis, which may indicate a technical or availability issue.`;
  }
  if (!snapshot.hasViewport && !snapshot.isSpa) {
    return `The site appears to be missing a responsive viewport setup, which can hurt mobile visitors in ${lead.city || 'the target market'}.`;
  }
  if (!snapshot.hasBookingCue && !snapshot.isSpa) {
    return `The page does not surface a clear booking, consultation, or demo CTA for visitors ready to act.`;
  }
  if (!snapshot.description) {
    return `The site lacks a strong meta description, making the offer weaker in search and link previews.`;
  }
  return lead.weakness;
}

function summarizeSnapshot(snapshot: WebsiteSnapshot) {
  const parts = [
    snapshot.title ? `title "${snapshot.title}"` : 'no title',
    snapshot.hasViewport ? 'mobile viewport present' : snapshot.isSpa ? 'SPA architecture' : 'mobile viewport missing',
    snapshot.scrapedEmail ? `email found (${snapshot.scrapedEmail})` : 'no direct email in HTML',
    snapshot.scrapedInstagram ? 'Instagram link found' : '',
    snapshot.hasBookingCue ? 'CTA present' : 'CTA missing'
  ].filter(Boolean);
  return parts.join(', ');
}

function extractEmailsFromHtml(html: string, domain: string): string[] {
  const emails = new Set<string>();

  const mailtoMatches = html.matchAll(/href=["']mailto:([^"?#\s]+)/gi);
  for (const m of mailtoMatches) {
    if (m[1]) {
      const email = m[1].trim().toLowerCase();
      if (isValidEmail(email)) emails.add(email);
    }
  }

  const textMatches = html.matchAll(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g);
  for (const m of textMatches) {
    const email = m[0].trim().toLowerCase();
    if (isValidEmail(email)) emails.add(email);
  }

  const emailList = Array.from(emails);
  emailList.sort((a, b) => {
    const aMatch = domain && a.includes(domain) ? -1 : 1;
    const bMatch = domain && b.includes(domain) ? -1 : 1;
    return aMatch - bMatch;
  });

  return emailList;
}

function isValidEmail(email: string): boolean {
  if (email.length < 5 || email.length > 100) return false;
  const invalidDomains = ['example.com', 'sentry.io', 'wixpress.com', 'schema.org', 'w3.org', 'domain.com', 'gravatar.com', 'png', 'jpg', 'svg', 'webp', 'js', 'css'];
  if (invalidDomains.some((inv) => email.includes(inv) || email.endsWith(`.${inv}`))) return false;
  return /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(email);
}

function extractPhonesFromHtml(html: string): string[] {
  const phones = new Set<string>();
  const telMatches = html.matchAll(/href=["']tel:([^"?#\s]+)/gi);
  for (const m of telMatches) {
    if (m[1]) {
      const raw = m[1].trim();
      if (raw.replace(/[^\d]/g, '').length >= 7) {
        phones.add(raw);
      }
    }
  }
  return Array.from(phones);
}

function extractLinkedinFromHtml(html: string): string | undefined {
  const match = html.match(/href=["'](https?:\/\/(?:www\.)?linkedin\.com\/(?:company|in)\/[^"'?\s]+)/i);
  return match?.[1];
}

function extractInstagramFromHtml(html: string): string | undefined {
  const match = html.match(/href=["'](https?:\/\/(?:www\.)?instagram\.com\/[a-zA-Z0-9._]+(?:\/)?)[^"'?\s]*["']/i);
  if (match?.[1]) {
    const clean = match[1].replace(/\/$/, '');
    const path = clean.split('instagram.com/')[1]?.toLowerCase();
    if (path && !['p', 'reel', 'explore', 'stories', 'tv', 'tags', 'about', 'developer'].includes(path)) {
      return clean;
    }
  }
  return undefined;
}

function extractTag(html: string, pattern: RegExp) {
  const match = html.match(pattern);
  if (!match?.[1]) return undefined;
  return decodeHtml(match[1].replace(/\s+/g, ' ').trim()).slice(0, 180);
}

function decodeHtml(value: string) {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}
