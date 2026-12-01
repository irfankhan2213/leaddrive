import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import type * as EmailModule from '../email';
import type * as UnsubscribeSigningModule from '../unsubscribe-signing';
import type * as CampaignRequestModule from '../campaign-request';
import type { Lead } from '../types';

const rootUrl = new URL('../../', import.meta.url).href;
const aliasLoaderCode = `
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const root = ${JSON.stringify(rootUrl)};
export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('@/')) {
    const rel = specifier.slice(2);
    const tsUrl = new URL(rel.endsWith('.ts') || rel.endsWith('.tsx') ? rel : rel + '.ts', root).href;
    if (existsSync(fileURLToPath(tsUrl))) {
      return nextResolve(tsUrl, context);
    }
    const indexUrl = new URL(rel + '/index.ts', root).href;
    if (existsSync(fileURLToPath(indexUrl))) {
      return nextResolve(indexUrl, context);
    }
  }
  if (specifier.startsWith('.') && !specifier.endsWith('.ts') && !specifier.endsWith('.js') && context.parentURL?.startsWith(root)) {
    const tsUrl = new URL(specifier + '.ts', context.parentURL).href;
    if (existsSync(fileURLToPath(tsUrl))) {
      return nextResolve(tsUrl, context);
    }
  }
  return nextResolve(specifier, context);
}
`;

register(`data:text/javascript,${encodeURIComponent(aliasLoaderCode)}`);

const { renderProfessionalEmailHtml } = (await import(new URL('../email.ts', import.meta.url).href)) as typeof EmailModule;
const { signLeadId } = (await import(
  new URL('../unsubscribe-signing.ts', import.meta.url).href
)) as typeof UnsubscribeSigningModule;
const { parseHeuristically } = (await import(
  new URL('../campaign-request.ts', import.meta.url).href
)) as typeof CampaignRequestModule;

function makeLead(overrides: Partial<Lead> = {}): Lead {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    company_name: 'BrightSmile Dental',
    niche: 'Cosmetic Dentistry',
    source: 'google_maps',
    status: 'demo_ready',
    fit_score: 88,
    weakness: 'Missing mobile booking widget',
    qualification_reason: 'High review volume without instant booking',
    signals: [],
    demo_type: 'website',
    demo_prompt: '',
    demo_url: 'https://demo.v0.dev/brightsmile?view=1&theme=light',
    outreach_subject: 'Quick demo concept',
    outreach_body: 'Hi there',
    opens: 0,
    clicks: 0,
    replies: 0,
    created_at: '2026-01-01T00:00:00.000Z',
    ...overrides
  };
}

test('renderProfessionalEmailHtml wraps CTA through click tracker and escapes XSS vectors', () => {
  const lead = makeLead({
    company_name: 'Acme <script>alert(1)</script> Co',
    weakness: 'Broken "CTA" & <img src=x onerror=alert(1)>',
    demo_url: 'https://brightsmile.v0.dev/preview?a=1&b=2'
  });

  const bodyText = 'Hi team,\n\nhttps://brightsmile.v0.dev/preview?a=1&b=2\n\nBest regards.';
  const html = renderProfessionalEmailHtml(
    bodyText,
    lead,
    'Alice <script>xss()</script> "Sender"',
    'https://app.leaddrive.io/'
  );

  const expectedTracked =
    'https://app.leaddrive.io/api/track/click?leadId=' +
    encodeURIComponent(lead.id) +
    '&amp;target=' +
    encodeURIComponent('https://brightsmile.v0.dev/preview?a=1&b=2');

  assert.ok(html.includes(`href="${expectedTracked}"`), 'CTA button must route through /api/track/click');
  assert.ok(html.includes('https://app.leaddrive.io/api/track/open?leadId='), 'Open pixel must use passed baseUrl');
  assert.ok(html.includes('Sent by Alice &lt;script&gt;xss()&lt;/script&gt; &quot;Sender&quot;'));
  assert.ok(html.includes('Acme &lt;script&gt;alert(1)&lt;/script&gt; Co'));
  assert.ok(html.includes('Broken &quot;CTA&quot; &amp; &lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(!html.includes('<script>'), 'Raw <script> tags must never appear in rendered HTML');
});

test('renderProfessionalEmailHtml blocks unsafe non-http(s) demo_url and falls back to /demo/<id>', () => {
  const lead = makeLead({
    demo_url: 'javascript:alert(document.cookie)'
  });

  const html = renderProfessionalEmailHtml(
    'Check this out:\n\nhttps://placeholder.example.com',
    lead,
    'LeadDrive Team',
    'https://app.leaddrive.io'
  );

  const fallbackTarget = encodeURIComponent(`https://app.leaddrive.io/demo/${lead.id}`);
  assert.ok(html.includes(`/api/track/click?leadId=${lead.id}&amp;target=${fallbackTarget}`));
  assert.ok(!html.includes('javascript:alert'), 'javascript: URL must not be used in CTA target');
});

test('signLeadId is deterministic and enforces configured secret in production', () => {
  const prevEnv = {
    NODE_ENV: process.env.NODE_ENV,
    UNSUBSCRIBE_SECRET: process.env.UNSUBSCRIBE_SECRET,
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY
  };

  try {
    (process.env as Record<string, string | undefined>).NODE_ENV = 'development';
    delete process.env.UNSUBSCRIBE_SECRET;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;

    const sig1 = signLeadId('11111111-1111-4111-8111-111111111111');
    const sig2 = signLeadId('11111111-1111-4111-8111-111111111111');
    const sigOther = signLeadId('22222222-2222-4222-8222-222222222222');

    assert.match(sig1, /^[0-9a-f]{64}$/);
    assert.equal(sig1, sig2);
    assert.notEqual(sig1, sigOther);

    (process.env as Record<string, string | undefined>).NODE_ENV = 'production';
    assert.throws(
      () => signLeadId('11111111-1111-4111-8111-111111111111'),
      /UNSUBSCRIBE_SECRET or SUPABASE_SERVICE_ROLE_KEY/
    );

    process.env.UNSUBSCRIBE_SECRET = 'prod-test-secret';
    const prodSig = signLeadId('11111111-1111-4111-8111-111111111111');
    assert.match(prodSig, /^[0-9a-f]{64}$/);
    assert.notEqual(prodSig, sig1);
  } finally {
    const env = process.env as Record<string, string | undefined>;
    if (prevEnv.NODE_ENV === undefined) delete env.NODE_ENV;
    else env.NODE_ENV = prevEnv.NODE_ENV;
    if (prevEnv.UNSUBSCRIBE_SECRET === undefined) delete env.UNSUBSCRIBE_SECRET;
    else env.UNSUBSCRIBE_SECRET = prevEnv.UNSUBSCRIBE_SECRET;
    if (prevEnv.SUPABASE_SERVICE_ROLE_KEY === undefined) delete env.SUPABASE_SERVICE_ROLE_KEY;
    else env.SUPABASE_SERVICE_ROLE_KEY = prevEnv.SUPABASE_SERVICE_ROLE_KEY;
  }
});

test('parseHeuristically extracts audience, location aliases, channel, source, and limit', () => {
  const simpleUk = parseHeuristically('dentists in uk');
  assert.equal(simpleUk.audience, 'dentists');
  assert.equal(simpleUk.locations, 'United Kingdom');
  assert.equal(simpleUk.limit, 25);
  assert.equal(simpleUk.channel, 'email');
  assert.equal(simpleUk.source, 'google_maps');
  assert.equal(simpleUk.parsedBy, 'heuristic');

  const smsCampaign = parseHeuristically('find dentists in uk, 50 leads, sms');
  assert.match(smsCampaign.audience, /dentists/i);
  assert.equal(smsCampaign.locations, 'United Kingdom');
  assert.equal(smsCampaign.limit, 50);
  assert.equal(smsCampaign.channel, 'sms');
  assert.equal(smsCampaign.source, 'google_maps');
  assert.equal(smsCampaign.parsedBy, 'heuristic');

  const multiIg = parseHeuristically('med spas in nyc, 15 businesses, instagram, email + sms');
  assert.match(multiIg.audience, /med spas/i);
  assert.equal(multiIg.locations, 'New York, NY');
  assert.equal(multiIg.limit, 15);
  assert.equal(multiIg.channel, 'multi');
  assert.equal(multiIg.source, 'instagram');

  const linkedinUrls = parseHeuristically('b2b saas urls, linkedin', 10);
  assert.equal(linkedinUrls.source, 'url_list');
  assert.equal(linkedinUrls.channel, 'linkedin');
  assert.equal(linkedinUrls.limit, 10);

  const fallback = parseHeuristically('');
  assert.equal(fallback.audience, 'local service businesses');
  assert.equal(fallback.locations, '');
  assert.equal(fallback.limit, 25);
  assert.equal(fallback.channel, 'email');
  assert.equal(fallback.source, 'google_maps');
});
