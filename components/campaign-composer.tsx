'use client';

import { useState } from 'react';
import { ArrowRight, FileSpreadsheet, Link2, Loader2, Sparkles, X } from 'lucide-react';

export interface StructuredCampaignPayload {
  source: 'csv' | 'url_list';
  sourcePayload: string;
  audience: string;
  locations: string;
  limit: number;
}

interface CampaignComposerProps {
  isOpen: boolean;
  onClose: () => void;
  onStart: (request: string, limit: number) => void;
  onStartStructured?: (payload: StructuredCampaignPayload) => Promise<void>;
  starting: boolean;
}

const LIMITS = [10, 25, 50];

const EXAMPLES = [
  'dentists in the uk',
  'roofing companies in texas, 25 leads',
  'b2b saas startups in usa',
  'spas in dubai, sms'
];

/**
 * Dead-simple campaign starter: one sentence is all it takes, with an optional
 * toggle to paste a structured CSV or URL list.
 */
export function CampaignComposer({
  isOpen,
  onClose,
  onStart,
  onStartStructured,
  starting
}: CampaignComposerProps) {
  const [mode, setMode] = useState<'ai' | 'structured'>('ai');
  const [request, setRequest] = useState('');
  const [limit, setLimit] = useState(25);

  const [source, setSource] = useState<'csv' | 'url_list'>('csv');
  const [sourcePayload, setSourcePayload] = useState('');
  const [audience, setAudience] = useState('');
  const [locations, setLocations] = useState('');
  const [structuredSubmitting, setStructuredSubmitting] = useState(false);
  const [structuredError, setStructuredError] = useState<string | null>(null);

  if (!isOpen) return null;

  const isBusy = starting || structuredSubmitting;

  function submitAi(e: React.FormEvent) {
    e.preventDefault();
    if (!request.trim() || isBusy) return;
    onStart(request.trim(), limit);
  }

  async function submitStructured(e: React.FormEvent) {
    e.preventDefault();
    if (!sourcePayload.trim() || !onStartStructured || isBusy) return;
    setStructuredSubmitting(true);
    setStructuredError(null);
    try {
      await onStartStructured({
        source,
        sourcePayload: sourcePayload.trim(),
        audience: audience.trim(),
        locations: locations.trim(),
        limit
      });
      setSourcePayload('');
      setAudience('');
      setLocations('');
      setMode('ai');
    } catch (err) {
      setStructuredError(err instanceof Error ? err.message : 'Failed to start campaign.');
    } finally {
      setStructuredSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
      onClick={isBusy ? undefined : onClose}
    >
      <div
        className="w-full max-w-lg overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between p-6 pb-0">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#0b0b10]">
              {mode === 'ai' ? (
                <Sparkles className="h-4.5 w-4.5 text-white" />
              ) : (
                <FileSpreadsheet className="h-4.5 w-4.5 text-white" />
              )}
            </span>
            <div>
              <h2 className="text-lg font-extrabold tracking-tight text-[#0b0b10]">
                {mode === 'ai' ? 'Start a campaign' : 'Import CSV or URL list'}
              </h2>
              <p className="text-xs font-medium text-slate-500">
                {mode === 'ai'
                  ? 'Just describe who you want as clients. AI handles the rest.'
                  : 'Paste your prospect rows or website URLs to audit, score, and pitch.'}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            disabled={isBusy}
            className="rounded-full p-2 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 disabled:opacity-40"
            aria-label="Close"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {mode === 'ai' ? (
          <form onSubmit={submitAi} className="p-6">
            <div className="relative">
              <textarea
                autoFocus
                rows={2}
                value={request}
                onChange={(e) => setRequest(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    submitAi(e);
                  }
                }}
                placeholder='e.g. "dentists in the uk"'
                className="w-full resize-none rounded-2xl border border-slate-300 bg-white px-4 py-3.5 text-sm font-medium text-[#0b0b10] placeholder-slate-400 outline-none transition-colors focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10"
              />
            </div>

            {/* examples */}
            <div className="mt-3 flex flex-wrap gap-1.5">
              {EXAMPLES.map((ex) => (
                <button
                  key={ex}
                  type="button"
                  onClick={() => setRequest(ex)}
                  className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5 font-mono text-[10px] text-slate-500 transition-colors hover:border-blue-300 hover:text-blue-700"
                >
                  {ex}
                </button>
              ))}
            </div>

            {/* limit chips */}
            <div className="mt-5 flex items-center justify-between">
              <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-400">
                How many leads?
              </span>
              <div className="flex gap-1.5">
                {LIMITS.map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setLimit(n)}
                    className={`min-h-[36px] rounded-full px-4 text-xs font-bold transition-all ${
                      limit === n
                        ? 'bg-[#0b0b10] text-white'
                        : 'border border-slate-200 bg-white text-slate-500 hover:border-slate-300'
                    }`}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>

            <button
              type="submit"
              disabled={!request.trim() || isBusy}
              className="group mt-6 flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full bg-blue-600 py-3 text-sm font-bold text-white shadow-lg shadow-blue-600/25 transition-all hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isBusy ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Setting things up…
                </>
              ) : (
                <>
                  Start Campaign
                  <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
                </>
              )}
            </button>

            <div className="mt-3 flex flex-col items-center gap-2">
              {onStartStructured && (
                <button
                  type="button"
                  onClick={() => {
                    setStructuredError(null);
                    setMode('structured');
                  }}
                  className="text-xs font-bold text-blue-600 hover:text-blue-700 hover:underline"
                >
                  Or paste CSV / URL list
                </button>
              )}
              <p className="text-center font-mono text-[10px] uppercase tracking-[0.16em] text-slate-400">
                Email outreach · demos auto-built for top leads (max 3) · you approve sends
              </p>
            </div>
          </form>
        ) : (
          <form onSubmit={submitStructured} className="p-6 space-y-4">
            {/* Source selector */}
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-400">
                Input Format
              </span>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => setSource('csv')}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-bold transition-all ${
                    source === 'csv'
                      ? 'bg-[#0b0b10] text-white'
                      : 'border border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                  }`}
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                  <span>CSV</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSource('url_list')}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-bold transition-all ${
                    source === 'url_list'
                      ? 'bg-[#0b0b10] text-white'
                      : 'border border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                  }`}
                >
                  <Link2 className="h-3.5 w-3.5" />
                  <span>URL List</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                type="text"
                value={audience}
                onChange={(e) => setAudience(e.target.value)}
                placeholder="Audience / niche (optional)"
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-[#0b0b10] placeholder-slate-400 outline-none focus:border-blue-500"
              />
              <input
                type="text"
                value={locations}
                onChange={(e) => setLocations(e.target.value)}
                placeholder="Locations (optional)"
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-[#0b0b10] placeholder-slate-400 outline-none focus:border-blue-500"
              />
            </div>

            <div>
              <textarea
                autoFocus
                rows={5}
                value={sourcePayload}
                onChange={(e) => setSourcePayload(e.target.value)}
                placeholder={
                  source === 'csv'
                    ? 'company,website,email,phone,city\nAcme Dental,https://acmedental.com,hello@acmedental.com,,Austin'
                    : 'https://acmedental.com\nhttps://brightsmileclinic.co.uk'
                }
                className="w-full resize-y rounded-2xl border border-slate-300 bg-white px-4 py-3 font-mono text-xs text-[#0b0b10] placeholder-slate-400 outline-none transition-colors focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10"
              />
            </div>

            {/* limit chips */}
            <div className="flex items-center justify-between">
              <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-400">
                Max leads
              </span>
              <div className="flex gap-1.5">
                {LIMITS.map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setLimit(n)}
                    className={`min-h-[34px] rounded-full px-3.5 text-xs font-bold transition-all ${
                      limit === n
                        ? 'bg-[#0b0b10] text-white'
                        : 'border border-slate-200 bg-white text-slate-500 hover:border-slate-300'
                    }`}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>

            {structuredError && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
                {structuredError}
              </div>
            )}

            <button
              type="submit"
              disabled={!sourcePayload.trim() || isBusy}
              className="group flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full bg-blue-600 py-3 text-sm font-bold text-white shadow-lg shadow-blue-600/25 transition-all hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isBusy ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Importing &amp; Auditing…
                </>
              ) : (
                <>
                  Import &amp; Start Campaign
                  <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
                </>
              )}
            </button>

            <div className="text-center">
              <button
                type="button"
                disabled={isBusy}
                onClick={() => {
                  setStructuredError(null);
                  setMode('ai');
                }}
                className="text-xs font-bold text-slate-500 hover:text-slate-800 hover:underline disabled:opacity-40"
              >
                ← Back to 1-line AI composer
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
