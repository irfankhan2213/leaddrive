import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import nodeModule from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { getBaseUrl as GetBaseUrlFn } from '../http';
import type { inspectWebsite as InspectWebsiteFn } from '../website';
import type { buildDemoPrompt as BuildDemoPromptFn, parseProspects as ParseProspectsFn } from '../pipeline';
import type * as AiPromptsMod from '../ai-prompts';
import type * as DiscoveryMod from '../discovery';
import type * as V0Mod from '../v0';
import type { AppSettings, CampaignInput, Lead } from '../types';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const modWithHooks = nodeModule as unknown as {
  registerHooks?: (hooks: {
    resolve: (
      specifier: string,
      context: { parentURL?: string },
      nextResolve: (specifier: string, context: { parentURL?: string }) => unknown
    ) => unknown;
  }) => void;
};

modWithHooks.registerHooks?.({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('@/')) {
      const targetBase = path.join(repoRoot, specifier.slice(2));
      for (const ext of ['', '.ts', '.tsx', '.js']) {
        if (fs.existsSync(targetBase + ext) && fs.statSync(targetBase + ext).isFile()) {
          return { shortCircuit: true, url: pathToFileURL(targetBase + ext).href };
        }
      }
    }
    return nextResolve(specifier, context);
  }
});

const { getBaseUrl } = (await import(new URL('../http.ts', import.meta.url).href)) as {
  getBaseUrl: typeof GetBaseUrlFn;
};
const { inspectWebsite } = (await import(new URL('../website.ts', import.meta.url).href)) as {
  inspectWebsite: typeof InspectWebsiteFn;
};
const { buildDemoPrompt, parseProspects } = (await import(new URL('../pipeline.ts', import.meta.url).href)) as {
  buildDemoPrompt: typeof BuildDemoPromptFn;
  parseProspects: typeof ParseProspectsFn;
};
const {
  buildKeywordGenerationPrompt,
  buildLeadAnalysisPrompt,
  extractJsonArrayText,
  extractJsonObjectText
} = (await import(new URL('../ai-prompts.ts', import.meta.url).href)) as typeof AiPromptsMod;
const {
  dedupeProspects,
  discoverGoogleMapsProspects,
  discoverInstagramProspects
} = (await import(new URL('../discovery.ts', import.meta.url).href)) as typeof DiscoveryMod;
const { getV0ModelCandidates } = (await import(new URL('../v0.ts', import.meta.url).href)) as typeof V0Mod;

function makeInput(sourcePayload: string, overrides: Partial<CampaignInput> = {}): CampaignInput {
  return {
    audience: 'dentists',
    locations: 'Austin, TX',
    source: 'csv',
    sourcePayload,
    demoType: 'website',
    channel: 'email',
    limit: 25,
    ...overrides
  };
}

test('inspectWebsite blocks private, loopback, ULA, link-local, 0.0.0.0, and obfuscated IPs before fetching', async () => {
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = (async () => {
    fetchCalls += 1;
    throw new Error('fetch must not be called for blocked SSRF targets');
  }) as typeof fetch;

  try {
    const blockedUrls = [
      'http://172.16.0.1/',
      'http://172.31.255.254/admin',
      'http://0.0.0.0/',
      'http://0.0.0.0:8080/health',
      'http://[::1]/',
      'http://[0:0:0:0:0:0:0:1]/',
      'http://[fc00::1]/',
      'http://[fd12:3456:789a::1]/',
      'http://[fe80::1]/',
      'http://[::ffff:127.0.0.1]/',
      'http://[::ffff:172.16.1.10]/',
      'http://2130706433/',
      'http://0x7f000001/',
      'http://0177.0.0.1/'
    ];

    for (const url of blockedUrls) {
      const result = await inspectWebsite(url);
      assert.equal(result.ok, false, `Expected ${url} to be blocked`);
      assert.ok(result.error, `Expected error message for ${url}`);
    }

    assert.equal(fetchCalls, 0, 'No network fetch should occur for blocked SSRF URLs');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('inspectWebsite blocks SSRF redirects and enforces max 3 redirect hops', async () => {
  const originalFetch = globalThis.fetch;

  try {
    // 1. Redirect to internal 172.16.x must be blocked before following
    let calls = 0;
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      calls += 1;
      assert.equal(init?.redirect, 'manual');
      if (calls === 1) {
        return new Response(null, {
          status: 302,
          headers: { location: 'http://172.16.0.5/internal' }
        });
      }
      throw new Error(`Should not have followed redirect to ${String(input)}`);
    }) as typeof fetch;

    const ssrfRedirect = await inspectWebsite('https://public-site-test.org/');
    assert.equal(ssrfRedirect.ok, false);
    assert.equal(calls, 1);

    // 2. Redirect to IPv6 loopback ::1 must be blocked before following
    calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      return new Response(null, {
        status: 301,
        headers: { location: 'http://[::1]:3000/secret' }
      });
    }) as typeof fetch;

    const ipv6Redirect = await inspectWebsite('https://public-site-test.org/');
    assert.equal(ipv6Redirect.ok, false);
    assert.equal(calls, 1);

    // 3. Exceeding 3 redirect hops must fail cleanly
    calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      return new Response(null, {
        status: 302,
        headers: { location: `https://public-site-test.org/step-${calls}` }
      });
    }) as typeof fetch;

    const tooMany = await inspectWebsite('https://public-site-test.org/start');
    assert.equal(tooMany.ok, false);
    assert.match(tooMany.error || '', /Too many redirects/i);
    assert.equal(calls, 4); // initial + 3 hops
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('inspectWebsite caps HTML read at 512KB', async () => {
  const originalFetch = globalThis.fetch;
  try {
    const chunk = new Uint8Array(64 * 1024).fill(97); // 64KB of 'a'
    let emitted = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (emitted < 12) {
          emitted += 1;
          controller.enqueue(chunk);
        } else {
          controller.close();
        }
      }
    });

    globalThis.fetch = (async () => new Response(stream, { status: 200 })) as typeof fetch;
    const snapshot = await inspectWebsite('https://public-site-test.org/');
    assert.equal(snapshot.ok, true);
    assert.equal(snapshot.htmlSize, 512 * 1024);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('parseProspects skips CSV header rows and handles malformed URLs safely', () => {
  const payload = [
    'company_name,website_url,email,phone,city',
    'Acme Dental,https://acmedental.com,hello@acmedental.com,512-555-0100,Austin',
    'https://[malformed-url,Broken URL Co,team@broken.co,+1 512 555 0101,Dallas',
    'http://invalid url with spaces,Beta Clinic,care@betaclinic.io',
    'https://www.freshsmile.org,info@freshsmile.org,Houston'
  ].join('\n');

  const prospects = parseProspects(makeInput(payload), ['dentists in Austin']);

  assert.equal(prospects.length, 4);
  assert.equal(prospects[0].company_name, 'Acme Dental');
  assert.equal(prospects[0].website_url, 'https://acmedental.com');
  assert.equal(prospects[0].email, 'hello@acmedental.com');

  assert.equal(prospects[1].company_name, 'Broken URL Co');
  assert.equal(prospects[1].website_url, undefined);
  assert.equal(prospects[1].email, 'team@broken.co');

  assert.equal(prospects[2].company_name, 'Beta Clinic');
  assert.equal(prospects[2].website_url, undefined);
  assert.equal(prospects[2].email, 'care@betaclinic.io');

  assert.equal(prospects[3].company_name, 'Freshsmile.Org');
  assert.equal(prospects[3].website_url, 'https://www.freshsmile.org');
});

test('getBaseUrl prefers non-localhost APP_BASE_URL and falls back to request origin', () => {
  const prev = process.env.APP_BASE_URL;
  try {
    delete process.env.APP_BASE_URL;
    assert.equal(getBaseUrl(new Request('https://app.leaddrive.io/api/campaigns')), 'https://app.leaddrive.io');

    process.env.APP_BASE_URL = 'http://localhost:3000';
    assert.equal(getBaseUrl(new Request('https://preview.leaddrive.io/api/campaigns')), 'https://preview.leaddrive.io');

    process.env.APP_BASE_URL = 'https://prod.leaddrive.io/';
    assert.equal(getBaseUrl(new Request('http://localhost:3000/api/campaigns')), 'https://prod.leaddrive.io');
  } finally {
    if (prev === undefined) delete process.env.APP_BASE_URL;
    else process.env.APP_BASE_URL = prev;
  }
});

test('buildDemoPrompt embeds real lead facts and agency settings', () => {
  const lead: Lead = {
    id: '11111111-1111-4111-8111-111111111111',
    company_name: 'BrightSmile Dental',
    niche: 'Cosmetic Dentistry',
    source: 'google_maps',
    website_url: 'https://brightsmile.example.org',
    city: 'Austin, TX',
    phone: '+1 512-555-0188',
    address: '400 Congress Ave, Austin, TX',
    rating: 4.9,
    reviews_count: 214,
    status: 'qualified',
    fit_score: 88,
    weakness: 'Missing mobile booking flow',
    qualification_reason: 'High review volume without instant booking',
    signals: [],
    demo_type: 'website',
    demo_prompt: '',
    outreach_subject: 'Quick idea',
    outreach_body: 'Hi',
    opens: 0,
    clicks: 0,
    replies: 0,
    created_at: '2026-01-01T00:00:00.000Z'
  };
  const settings = {
    brandName: 'Apex Studio',
    customInstructions: 'Emphasize same-day emergency appointments.'
  } as AppSettings;

  const prompt = buildDemoPrompt(lead, 'high', settings);
  assert.match(prompt, /4\.9/);
  assert.match(prompt, /214/);
  assert.match(prompt, /\+1 512-555-0188/);
  assert.match(prompt, /400 Congress Ave, Austin, TX/);
  assert.match(prompt, /https:\/\/brightsmile\.example\.org/);
  assert.match(prompt, /Missing mobile booking flow/);
  assert.match(prompt, /Apex Studio/);
  assert.match(prompt, /Emphasize same-day emergency appointments\./);
});

test('lib/ai-prompts builds shared keyword and AIDA lead-analysis prompts and extracts JSON cleanly', () => {
  const kwPrompt = buildKeywordGenerationPrompt({
    audience: 'cosmetic dentists',
    locations: 'Austin, TX',
    source: 'google_maps',
    learnedGuidance: 'favor high-review Austin clinics with missing booking CTAs',
    minQueries: 5,
    maxQueries: 8
  });
  assert.match(kwPrompt, /cosmetic dentists/);
  assert.match(kwPrompt, /Austin, TX/);
  assert.match(kwPrompt, /favor high-review Austin clinics with missing booking CTAs/);
  assert.match(kwPrompt, /5 to 8/);

  const lead: Lead = {
    id: '22222222-2222-4222-8222-222222222222',
    company_name: 'Oakwood Dental',
    niche: 'Dentistry',
    source: 'google_maps',
    website_url: 'https://oakwood.example.org',
    city: 'Dallas, TX',
    phone: '+1 214-555-0199',
    rating: 4.8,
    reviews_count: 95,
    status: 'scraped',
    fit_score: 75,
    weakness: 'Slow mobile booking',
    qualification_reason: 'Strong reviews',
    signals: [{ label: 'Mobile viewport', value: 'Missing', severity: 'critical' }],
    demo_type: 'website',
    demo_prompt: '',
    outreach_subject: 'Idea',
    outreach_body: 'Body',
    opens: 0,
    clicks: 0,
    replies: 0,
    created_at: '2026-01-01T00:00:00.000Z'
  };

  const analysisPrompt = buildLeadAnalysisPrompt(lead, { includeSignals: true });
  assert.match(analysisPrompt, /AIDA/);
  assert.match(analysisPrompt, /\{\{demo_url\}\}/);
  assert.match(analysisPrompt, /Oakwood Dental/);
  assert.match(analysisPrompt, /"signals"/);

  assert.equal(extractJsonObjectText('```json\n{"fit_score": 88}\n```'), '{"fit_score": 88}');
  assert.equal(extractJsonArrayText('Here are queries:\n```json\n["q1", "q2"]\n```'), '["q1", "q2"]');
});

test('discoverGoogleMapsProspects paginates start offsets 0, 20, 40 when under limit', async () => {
  const originalFetch = globalThis.fetch;
  const prevSerpKey = process.env.SERPAPI_KEY;
  process.env.SERPAPI_KEY = 'test-serp-key';

  const seenStarts: string[] = [];
  try {
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = new URL(String(input));
      const start = url.searchParams.get('start') || '0';
      seenStarts.push(start);

      const pageItems =
        start === '0'
          ? [
              { title: 'Alpha Dental', website: 'https://alpha.example.org', phone: '512-555-0101', address: '100 Main St, Austin, TX', rating: 4.8, reviews: 50 },
              { title: 'Beta Dental', website: 'https://beta.example.org', phone: '512-555-0102', address: '102 Main St, Austin, TX', rating: 4.6, reviews: 30 }
            ]
          : start === '20'
          ? [
              { title: 'Gamma Dental', website: 'https://gamma.example.org', phone: '512-555-0103', address: '104 Main St, Austin, TX', rating: 4.9, reviews: 80 }
            ]
          : [
              { title: 'Delta Dental', website: 'https://delta.example.org', phone: '512-555-0104', address: '106 Main St, Austin, TX', rating: 4.7, reviews: 40 }
            ];

      return new Response(JSON.stringify({ local_results: pageItems }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }) as typeof fetch;

    const prospects = await discoverGoogleMapsProspects(
      makeInput('', { source: 'google_maps', limit: 4 }),
      ['dentists in Austin, TX']
    );

    assert.deepEqual(seenStarts, ['0', '20', '40']);
    assert.equal(prospects.length, 4);
    assert.deepEqual(
      prospects.map((p) => p.company_name),
      ['Alpha Dental', 'Beta Dental', 'Gamma Dental', 'Delta Dental']
    );
  } finally {
    globalThis.fetch = originalFetch;
    if (prevSerpKey === undefined) delete process.env.SERPAPI_KEY;
    else process.env.SERPAPI_KEY = prevSerpKey;
  }
});

test('discoverInstagramProspects returns empty without fabricating handles when SERPAPI_KEY and manual handles are absent', async () => {
  const originalFetch = globalThis.fetch;
  const prevSerp = process.env.SERPAPI_KEY;
  const prevApify = process.env.APIFY_TOKEN;
  delete process.env.SERPAPI_KEY;
  process.env.APIFY_TOKEN = 'test-apify-token';

  let fetchCalled = false;
  globalThis.fetch = (async () => {
    fetchCalled = true;
    throw new Error('fetch should not run for fabricated Instagram handles');
  }) as typeof fetch;

  try {
    const results = await discoverInstagramProspects(
      makeInput('', { source: 'instagram', audience: 'dentists', locations: 'London', limit: 10 }),
      ['dentists in London']
    );
    assert.deepEqual(results, []);
    assert.equal(fetchCalled, false);
  } finally {
    globalThis.fetch = originalFetch;
    if (prevSerp === undefined) delete process.env.SERPAPI_KEY;
    else process.env.SERPAPI_KEY = prevSerp;
    if (prevApify === undefined) delete process.env.APIFY_TOKEN;
    else process.env.APIFY_TOKEN = prevApify;
  }
});

test('dedupeProspects removes duplicates and prioritizes leads with contact info', () => {
  const deduped = dedupeProspects([
    { company_name: 'No Contact Co', website_url: 'https://nocontact.example.org', source: 'google_maps' },
    { company_name: 'Email Co', website_url: 'https://emailco.example.org', email: 'hi@emailco.org', source: 'google_maps' },
    { company_name: 'Email Co', website_url: 'https://www.emailco.example.org/', email: 'hi@emailco.org', source: 'google_maps' },
    { company_name: 'Phone Co', website_url: 'https://phoneco.example.org', phone: '512-555-0199', source: 'google_maps' }
  ]);

  assert.equal(deduped.length, 3);
  assert.deepEqual(
    deduped.map((p) => p.company_name),
    ['Email Co', 'Phone Co', 'No Contact Co']
  );
});

test('getV0ModelCandidates prioritizes configured Sol/Pro model and deduplicates fallbacks', () => {
  // ChatGPT / Codex plan mode (default true) stays on plan-eligible standard models (excludes v0-max-fast)
  assert.deepEqual(getV0ModelCandidates('high', 'openai/gpt-6.2-sol'), [
    'openai/gpt-6.2-sol',
    'v0-pro',
    'v0-max',
    'v0-mini'
  ]);
  assert.deepEqual(getV0ModelCandidates('high', 'v0-pro'), [
    'v0-pro',
    'v0-max',
    'v0-mini'
  ]);
  assert.deepEqual(getV0ModelCandidates('high', 'v0-max-fast', true), [
    'v0-pro',
    'v0-max',
    'v0-mini'
  ]);
  assert.deepEqual(getV0ModelCandidates('low', 'v0-mini'), [
    'v0-mini',
    'v0-pro'
  ]);
  assert.deepEqual(getV0ModelCandidates('low'), ['v0-pro', 'v0-mini']);

  // Standard v0-credit mode allows v0-max-fast fallback
  assert.deepEqual(getV0ModelCandidates('high', 'v0-pro', false), [
    'v0-pro',
    'v0-max',
    'v0-max-fast',
    'v0-mini'
  ]);
  assert.deepEqual(getV0ModelCandidates('low', undefined, false), [
    'v0-pro',
    'v0-mini',
    'v0-max-fast'
  ]);
});

test('buildDemoPrompt produces non-duplicated business-tailored prompts without generic clichés', () => {
  const lead: Lead = {
    id: '33333333-3333-4333-8333-333333333333',
    company_name: 'Hill Country Plumbing',
    niche: 'Emergency Plumbing',
    source: 'google_maps',
    website_url: 'https://hillcountryplumbing.example.org',
    city: 'Austin, TX',
    phone: '+1 512-555-0144',
    address: '900 Barton Springs Rd, Austin, TX',
    rating: 4.7,
    reviews_count: 142,
    status: 'qualified',
    fit_score: 86,
    weakness: 'No instant emergency dispatch quote form on mobile',
    qualification_reason: 'Strong local reviews without fast booking flow',
    signals: [
      { label: 'Conversion CTA', value: 'No obvious booking CTA', severity: 'critical' }
    ],
    demo_type: 'website',
    demo_prompt: '',
    outreach_subject: 'Quick idea',
    outreach_body: 'Hi',
    opens: 0,
    clicks: 0,
    replies: 0,
    created_at: '2026-01-01T00:00:00.000Z'
  };

  const prompt = buildDemoPrompt(lead, 'high', { brandName: 'LeadDrive Studio' } as AppSettings);
  assert.match(prompt, /tel:\+15125550144/);
  assert.match(prompt, /inline SVG brand monogram/i);
  assert.match(prompt, /'use client'/);
  assert.match(prompt, /Before vs After/i);
  assert.match(prompt, /44px\+/);
  assert.match(prompt, /LeadDrive Studio/);
  assert.doesNotMatch(prompt, /Silicon Valley agency|\+340% ROI|ultra-luxurious/i);
  assert.equal(prompt.match(/PROSPECT FACTS:/g)?.length, 1);
  assert.equal(prompt.match(/REQUIRED ARCHITECTURE:/g)?.length, 1);
});
