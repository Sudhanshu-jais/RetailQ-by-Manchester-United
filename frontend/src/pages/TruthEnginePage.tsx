import React, { useEffect, useState } from 'react';
import { AlertTriangle, ArrowRight, CheckCircle2, ShieldCheck } from 'lucide-react';
import { ErrorPanel, LoadingPanel } from '../components/States';
import { apiGet, formatGBP, formatNum } from '../lib/api';
import type { TruthEngineResponse } from '../types/api';

export const TruthEnginePage: React.FC = () => {
  const [data, setData] = useState<TruthEngineResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await apiGet<TruthEngineResponse>('/api/truth-engine'));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load Truth Engine');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  if (loading) return <LoadingPanel label="Loading Truth Engine audit trail..." />;
  if (error) return <ErrorPanel message={error} onRetry={load} />;
  if (!data) return null;

  return (
    <div className="space-y-6">
      {/* Score + Formula */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-indigo-600">
            <ShieldCheck className="h-4 w-4" />
            Data Quality Score
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <span className="text-4xl font-bold tracking-tight text-slate-900 tabular-nums">
              {data.data_quality.overall_score}
            </span>
            <span className="text-sm font-medium text-slate-500">/ 100</span>
          </div>
          <p className="mt-3 text-xs leading-relaxed text-slate-600">
            {data.data_quality.formula_description}
          </p>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:col-span-2">
          {data.data_quality.components.map((comp) => (
            <div key={comp.name} className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-800">{comp.name}</span>
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-mono text-slate-600">
                  Weight {(comp.weight * 100).toFixed(0)}%
                </span>
              </div>
              <div className="mt-2 flex items-center gap-3">
                <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100">
                  <div
                    className="h-full rounded-full bg-indigo-600"
                    style={{ width: `${comp.score}%` }}
                  />
                </div>
                <span className="font-mono text-xs font-semibold text-slate-900">{comp.score}%</span>
              </div>
              <p className="mt-2 text-[11px] text-slate-500">{comp.detail}</p>
            </div>
          ))}
        </div>
      </div>

      {/* Warnings */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {data.warnings.map((w, idx) => (
          <div
            key={idx}
            className={`rounded-xl border p-4 ${
              w.severity === 'high'
                ? 'border-amber-200 bg-amber-50/80'
                : 'border-slate-200 bg-white'
            }`}
          >
            <div className="flex items-start gap-2.5">
              <AlertTriangle
                className={`mt-0.5 h-4 w-4 shrink-0 ${
                  w.severity === 'high' ? 'text-amber-600' : 'text-slate-500'
                }`}
              />
              <div>
                <div className="text-xs font-semibold text-slate-900">{w.title}</div>
                <p className="mt-1 text-xs leading-relaxed text-slate-600">{w.detail}</p>
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Cleaning Impact Spotlight: Example Where Cleaning Changes the Answer */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
        <h2 className="text-sm font-semibold text-slate-900">
          Proof: Where Cleaning Changes the Business Answer
        </h2>
        <p className="mt-0.5 text-xs text-slate-500">
          Counting gross sales without cancellation reversals falsely ranks single-invoice mega-orders as #1 and #2 products.
        </p>
        <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
          {data.cleaning_impact_examples.reversal_spotlights.map((item) => (
            <div key={item.stock_code} className="rounded-lg border border-slate-200 bg-slate-50 p-4">
              <div className="flex items-center justify-between">
                <span className="font-mono text-xs font-bold text-indigo-700">SKU {item.stock_code}</span>
                <span className="rounded bg-rose-100 px-2 py-0.5 text-[11px] font-semibold text-rose-700">
                  -{formatGBP(item.difference_gbp)} reversed
                </span>
              </div>
              <div className="mt-1 text-xs font-medium text-slate-800">{item.description}</div>
              <div className="mt-3 flex items-center gap-3 text-xs">
                <div>
                  <div className="text-[10px] uppercase text-slate-500">Uncleaned Gross</div>
                  <div className="font-mono font-semibold text-slate-700">{formatGBP(item.gross_uncleaned_gbp)}</div>
                </div>
                <ArrowRight className="h-4 w-4 text-slate-400" />
                <div>
                  <div className="text-[10px] uppercase text-slate-500">True Net Merchandise</div>
                  <div className="font-mono font-semibold text-emerald-700">{formatGBP(item.net_after_cancellations_gbp)}</div>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Before vs After Table */}
      <div className="rounded-xl border border-slate-200 bg-white shadow-xs">
        <div className="border-b border-slate-200 px-5 py-4">
          <h2 className="text-sm font-semibold text-slate-900">Before vs. After Cleaning Metric Comparison</h2>
          <p className="text-xs text-slate-500">
            Raw workbook ({formatNum(data.raw_meta.raw_total_rows)} rows) vs. Clean All vs. Clean Merchandise (excluding POST/M/D/BANK CHARGES)
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-3">Metric</th>
                <th className="px-4 py-3">Unit</th>
                <th className="px-4 py-3 text-right">Raw Workbook</th>
                <th className="px-4 py-3 text-right">Clean (All Retained)</th>
                <th className="px-4 py-3 text-right">Clean Merchandise</th>
                <th className="px-4 py-3 text-right">Delta (Raw → Merch)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.comparison_table.map((r) => {
                const isGBP = r.unit.includes('GBP');
                const fmt = (v: number) => (isGBP ? formatGBP(v) : formatNum(v));
                return (
                  <tr key={r.metric} className="hover:bg-slate-50/70">
                    <td className="px-4 py-2.5 font-medium text-slate-900">{r.metric}</td>
                    <td className="px-4 py-2.5 text-slate-500">{r.unit}</td>
                    <td className="px-4 py-2.5 text-right font-mono text-slate-600 tabular-nums">{fmt(r.raw)}</td>
                    <td className="px-4 py-2.5 text-right font-mono text-slate-700 tabular-nums">{fmt(r.clean_all)}</td>
                    <td className="px-4 py-2.5 text-right font-mono font-semibold text-slate-900 tabular-nums">
                      {fmt(r.clean_merchandise)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-indigo-700 tabular-nums">
                      {r.delta_raw_to_merch > 0 ? `+${fmt(r.delta_raw_to_merch)}` : fmt(r.delta_raw_to_merch)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Audit Trail */}
      <div className="rounded-xl border border-slate-200 bg-white shadow-xs">
        <div className="border-b border-slate-200 px-5 py-4">
          <h2 className="text-sm font-semibold text-slate-900">Transparent Cleaning Audit Trail (7 Rules)</h2>
        </div>
        <div className="divide-y divide-slate-100">
          {data.audit_steps.map((s) => (
            <div key={s.rule_id} className="flex flex-col justify-between gap-3 px-5 py-4 sm:flex-row sm:items-center">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                  <span className="font-mono text-[11px] font-semibold text-indigo-700">{s.rule_id}</span>
                  <span className="text-xs font-semibold text-slate-900">{s.title}</span>
                </div>
                <p className="text-xs text-slate-600">{s.description}</p>
              </div>
              <div className="flex shrink-0 items-center gap-4 text-right">
                <div>
                  <div className="text-[10px] uppercase text-slate-400">Rows</div>
                  <div className="font-mono text-xs font-semibold text-slate-900">{formatNum(s.rows_affected)}</div>
                </div>
                <div>
                  <div className="text-[10px] uppercase text-slate-400">Value Impact</div>
                  <div className="font-mono text-xs font-semibold text-slate-900">{formatGBP(s.value_impact_gbp)}</div>
                </div>
                <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[10px] font-semibold uppercase text-slate-700">
                  {s.action.replace(/_/g, ' ')}
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
