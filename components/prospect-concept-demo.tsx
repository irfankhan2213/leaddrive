'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  Calendar,
  CheckCircle2,
  Clock,
  Globe,
  Mail,
  MapPin,
  Phone,
  ShieldCheck,
  Sparkles,
  Star,
  TrendingUp
} from 'lucide-react';
import type { DigitalSignal, Lead } from '@/lib/types';

interface ProspectConceptDemoProps {
  lead: Lead | null;
  name: string;
  weakness: string;
}

const INTERNAL_SIGNAL_LABEL_RE = /^(scraped query|source channel|location filter|personalization angle|contact status)$/i;

export function ProspectConceptDemo({ lead, name, weakness }: ProspectConceptDemoProps) {
  const city = lead?.city?.trim() || 'Your Local Area';
  const niche = lead?.niche?.trim() || 'Local Services';
  const rating = typeof lead?.rating === 'number' && lead.rating > 0 ? lead.rating : null;
  const reviewsCount = typeof lead?.reviews_count === 'number' && lead.reviews_count > 0 ? lead.reviews_count : null;
  const phone = lead?.phone?.trim() || '';
  const email = lead?.email?.trim() || '';
  const address = lead?.address?.trim() || '';
  const safeWebsiteUrl =
    lead?.website_url && /^https?:\/\//i.test(lead.website_url.trim()) ? lead.website_url.trim() : null;

  const serviceOptions = useMemo(() => {
    const cleanNiche = niche.replace(/\b(local|businesses|services|companies)\b/gi, '').trim() || 'Core';
    return [
      `Priority ${cleanNiche} Consultation`,
      'Same-Week Estimate & Scope Review',
      'Full-Service Package Quote'
    ];
  }, [niche]);

  const auditSignals = useMemo<DigitalSignal[]>(() => {
    const raw = Array.isArray(lead?.signals) ? lead.signals : [];
    const filtered = raw.filter((signal) => {
      if (!signal?.label || !signal?.value) return false;
      if (INTERNAL_SIGNAL_LABEL_RE.test(signal.label.trim())) return false;
      return !/\b(scraped|fit score|pipeline|lead_)\b/i.test(`${signal.label} ${signal.value}`);
    });
    if (filtered.length > 0) return filtered.slice(0, 4);

    const derived: DigitalSignal[] = [
      {
        label: 'Primary conversion opportunity',
        value: weakness,
        severity: 'warning'
      },
      {
        label: 'Mobile booking readiness',
        value: 'Instant 2-step request flow added above the fold',
        severity: 'positive'
      }
    ];
    if (rating) {
      derived.push({
        label: 'Local reputation proof',
        value: `${rating.toFixed(1)}/5 rating${reviewsCount ? ` across ${reviewsCount} customer reviews` : ''} highlighted in hero`,
        severity: 'positive'
      });
    }
    return derived;
  }, [lead?.signals, rating, reviewsCount, weakness]);

  const [selectedService, setSelectedService] = useState(serviceOptions[0]);
  const [timeframe, setTimeframe] = useState<'Today' | 'This Week' | 'Flexible'>('This Week');
  const [contactName, setContactName] = useState('');
  const [contactInfo, setContactInfo] = useState('');
  const [notes, setNotes] = useState('');
  const [submittedRef, setSubmittedRef] = useState<string | null>(null);

  function handleRequestSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!contactName.trim() || !contactInfo.trim()) return;
    const code = Math.random().toString(36).slice(2, 6).toUpperCase();
    setSubmittedRef(`REQ-${code}`);
  }

  return (
    <main className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans selection:bg-blue-600 selection:text-white">
      <header className="sticky top-0 z-30 bg-slate-900/90 backdrop-blur-md border-b border-slate-800 px-4 py-3 sm:px-6 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-blue-600 to-indigo-600 text-white font-extrabold flex items-center justify-center text-sm shadow-md flex-shrink-0">
            {name[0] || 'C'}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-extrabold text-sm sm:text-base text-white tracking-tight truncate">{name}</span>
              <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                <Sparkles size={11} />
                Live Concept
              </span>
            </div>
            <p className="text-[11px] text-slate-400 truncate">
              {niche} · {city}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-shrink-0">
          {phone && (
            <a
              href={`tel:${phone.replace(/[^\d+]/g, '')}`}
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold border border-slate-700 transition-colors"
            >
              <Phone size={12} />
              <span>{phone}</span>
            </a>
          )}
          <a
            href="#quote-widget"
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold transition-all shadow-md shadow-blue-600/25"
          >
            <Calendar size={13} />
            <span>Book / Get Quote</span>
          </a>
          <Link
            href="/dashboard"
            className="inline-flex items-center px-2.5 py-1.5 rounded-xl text-slate-400 hover:text-slate-200 hover:bg-slate-800/70 text-xs font-medium transition-colors"
          >
            Dashboard
          </Link>
        </div>
      </header>

      <div className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-8 sm:py-12 space-y-10">
        {/* Hero + Interactive Quote/Booking Widget */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          <div className="lg:col-span-7 space-y-6">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-blue-500/10 border border-blue-500/25 text-blue-300 text-xs font-semibold">
              <MapPin size={13} />
              <span>Serving {city}</span>
              {rating && (
                <>
                  <span className="text-slate-600">•</span>
                  <span className="inline-flex items-center gap-1 text-amber-300 font-bold">
                    <Star size={12} className="fill-amber-300 text-amber-300" />
                    {rating.toFixed(1)}
                    {reviewsCount ? ` (${reviewsCount} reviews)` : ''}
                  </span>
                </>
              )}
            </div>

            <div className="space-y-3">
              <h1 className="text-3xl sm:text-4xl lg:text-5xl font-extrabold text-white tracking-tight leading-[1.12]">
                Instant Booking &amp; Upfront Quotes for {name}
              </h1>
              <p className="text-base text-slate-300 leading-relaxed max-w-2xl">
                A mobile-first customer experience tailored for <span className="text-white font-semibold">{niche}</span>{' '}
                buyers in <span className="text-white font-semibold">{city}</span> — designed so visitors can request a
                quote or reserve an appointment in under 30 seconds.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="p-4 rounded-2xl bg-slate-900/90 border border-slate-800 space-y-1">
                <div className="flex items-center gap-2 text-emerald-400 text-xs font-bold">
                  <Clock size={14} />
                  <span>Fast Response</span>
                </div>
                <p className="text-xs text-slate-300">Same-day quote confirmation &amp; direct scheduling.</p>
              </div>
              <div className="p-4 rounded-2xl bg-slate-900/90 border border-slate-800 space-y-1">
                <div className="flex items-center gap-2 text-blue-400 text-xs font-bold">
                  <ShieldCheck size={14} />
                  <span>Verified Trust</span>
                </div>
                <p className="text-xs text-slate-300">
                  {rating ? `${rating.toFixed(1)}★ local reputation surfaced upfront.` : 'Clear service guarantees upfront.'}
                </p>
              </div>
              <div className="p-4 rounded-2xl bg-slate-900/90 border border-slate-800 space-y-1">
                <div className="flex items-center gap-2 text-indigo-400 text-xs font-bold">
                  <TrendingUp size={14} />
                  <span>Mobile Ready</span>
                </div>
                <p className="text-xs text-slate-300">1-tap call, quote, and availability selection.</p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-4 pt-1 text-xs text-slate-400">
              {address && (
                <span className="inline-flex items-center gap-1.5">
                  <MapPin size={13} className="text-slate-500" />
                  {address}
                </span>
              )}
              {email && (
                <a href={`mailto:${email}`} className="inline-flex items-center gap-1.5 hover:text-slate-200">
                  <Mail size={13} className="text-slate-500" />
                  {email}
                </a>
              )}
              {safeWebsiteUrl && (
                <a
                  href={safeWebsiteUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 hover:text-slate-200"
                >
                  <Globe size={13} className="text-slate-500" />
                  Current Website
                </a>
              )}
            </div>
          </div>

          {/* Interactive Booking / Quote Card */}
          <div
            id="quote-widget"
            className="lg:col-span-5 rounded-3xl bg-slate-900 border border-slate-800 p-6 shadow-2xl space-y-5"
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-lg font-extrabold text-white">Request an Instant Quote</h2>
                <p className="text-xs text-slate-400">Interactive booking concept for {name}</p>
              </div>
              <span className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-blue-600/20 text-blue-300 border border-blue-500/30">
                30-Sec Flow
              </span>
            </div>

            {submittedRef ? (
              <div className="p-5 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 space-y-3 text-center">
                <CheckCircle2 size={32} className="mx-auto text-emerald-400" />
                <div className="space-y-1">
                  <p className="text-sm font-extrabold text-white">Request Confirmed ({submittedRef})</p>
                  <p className="text-xs text-slate-300">
                    Thanks, {contactName}. Your <span className="font-semibold text-white">{selectedService}</span>{' '}
                    request ({timeframe}) is ready for {name}&apos;s team.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSubmittedRef(null);
                    setNotes('');
                  }}
                  className="inline-flex items-center justify-center px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200 transition-colors"
                >
                  Submit Another Request
                </button>
              </div>
            ) : (
              <form onSubmit={handleRequestSubmit} className="space-y-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-300">Select Service</label>
                  <div className="grid grid-cols-1 gap-2">
                    {serviceOptions.map((option) => (
                      <button
                        key={option}
                        type="button"
                        onClick={() => setSelectedService(option)}
                        className={`text-left px-3.5 py-2.5 rounded-xl text-xs font-semibold border transition-all ${
                          selectedService === option
                            ? 'bg-blue-600/20 border-blue-500 text-white shadow-sm'
                            : 'bg-slate-950/70 border-slate-800 text-slate-300 hover:border-slate-700'
                        }`}
                      >
                        {option}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-300">Preferred Timeframe</label>
                  <div className="grid grid-cols-3 gap-2">
                    {(['Today', 'This Week', 'Flexible'] as const).map((slot) => (
                      <button
                        key={slot}
                        type="button"
                        onClick={() => setTimeframe(slot)}
                        className={`py-2 rounded-xl text-xs font-bold border transition-all ${
                          timeframe === slot
                            ? 'bg-indigo-600 border-indigo-500 text-white'
                            : 'bg-slate-950/70 border-slate-800 text-slate-300 hover:border-slate-700'
                        }`}
                      >
                        {slot}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    type="text"
                    required
                    value={contactName}
                    onChange={(e) => setContactName(e.target.value)}
                    placeholder="Your name"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
                  />
                  <input
                    type="text"
                    required
                    value={contactInfo}
                    onChange={(e) => setContactInfo(e.target.value)}
                    placeholder="Phone or email"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
                  />
                </div>

                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Briefly describe what you need..."
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-blue-500 resize-none"
                />

                <button
                  type="submit"
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white text-xs font-extrabold shadow-lg shadow-blue-600/25 transition-all"
                >
                  <span>Request Instant Quote</span>
                  <ArrowRight size={14} />
                </button>
              </form>
            )}
          </div>
        </section>

        {/* Conversion Audit Summary */}
        <section className="rounded-3xl bg-slate-900/70 border border-slate-800 p-6 sm:p-8 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h2 className="text-lg sm:text-xl font-extrabold text-white">Conversion Audit Summary for {name}</h2>
              <p className="text-xs sm:text-sm text-slate-400">
                Key customer-journey improvements modeled in this interactive concept
              </p>
            </div>
            <span className="self-start sm:self-auto text-[11px] font-bold px-3 py-1 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30">
              Tailored Recommendations
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-5 rounded-2xl bg-slate-950/80 border border-amber-500/25 space-y-2">
              <div className="text-xs font-bold uppercase tracking-wider text-amber-300">Current Bottleneck</div>
              <p className="text-sm text-slate-200 leading-relaxed">{weakness}</p>
            </div>
            <div className="p-5 rounded-2xl bg-slate-950/80 border border-emerald-500/25 space-y-2">
              <div className="text-xs font-bold uppercase tracking-wider text-emerald-300">Concept Upgrade</div>
              <p className="text-sm text-slate-200 leading-relaxed">
                Replaces friction with an above-the-fold quote &amp; scheduling flow, verified local trust proof, and
                direct click-to-call access for {city} visitors.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {auditSignals.map((signal, idx) => (
              <div
                key={`${signal.label}-${idx}`}
                className="p-4 rounded-2xl bg-slate-950/70 border border-slate-800 flex items-start justify-between gap-3"
              >
                <div className="space-y-1 min-w-0">
                  <div className="text-xs font-bold text-slate-200">{signal.label}</div>
                  <div className="text-xs text-slate-400 leading-relaxed">{signal.value}</div>
                </div>
                <span
                  className={`flex-shrink-0 text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                    signal.severity === 'positive'
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                      : signal.severity === 'critical'
                      ? 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                      : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                  }`}
                >
                  {signal.severity === 'positive' ? 'Strong' : signal.severity === 'critical' ? 'High Impact' : 'Opportunity'}
                </span>
              </div>
            ))}
          </div>
        </section>
      </div>
    </main>
  );
}
