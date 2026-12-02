'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Brain,
  Cpu,
  Flame,
  Loader2,
  RefreshCw,
  Sparkles,
  Terminal,
  TrendingDown,
  TrendingUp
} from 'lucide-react';
import type { LeadModelInsight, LeadModelSummary } from '@/lib/types';

interface LeadIntelligencePanelProps {
  refreshTrigger?: number;
}

function formatSourceLabel(label: string) {
  return label.replace(/_/g, ' ');
}

function InsightChips({
  title,
  items,
  emptyLabel,
  formatLabel
}: {
  title: string;
  items: LeadModelInsight[];
  emptyLabel: string;
  formatLabel?: (label: string) => string;
}) {
  return (
    <div className="space-y-1.5">
      <div className="text-[10px] font-extrabold uppercase tracking-wider text-gray-400">{title}</div>
      {items.length === 0 ? (
        <div className="text-[11px] font-medium text-gray-400">{emptyLabel}</div>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          {items.slice(0, 4).map((item) => {
            const pct = Math.round(item.winRate * 100);
            const displayLabel = formatLabel ? formatLabel(item.label) : item.label;
            return (
              <span
                key={`${title}-${item.key}`}
                className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50/80 px-2.5 py-1 text-[11px] font-bold text-emerald-900"
                title={`${item.wins}/${item.total} wins (${pct}% smoothed win rate)`}
              >
                <span className="truncate max-w-[140px]">{displayLabel}</span>
                <span className="rounded-full bg-white px-1.5 py-0.2 text-[10px] font-extrabold text-emerald-700 border border-emerald-200/80 tabular-nums">
                  {pct}%
                </span>
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function LeadIntelligencePanel({ refreshTrigger = 0 }: LeadIntelligencePanelProps) {
  const [model, setModel] = useState<LeadModelSummary | null>(null);
  const [localPythonAvailable, setLocalPythonAvailable] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(true);
  const [retraining, setRetraining] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchModel = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch('/api/lead-model');
      const data = (await res.json()) as {
        model?: LeadModelSummary;
        localPythonAvailable?: boolean;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || 'Failed to load lead intelligence model.');
      setModel(data.model || null);
      if (typeof data.localPythonAvailable === 'boolean') {
        setLocalPythonAvailable(data.localPythonAvailable);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load lead intelligence.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchModel();
  }, [fetchModel, refreshTrigger]);

  async function handleRetrain() {
    setRetraining(true);
    setError(null);
    try {
      const res = await fetch('/api/lead-model', { method: 'POST' });
      const data = (await res.json()) as {
        model?: LeadModelSummary;
        localPythonAvailable?: boolean;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || 'Failed to retrain model.');
      if (data.model) setModel(data.model);
      if (typeof data.localPythonAvailable === 'boolean') {
        setLocalPythonAvailable(data.localPythonAvailable);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to retrain model.');
    } finally {
      setRetraining(false);
    }
  }

  const accuracyPct = model ? Math.round(model.accuracy * 100) : 0;
  const winRatePct = model ? Math.round(model.baselineWinRate * 100) : 0;
  const calibrationMeta =
    model?.calibrationStage === 'calibrated'
      ? { label: 'Calibrated', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' }
      : model?.calibrationStage === 'warming'
      ? { label: 'Warming', cls: 'bg-amber-50 text-amber-700 border-amber-200' }
      : { label: 'Cold start', cls: 'bg-slate-100 text-slate-700 border-slate-200' };
  const demoLift = model?.demoLift;
  const hasDemoLiftData =
    Boolean(demoLift) && (demoLift!.withDemoCount > 0 || demoLift!.withoutDemoCount > 0);
  const withDemoPct = demoLift ? Math.round(demoLift.withDemoWinRate * 100) : 0;
  const withoutDemoPct = demoLift ? Math.round(demoLift.withoutDemoWinRate * 100) : 0;
  const demoDeltaPct = withDemoPct - withoutDemoPct;
  const isPythonTrainer = model?.trainer === 'python-sklearn';
  const metrics = model?.metrics;
  const hasValidationMetrics = Boolean(
    metrics &&
      (typeof metrics.rocAuc === 'number' ||
        typeof metrics.f1 === 'number' ||
        typeof metrics.cvAccuracy === 'number' ||
        typeof metrics.brierScore === 'number' ||
        typeof metrics.gbmBenchmarkAuc === 'number')
  );

  return (
    <div className="panel p-6 space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-gray-100 pb-4">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-2xl bg-indigo-50 text-indigo-600 border border-indigo-100 flex items-center justify-center flex-shrink-0">
            <Brain className="w-4.5 h-4.5" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-base font-extrabold text-gray-900 tracking-tight">
                Lead Intelligence &amp; Self-Learning Model
              </h3>
              {model && (
                <>
                  <span
                    className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full border ${
                      model.isTrained
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : 'bg-amber-50 text-amber-700 border-amber-200'
                    }`}
                  >
                    {model.isTrained ? 'Active & Trained' : 'Untrained (Prior Mode)'}
                  </span>
                  <span
                    className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full border ${calibrationMeta.cls}`}
                  >
                    {calibrationMeta.label}
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 text-[10px] font-extrabold px-2 py-0.5 rounded-full border ${
                      isPythonTrainer
                        ? 'bg-blue-50 text-blue-700 border-blue-200'
                        : 'bg-slate-100 text-slate-700 border-slate-200'
                    }`}
                    title={
                      isPythonTrainer
                        ? 'Trained using Python scikit-learn cross-validated pipeline'
                        : 'Trained using built-in online TypeScript logistic regression'
                    }
                  >
                    <Cpu className="w-2.5 h-2.5" />
                    <span>{isPythonTrainer ? 'Python scikit-learn' : 'Online TS'}</span>
                  </span>
                </>
              )}
            </div>
            <p className="text-xs text-gray-500 font-medium mt-0.5">
              Learns from your Hot / Warm / Cold lead ratings and real outreach replies to rank future prospects
            </p>
          </div>
        </div>

        <button
          onClick={handleRetrain}
          disabled={retraining || loading}
          className="btn secondary text-xs py-2 px-3.5 flex items-center gap-1.5 self-start sm:self-auto disabled:opacity-50"
        >
          {retraining ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-600" />
          ) : (
            <RefreshCw className="w-3.5 h-3.5 text-indigo-600" />
          )}
          <span>{retraining ? 'Retraining…' : 'Retrain Model'}</span>
        </button>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-700 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 flex-shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <div className="py-8 flex items-center justify-center gap-2 text-xs font-semibold text-gray-400">
          <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
          <span>Loading learned model metrics…</span>
        </div>
      ) : !model || !model.isTrained || model.sampleCount === 0 ? (
        <div className="rounded-2xl border border-dashed border-gray-200 bg-gray-50/70 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-8 h-8 rounded-xl bg-amber-50 text-amber-600 border border-amber-200 flex items-center justify-center flex-shrink-0 mt-0.5">
              <Flame className="w-4 h-4" />
            </div>
            <div className="space-y-1">
              <div className="text-xs font-extrabold text-gray-900">
                No training outcomes yet — using smart prior weights
              </div>
              <p className="text-xs text-gray-500 leading-relaxed">
                Rate prospects as <span className="font-bold text-gray-700">Hot</span>,{' '}
                <span className="font-bold text-gray-700">Warm</span>, or{' '}
                <span className="font-bold text-gray-700">Cold</span> in the Prospecting Hub (or send outreach and
                track replies), then click <span className="font-bold text-gray-700">Retrain Model</span> to surface
                winning niches, sources, and signals.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-4 flex-shrink-0 text-center">
            <div className="px-3 py-2 rounded-xl bg-white border border-gray-200">
              <div className="text-sm font-extrabold text-gray-900 tabular-nums">{model?.sampleCount ?? 0}</div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-gray-400">Samples</div>
            </div>
            <div className="px-3 py-2 rounded-xl bg-white border border-gray-200">
              <div className="text-sm font-extrabold text-gray-900 tabular-nums">—</div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-gray-400">Accuracy</div>
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          {/* Compact Model Stats */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="p-3 rounded-2xl bg-gray-50/80 border border-gray-100">
              <div className="text-[10px] font-bold uppercase tracking-wider text-gray-400">Training Samples</div>
              <div className="text-lg font-extrabold text-gray-900 tabular-nums mt-0.5">
                {model.sampleCount}
              </div>
              <div className="text-[11px] font-medium text-gray-500">{model.positiveCount} positive wins</div>
            </div>

            <div className="p-3 rounded-2xl bg-indigo-50/60 border border-indigo-100">
              <div className="text-[10px] font-bold uppercase tracking-wider text-indigo-500">Model Accuracy</div>
              <div className="text-lg font-extrabold text-indigo-900 tabular-nums mt-0.5">{accuracyPct}%</div>
              <div className="text-[11px] font-medium text-indigo-700/80">In-sample fit</div>
            </div>

            <div className="p-3 rounded-2xl bg-emerald-50/60 border border-emerald-100">
              <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-600">Baseline Win Rate</div>
              <div className="text-lg font-extrabold text-emerald-900 tabular-nums mt-0.5">{winRatePct}%</div>
              <div className="text-[11px] font-medium text-emerald-700/80">Hot / replied share</div>
            </div>

            <div className="p-3 rounded-2xl bg-gray-50/80 border border-gray-100">
              <div className="text-[10px] font-bold uppercase tracking-wider text-gray-400">Last Trained</div>
              <div className="text-xs font-extrabold text-gray-900 mt-1.5 truncate">
                {model.updatedAt ? new Date(model.updatedAt).toLocaleDateString() : 'Just now'}
              </div>
              <div className="text-[11px] font-medium text-gray-500">Auto-updates on ratings</div>
            </div>
          </div>

          {hasValidationMetrics && metrics && (
            <div className="p-3.5 rounded-2xl bg-indigo-50/50 border border-indigo-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="text-[10px] font-extrabold uppercase tracking-wider text-indigo-700">
                  Cross-Validated Model Metrics
                </div>
                <div className="text-xs text-gray-600 font-medium mt-0.5">
                  Engine: <span className="font-bold text-gray-800">{metrics.modelFamily}</span>
                  {typeof metrics.bestC === 'number' && (
                    <span className="text-gray-400 ml-1.5">(C={metrics.bestC})</span>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                {typeof metrics.rocAuc === 'number' && (
                  <div className="px-2.5 py-1 rounded-xl bg-white border border-indigo-100 text-xs">
                    <span className="text-gray-500 font-semibold">ROC-AUC: </span>
                    <span className="font-extrabold text-indigo-900 tabular-nums">
                      {metrics.rocAuc.toFixed(2)}
                    </span>
                  </div>
                )}
                {typeof metrics.f1 === 'number' && (
                  <div className="px-2.5 py-1 rounded-xl bg-white border border-indigo-100 text-xs">
                    <span className="text-gray-500 font-semibold">F1: </span>
                    <span className="font-extrabold text-indigo-900 tabular-nums">
                      {metrics.f1.toFixed(2)}
                    </span>
                  </div>
                )}
                {typeof metrics.cvAccuracy === 'number' && (
                  <div className="px-2.5 py-1 rounded-xl bg-white border border-indigo-100 text-xs">
                    <span className="text-gray-500 font-semibold">CV Acc: </span>
                    <span className="font-extrabold text-indigo-900 tabular-nums">
                      {Math.round(metrics.cvAccuracy * 100)}%
                    </span>
                  </div>
                )}
                {typeof metrics.brierScore === 'number' && (
                  <div className="px-2.5 py-1 rounded-xl bg-white border border-gray-200 text-xs">
                    <span className="text-gray-500 font-semibold">Brier: </span>
                    <span className="font-extrabold text-gray-800 tabular-nums">
                      {metrics.brierScore.toFixed(3)}
                    </span>
                  </div>
                )}
                {typeof metrics.gbmBenchmarkAuc === 'number' && (
                  <div className="px-2.5 py-1 rounded-xl bg-white border border-gray-200 text-xs">
                    <span className="text-gray-500 font-semibold">GBM AUC: </span>
                    <span className="font-extrabold text-gray-800 tabular-nums">
                      {metrics.gbmBenchmarkAuc.toFixed(2)}
                    </span>
                  </div>
                )}
              </div>
            </div>
          )}

          {hasDemoLiftData && demoLift && (
            <div className="p-3.5 rounded-2xl bg-blue-50/50 border border-blue-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="text-[10px] font-extrabold uppercase tracking-wider text-blue-700">
                  Demo Impact (With Demo vs No Demo)
                </div>
                <div className="text-xs text-gray-600 font-medium mt-0.5">
                  Comparing conversion win rates across leads with live v0 demos vs plain outreach
                </div>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <div className="px-3 py-1.5 rounded-xl bg-white border border-blue-100 text-xs">
                  <span className="text-gray-500 font-semibold">With demo: </span>
                  <span className="font-extrabold text-gray-900 tabular-nums">{withDemoPct}%</span>
                  <span className="text-[10px] text-gray-400 ml-1">({demoLift.withDemoCount})</span>
                </div>
                <div className="px-3 py-1.5 rounded-xl bg-white border border-gray-200 text-xs">
                  <span className="text-gray-500 font-semibold">No demo: </span>
                  <span className="font-extrabold text-gray-900 tabular-nums">{withoutDemoPct}%</span>
                  <span className="text-[10px] text-gray-400 ml-1">({demoLift.withoutDemoCount})</span>
                </div>
                {demoLift.withDemoCount > 0 && demoLift.withoutDemoCount > 0 && (
                  <span
                    className={`text-[10px] font-extrabold px-2.5 py-1 rounded-full border tabular-nums ${
                      demoDeltaPct >= 0
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : 'bg-rose-50 text-rose-700 border-rose-200'
                    }`}
                  >
                    {demoDeltaPct >= 0 ? `+${demoDeltaPct}%` : `${demoDeltaPct}%`} lift
                  </span>
                )}
              </div>
            </div>
          )}

          {/* Learned Feature Signals + What Is Working */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Positive & Negative Signal Drivers */}
            <div className="lg:col-span-6 p-4 rounded-2xl bg-gray-50/70 border border-gray-100 space-y-4">
              <div className="flex items-center gap-1.5 text-xs font-extrabold text-gray-900">
                <Sparkles className="w-3.5 h-3.5 text-indigo-600" />
                <span>Top Learned Lead Signals</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-2">
                  <div className="flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wider text-emerald-700">
                    <TrendingUp className="w-3 h-3" />
                    <span>Positive Drivers</span>
                  </div>
                  {model.topPositiveDrivers.length === 0 ? (
                    <div className="text-[11px] text-gray-400">Needs more positive samples</div>
                  ) : (
                    <div className="space-y-1.5">
                      {model.topPositiveDrivers.slice(0, 4).map((d) => (
                        <div
                          key={d.feature}
                          className="flex items-center justify-between gap-2 rounded-xl bg-white border border-emerald-100 px-2.5 py-1.5 text-[11px]"
                        >
                          <span className="font-semibold text-gray-800 truncate">{d.label}</span>
                          <span className="font-mono text-[10px] font-extrabold text-emerald-700 flex-shrink-0">
                            +{d.weight.toFixed(2)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="space-y-2">
                  <div className="flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wider text-rose-700">
                    <TrendingDown className="w-3 h-3" />
                    <span>Negative Drivers</span>
                  </div>
                  {model.topNegativeDrivers.length === 0 ? (
                    <div className="text-[11px] text-gray-400">No strong negative drivers yet</div>
                  ) : (
                    <div className="space-y-1.5">
                      {model.topNegativeDrivers.slice(0, 4).map((d) => (
                        <div
                          key={d.feature}
                          className="flex items-center justify-between gap-2 rounded-xl bg-white border border-rose-100 px-2.5 py-1.5 text-[11px]"
                        >
                          <span className="font-semibold text-gray-800 truncate">{d.label}</span>
                          <span className="font-mono text-[10px] font-extrabold text-rose-700 flex-shrink-0">
                            {d.weight.toFixed(2)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* What Is Working */}
            <div className="lg:col-span-6 p-4 rounded-2xl bg-gray-50/70 border border-gray-100 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-extrabold text-gray-900">
                  <Flame className="w-3.5 h-3.5 text-orange-500" />
                  <span>What Is Working</span>
                </div>
                {model.searchGuidance?.summary && (
                  <span className="text-[10px] font-semibold text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded-full border border-indigo-100 truncate max-w-[260px]">
                    Query Boost Active
                  </span>
                )}
              </div>

              <div className="space-y-2.5">
                <InsightChips
                  title="Winning Niches"
                  items={model.topNiches}
                  emptyLabel="Not enough niche outcomes yet"
                />
                <InsightChips
                  title="Winning Sources"
                  items={model.topSources}
                  emptyLabel="Not enough source outcomes yet"
                  formatLabel={formatSourceLabel}
                />
                <InsightChips
                  title="Winning Keywords"
                  items={model.topKeywords}
                  emptyLabel="Not enough keyword outcomes yet"
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {!loading && model?.trainer !== 'python-sklearn' && (
        <div className="pt-3 border-t border-gray-100 flex items-center gap-2 text-[11px] text-gray-500">
          <Terminal className="w-3.5 h-3.5 text-gray-400 flex-shrink-0" />
          <span>
            {localPythonAvailable
              ? 'Local Python trainer is available — click Retrain Model or run '
              : 'Tip: Run '}
            <code className="font-mono text-[10px] font-bold text-gray-700 bg-gray-100 px-1.5 py-0.5 rounded">
              pnpm ml:train
            </code>
            {' locally to fit a cross-validated scikit-learn model and sync weights straight to Supabase.'}
          </span>
        </div>
      )}
    </div>
  );
}
