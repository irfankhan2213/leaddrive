import { ExternalLink, ShieldCheck, Sparkles } from 'lucide-react';
import { getSupabaseAdmin } from '@/lib/supabase';
import { getPublishedDemo } from '@/lib/published-demos';
import type { Lead, AgenticStrategy } from '@/lib/types';
import Link from 'next/link';
import { AgenticLiveDemo } from '@/components/agentic-live-demo';
import { ProspectConceptDemo } from '@/components/prospect-concept-demo';

export default async function DemoPage({
  params,
  searchParams
}: {
  params: Promise<{ leadId: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { leadId } = await params;
  const query = searchParams ? await searchParams : {};
  let lead: Lead | null = null;

  // 1. Check published local store
  const published = getPublishedDemo(leadId);
  if (published?.lead) {
    lead = published.lead as Lead;
  }

  // 2. Check Supabase DB
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(leadId);
  if (!lead && isUuid) {
    const supabase = getSupabaseAdmin();
    if (supabase) {
      const { data } = await supabase.from('leads').select('*').eq('id', leadId).single();
      if (data) {
        lead = data as Lead;
      }
    }
  }

  const name = lead?.company_name || published?.strategy?.title || leadId
    .replace(/^lead_/, '')
    .replace(/[_-]/g, ' ')
    .replace(/\b\w/g, (char) => char.toUpperCase());

  const weakness = lead?.weakness || 'Mobile booking path is unoptimized for local search traffic.';
  const safeDemoUrl = lead?.demo_url && /^https?:\/\//i.test(lead.demo_url) ? lead.demo_url : null;
  const hasLiveV0Demo = Boolean(safeDemoUrl && !safeDemoUrl.includes('/demo/'));
  const strategy = decodeAgenticStrategy(getQueryValue(query.strategy)) || published?.strategy || decodeAgenticStrategy(lead?.demo_prompt);
  const isAgenticDemo = Boolean(getQueryValue(query.strategy) || getQueryValue(query.engine) === 'agentic' || lead?.demo_provider === 'agentic' || strategy);

  if (hasLiveV0Demo && safeDemoUrl) {
    return (
      <main className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans selection:bg-blue-600 selection:text-white">
        <header className="sticky top-0 z-30 bg-slate-900/90 backdrop-blur-md border-b border-slate-800 px-4 py-3 sm:px-6 flex items-center justify-between shadow-lg">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-blue-600 to-indigo-600 text-white font-extrabold flex items-center justify-center text-sm shadow-md flex-shrink-0">
              {name[0] || 'L'}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-extrabold text-sm sm:text-base text-white tracking-tight truncate">{name}</span>
                <span className="inline-flex items-center gap-1 text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                  <Sparkles size={11} />
                  Live Concept
                </span>
              </div>
              {lead?.city && (
                <p className="text-[11px] text-slate-400 truncate">{lead.city}</p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 flex-shrink-0">
            <a
              href={safeDemoUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold transition-all shadow-md shadow-blue-600/30"
            >
              <span>Open Fullscreen</span>
              <ExternalLink size={13} />
            </a>
            <Link
              href="/dashboard"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-slate-400 hover:text-slate-200 hover:bg-slate-800/70 text-xs font-medium transition-colors"
            >
              <span>Dashboard</span>
            </Link>
          </div>
        </header>

        <div className="flex-1 flex flex-col min-h-0">
          <div className="bg-slate-900/60 border-b border-slate-800/80 px-4 py-2.5 sm:px-6 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2 text-slate-300">
              <ShieldCheck size={15} className="text-emerald-400 flex-shrink-0" />
              <span className="font-semibold text-slate-400">Conversion Focus:</span>
              <span className="font-bold text-slate-100">&ldquo;{weakness}&rdquo;</span>
            </div>
            <div className="text-[11px] text-slate-400 font-medium hidden md:block">
              Interactive Live Concept
            </div>
          </div>

          <div className="flex-1 w-full bg-slate-950 p-2 sm:p-4 flex items-center justify-center min-h-[calc(100vh-120px)]">
            <div className="w-full h-full min-h-[750px] rounded-2xl overflow-hidden border border-slate-800 bg-white shadow-2xl flex flex-col">
              <iframe
                src={safeDemoUrl}
                className="w-full flex-1 border-0 min-h-[750px]"
                title={`${name} Live Concept`}
                allow="accelerometer; autoplay; camera; encrypted-media; geolocation; gyroscope; microphone"
              />
            </div>
          </div>
        </div>
      </main>
    );
  }

  if (isAgenticDemo || strategy) {
    return (
      <main className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans selection:bg-blue-600 selection:text-white">
        <AgenticLiveDemo leadId={leadId} lead={lead} strategy={strategy} />
      </main>
    );
  }

  return <ProspectConceptDemo lead={lead} name={name} weakness={weakness} />;
}

function getQueryValue(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

function decodeAgenticStrategy(value?: string): AgenticStrategy | null {
  if (!value) return null;
  try {
    const raw = value.trim().startsWith('{') ? value : Buffer.from(value, 'base64url').toString('utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      title: String(parsed.title || 'Agentic demo blueprint'),
      tagline: parsed.tagline ? String(parsed.tagline) : undefined,
      positioning: String(parsed.positioning || ''),
      heroHeadline: String(parsed.heroHeadline || ''),
      primaryCta: String(parsed.primaryCta || ''),
      secondaryCta: parsed.secondaryCta ? String(parsed.secondaryCta) : undefined,
      sections: Array.isArray(parsed.sections) ? parsed.sections.map((section: Record<string, unknown>) => ({
        title: String(section.title || 'Demo module'),
        purpose: String(section.purpose || 'Improve conversion.'),
        copy: String(section.copy || '')
      })) : [],
      proofPoints: Array.isArray(parsed.proofPoints) ? parsed.proofPoints.map(String) : [],
      pricingPackages: Array.isArray(parsed.pricingPackages) ? parsed.pricingPackages : undefined,
      calculator: parsed.calculator && typeof parsed.calculator === 'object' ? parsed.calculator : undefined,
      comparison: parsed.comparison && typeof parsed.comparison === 'object' ? parsed.comparison : undefined,
      reviews: Array.isArray(parsed.reviews) ? parsed.reviews : undefined,
      faqs: Array.isArray(parsed.faqs) ? parsed.faqs : undefined
    };
  } catch {
    return null;
  }
}
