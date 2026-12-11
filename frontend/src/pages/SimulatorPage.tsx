import React, { useEffect, useState } from 'react';
import { KpiCard } from '../components/KpiCard';
import { ErrorPanel, LoadingPanel } from '../components/States';
import { apiPost, formatCompactGBP, formatGBP, formatNum } from '../lib/api';
import type { FilterOptions } from '../types/api';

interface SimulatorResponse {
  hypothetical_notice: string;
  scenario_type: string;
  baseline: { net_value_gbp: number; gross_value_gbp: number; units_net: number };
  simulated: { net_value_gbp: number; units_net: number };
  difference: { net_value_gbp: number; net_value_pct: number; units_net: number };
  details: {
    label?: string;
    top_contributors?: Array<{
      stock_code: string;
      description: string;
      baseline_gbp: number;
      required_uplift_gbp: number;
      required_growth_pct: number;
    }>;
  };
  assumptions: string[];
}

export const SimulatorPage: React.FC<{ filters: FilterOptions | null }> = ({ filters }) => {
  const [scenarioType, setScenarioType] = useState<'volume_shift' | 'exclude_cancellations' | 'maintain_prior_volume' | 'target_contribution'>('volume_shift');
  const [startDate, setStartDate] = useState('2011-01-01');
  const [endDate, setEndDate] = useState('2011-12-09');
  const [country, setCountry] = useState('ALL');
  const [stockCode, setStockCode] = useState('ALL');
  const [volumePct, setVolumePct] = useState(15);
  const [targetUplift, setTargetUplift] = useState(50000);

  const [data, setData] = useState<SimulatorResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const runSim = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiPost<SimulatorResponse>('/api/simulator', {
        scenario_type: scenarioType,
        start_date: startDate,
        end_date: endDate,
        country: country !== 'ALL' ? country : null,
        stock_code: stockCode !== 'ALL' ? stockCode : null,
        volume_change_pct: volumePct,
        target_uplift_gbp: targetUplift,
      });
      setData(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Simulation failed');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void runSim();
  }, [scenarioType, startDate, endDate, country, stockCode, volumePct, targetUplift]);

  return (
    <div className="space-y-8">
      <div className="border-l-2 border-[#111111] bg-white px-5 py-3.5 text-xs text-[#242424] border-y border-r border-[#E8E6E1]">
        <span className="font-semibold uppercase tracking-[0.12em] text-[#111111]">Hypothetical Counterfactual Notice: </span>
        Simulated outcomes reflect historical what-if assumptions only—not actual performance or guaranteed future revenue.
      </div>

      <div className="border border-[#E8E6E1] bg-white p-6 space-y-5">
        <div className="text-[11px] font-medium uppercase tracking-[0.14em] text-[#77746F]">
          User-Adjusted Scenario Assumptions
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label className="block text-[10px] font-medium uppercase tracking-[0.12em] text-[#77746F]">Scenario Model</label>
            <select
              value={scenarioType}
              onChange={(e) => setScenarioType(e.target.value as typeof scenarioType)}
              className="mt-1 w-full border border-[#E8E6E1] bg-[#F5F4F0] px-2.5 py-1.5 text-xs text-[#111111]"
            >
              <option value="volume_shift">Volume Shift (%)</option>
              <option value="exclude_cancellations">Zero-Cancellation Upper Bound</option>
              <option value="maintain_prior_volume">Maintain 2010 Volume in 2011</option>
              <option value="target_contribution">Target Uplift Contribution</option>
            </select>
          </div>
          <div>
            <label className="block text-[10px] font-medium uppercase tracking-[0.12em] text-[#77746F]">Country Scope</label>
            <select
              value={country}
              onChange={(e) => setCountry(e.target.value)}
              className="mt-1 w-full border border-[#E8E6E1] bg-[#F5F4F0] px-2.5 py-1.5 text-xs text-[#111111]"
            >
              <option value="ALL">All Countries</option>
              {filters?.countries.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[10px] font-medium uppercase tracking-[0.12em] text-[#77746F]">Product Scope</label>
            <select
              value={stockCode}
              onChange={(e) => setStockCode(e.target.value)}
              className="mt-1 w-full border border-[#E8E6E1] bg-[#F5F4F0] px-2.5 py-1.5 text-xs text-[#111111]"
            >
              <option value="ALL">All Merchandise</option>
              {filters?.products.map((p) => (
                <option key={p.stock_code} value={p.stock_code}>
                  {p.stock_code} — {p.description.slice(0, 26)}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[10px] font-medium uppercase tracking-[0.12em] text-[#77746F]">Historical Window</label>
            <div className="mt-1 flex gap-1.5">
              <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="w-1/2 border border-[#E8E6E1] bg-[#F5F4F0] px-2 py-1.5 text-[11px]" />
              <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className="w-1/2 border border-[#E8E6E1] bg-[#F5F4F0] px-2 py-1.5 text-[11px]" />
            </div>
          </div>
        </div>

        {scenarioType === 'volume_shift' && (
          <div className="border-t border-[#E8E6E1] pt-4">
            <div className="flex justify-between text-xs">
              <span className="font-medium text-[#242424]">Assumed Volume Shift (%)</span>
              <span className="font-mono font-semibold text-[#111111]">{volumePct > 0 ? `+${volumePct}%` : `${volumePct}%`}</span>
            </div>
            <input
              type="range"
              min={-50}
              max={100}
              step={5}
              value={volumePct}
              onChange={(e) => setVolumePct(Number(e.target.value))}
              className="mt-2 w-full accent-[#111111]"
            />
          </div>
        )}

        {scenarioType === 'target_contribution' && (
          <div className="border-t border-[#E8E6E1] pt-4">
            <label className="block text-xs font-medium text-[#242424]">Target Sales Uplift (GBP £)</label>
            <input
              type="number"
              min={1000}
              step={5000}
              value={targetUplift}
              onChange={(e) => setTargetUplift(Number(e.target.value))}
              className="mt-1 w-48 border border-[#E8E6E1] bg-[#F5F4F0] px-3 py-1.5 font-mono text-xs"
            />
          </div>
        )}
      </div>

      {loading && <LoadingPanel label="Computing counterfactual scenario..." />}
      {error && <ErrorPanel message={error} onRetry={runSim} />}

      {!loading && !error && data && (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <KpiCard
              label="Actual Historical Baseline"
              value={formatCompactGBP(data.baseline.net_value_gbp)}
              subtext={`${formatNum(data.baseline.units_net)} actual net units`}
            />
            <KpiCard
              label="Estimated Scenario Outcome"
              value={formatCompactGBP(data.simulated.net_value_gbp)}
              subtext={`${formatNum(data.simulated.units_net)} estimated units (Hypothetical)`}
            />
            <KpiCard
              label="Estimated Variance"
              value={`${data.difference.net_value_gbp >= 0 ? '+' : ''}${formatGBP(data.difference.net_value_gbp)}`}
              subtext={`${data.difference.net_value_pct >= 0 ? '+' : ''}${data.difference.net_value_pct}% vs actual baseline`}
              tone={data.difference.net_value_gbp >= 0 ? 'positive' : 'negative'}
            />
          </div>

          {data.details.top_contributors && (
            <div className="border border-[#E8E6E1] bg-white">
              <div className="border-b border-[#E8E6E1] px-6 py-4">
                <h3 className="font-display text-sm font-semibold text-[#111111]">Proportional Contribution Schedule (Top 10 SKUs)</h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#E8E6E1] bg-[#F5F4F0] text-[10px] uppercase tracking-wider text-[#77746F]">
                    <tr>
                      <th className="px-5 py-3">SKU</th>
                      <th className="px-5 py-3">Description</th>
                      <th className="px-5 py-3 text-right">Actual Baseline</th>
                      <th className="px-5 py-3 text-right">Estimated Uplift</th>
                      <th className="px-5 py-3 text-right">Required Growth</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E8E6E1]">
                    {data.details.top_contributors.map((c) => (
                      <tr key={c.stock_code} className="hover:bg-[#F5F4F0]/60">
                        <td className="px-5 py-2.5 font-mono font-medium text-[#111111]">{c.stock_code}</td>
                        <td className="px-5 py-2.5 text-[#242424]">{c.description}</td>
                        <td className="px-5 py-2.5 text-right font-mono tabular-nums">{formatGBP(c.baseline_gbp)}</td>
                        <td className="px-5 py-2.5 text-right font-mono font-semibold text-[#2E6F5E] tabular-nums">+{formatGBP(c.required_uplift_gbp)}</td>
                        <td className="px-5 py-2.5 text-right font-mono tabular-nums">+{c.required_growth_pct}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="border border-[#E8E6E1] bg-white p-6">
            <h3 className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#77746F]">Model Assumptions &amp; Limitations</h3>
            <ul className="mt-2.5 space-y-1.5 text-xs text-[#77746F]">
              {data.assumptions.map((a, i) => (
                <li key={i}>• {a}</li>
              ))}
            </ul>
          </div>
        </>
      )}
    </div>
  );
};
