import test from 'node:test';
import assert from 'node:assert/strict';
import type { getBaseUrl as GetBaseUrlFn } from '../http';
import type { inspectWebsite as InspectWebsiteFn } from '../website';
import type { buildDemoPrompt as BuildDemoPromptFn, parseProspects as ParseProspectsFn } from '../pipeline';
import type { AppSettings, CampaignInput, Lead } from '../types';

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
