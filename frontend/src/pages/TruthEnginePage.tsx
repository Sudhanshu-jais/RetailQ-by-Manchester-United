import React, { useEffect, useState } from 'react';
import { ArrowRight } from 'lucide-react';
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

  if (loading) return <LoadingPanel label="Loading Truth Engine reconciliation ledger..." />;
  if (error) return <ErrorPanel message={error} onRetry={load} />;
  if (!data) return null;

  return (
    <div className="space-y-8">
      {/* Score + Component Breakdown */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="border border-[#E8E6E1] bg-white p-6">
          <div className="text-[10px] font-medium uppercase tracking-[0.16em] text-[#77746F]">
            Structural Data Quality Score
          </div>
          <div className="font-display mt-3 flex items-baseline gap-2">
            <span className="text-4xl font-semibold tracking-tight text-[#111111] tabular-nums">
              {data.data_quality.overall_score}
            </span>
            <span className="text-sm text-[#77746F]">/ 100</span>
          </div>
          <p className="mt-3 text-xs leading-relaxed text-[#77746F]">
            {data.data_quality.formula_description}
          </p>
          <p className="mt-3 border-t border-[#E8E6E1] pt-3 text-[11px] text-[#77746F]">
            Note: A high structural score measures completeness and deduplication—it does not guarantee external accounting parity.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:col-span-2">
          {data.data_quality.components.map((comp) => (
            <div key={comp.name} className="border border-[#E8E6E1] bg-white p-5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#111111]">{comp.name}</span>
                <span className="font-mono text-[11px] text-[#77746F]">
                  Weight {(comp.weight * 100).toFixed(0)}%
                </span>
              </div>
              <div className="mt-3 flex items-center gap-3">
                <div className="h-1.5 flex-1 bg-[#E8E6E1]">
                  <div className="h-full bg-[#111111]" style={{ width: `${comp.score}%` }} />
                </div>
                <span className="font-mono text-xs font-semibold text-[#111111] tabular-nums">{comp.score}%</span>
              </div>
              <p className="mt-2.5 text-[11px] text-[#77746F]">{comp.detail}</p>
            </div>
          ))}
        </div>
      </div>

      {/* Material Audit Warnings */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {data.warnings.map((w, idx) => (
          <div key={idx} className="border border-[#E8E6E1] bg-white p-5">
            <div className="flex items-center justify-between">
              <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#9E3B3B]">
                {w.severity} priority
              </span>
            </div>
            <div className="mt-2 text-xs font-semibold text-[#111111]">{w.title}</div>
            <p className="mt-1.5 text-xs leading-relaxed text-[#77746F]">{w.detail}</p>
          </div>
        ))}
      </div>

      {/* Cleaning Impact Proof */}
      <div className="border border-[#E8E6E1] bg-white p-6">
        <h2 className="font-display text-sm font-semibold text-[#111111]">
          Reconciliation Proof: Where Cleaning Alters the Ranking
        </h2>
        <p className="mt-1 text-xs text-[#77746F]">
          Gross sales without cancellation matching falsely elevate single-invoice bulk reversals to top-selling positions.
        </p>
        <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2">
          {data.cleaning_impact_examples.reversal_spotlights.map((item) => (
            <div key={item.stock_code} className="border border-[#E8E6E1] bg-[#F5F4F0] p-5">
              <div className="flex items-center justify-between">
                <span className="font-mono text-xs font-semibold text-[#111111]">SKU {item.stock_code}</span>
                <span className="font-mono text-[11px] font-medium text-[#9E3B3B]">
                  -{formatGBP(item.difference_gbp)} reversed
                </span>
              </div>
              <div className="mt-1 text-xs text-[#242424]">{item.description}</div>
              <div className="mt-4 flex items-center gap-4 border-t border-[#E8E6E1] pt-3 text-xs">
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-[#77746F]">Uncleaned Gross</div>
                  <div className="font-mono font-medium text-[#242424] tabular-nums">{formatGBP(item.gross_uncleaned_gbp)}</div>
                </div>
                <ArrowRight className="h-3.5 w-3.5 text-[#A69F92]" />
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-[#77746F]">True Net Merchandise</div>
                  <div className="font-mono font-semibold text-[#2E6F5E] tabular-nums">{formatGBP(item.net_after_cancellations_gbp)}</div>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Before vs After Reconciliation Table */}
      <div className="border border-[#E8E6E1] bg-white">
        <div className="border-b border-[#E8E6E1] px-6 py-4">
          <h2 className="font-display text-sm font-semibold text-[#111111]">Before vs. After Reconciliation Ledger</h2>
          <p className="text-xs text-[#77746F]">
            Raw workbook ({formatNum(data.raw_meta.raw_total_rows)} rows) vs. Clean All vs. Clean Merchandise
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#E8E6E1] bg-[#F5F4F0] text-[10px] font-medium uppercase tracking-[0.12em] text-[#77746F]">
              <tr>
                <th className="px-5 py-3">Metric</th>
                <th className="px-5 py-3">Unit</th>
                <th className="px-5 py-3 text-right">Raw Workbook</th>
                <th className="px-5 py-3 text-right">Clean (All)</th>
                <th className="px-5 py-3 text-right">Clean Merchandise</th>
                <th className="px-5 py-3 text-right">Delta (Raw → Merch)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E8E6E1]">
              {data.comparison_table.map((r) => {
                const isGBP = r.unit.includes('GBP');
                const fmt = (v: number) => (isGBP ? formatGBP(v) : formatNum(v));
                return (
                  <tr key={r.metric} className="hover:bg-[#F5F4F0]/60">
                    <td className="px-5 py-2.5 font-medium text-[#111111]">{r.metric}</td>
                    <td className="px-5 py-2.5 text-[#77746F]">{r.unit}</td>
                    <td className="px-5 py-2.5 text-right font-mono text-[#77746F] tabular-nums">{fmt(r.raw)}</td>
                    <td className="px-5 py-2.5 text-right font-mono text-[#242424] tabular-nums">{fmt(r.clean_all)}</td>
                    <td className="px-5 py-2.5 text-right font-mono font-semibold text-[#111111] tabular-nums">
                      {fmt(r.clean_merchandise)}
                    </td>
                    <td className="px-5 py-2.5 text-right font-mono text-[#242424] tabular-nums">
                      {r.delta_raw_to_merch > 0 ? `+${fmt(r.delta_raw_to_merch)}` : fmt(r.delta_raw_to_merch)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* 7-Rule Audit Ledger */}
      <div className="border border-[#E8E6E1] bg-white">
        <div className="border-b border-[#E8E6E1] px-6 py-4">
          <h2 className="font-display text-sm font-semibold text-[#111111]">Cleaning Audit Trail (7 Rules)</h2>
        </div>
        <div className="divide-y divide-[#E8E6E1]">
          {data.audit_steps.map((s) => (
            <div key={s.rule_id} className="flex flex-col justify-between gap-4 px-6 py-4 sm:flex-row sm:items-center">
              <div className="space-y-1">
                <div className="flex items-center gap-2.5">
                  <span className="font-mono text-[11px] font-semibold text-[#111111]">{s.rule_id}</span>
                  <span className="text-xs font-semibold text-[#242424]">{s.title}</span>
                </div>
                <p className="text-xs text-[#77746F]">{s.description}</p>
              </div>
              <div className="flex shrink-0 items-center gap-6 text-right">
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-[#A69F92]">Rows</div>
                  <div className="font-mono text-xs font-semibold text-[#111111] tabular-nums">{formatNum(s.rows_affected)}</div>
                </div>
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-[#A69F92]">Value Impact</div>
                  <div className="font-mono text-xs font-semibold text-[#111111] tabular-nums">{formatGBP(s.value_impact_gbp)}</div>
                </div>
                <span className="border border-[#E8E6E1] bg-[#F5F4F0] px-2.5 py-1 font-mono text-[10px] uppercase text-[#242424]">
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
