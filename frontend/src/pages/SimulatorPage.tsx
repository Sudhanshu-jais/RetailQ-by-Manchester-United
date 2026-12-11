import React, { useEffect, useState } from 'react';
import { AlertCircle, Sliders } from 'lucide-react';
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
    <div className="space-y-6">
      <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900 flex items-center gap-2.5">
        <AlertCircle className="h-4 w-4 shrink-0 text-amber-600" />
        <span>
          <strong>Hypothetical Counterfactual Workspace:</strong> Simulated values are historical what-if exercises—not guaranteed future revenue, profit, or cash flow.
        </span>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
          <Sliders className="h-4 w-4 text-indigo-600" />
          Scenario Parameters
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label className="block text-[11px] font-medium text-slate-500">Scenario</label>
            <select
              value={scenarioType}
              onChange={(e) => setScenarioType(e.target.value as typeof scenarioType)}
              className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs"
            >
              <option value="volume_shift">Volume Shift (%)</option>
              <option value="exclude_cancellations">Zero-Cancellation Upper Bound</option>
              <option value="maintain_prior_volume">Maintain 2010 Volume in 2011</option>
              <option value="target_contribution">Target Uplift Contribution</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-500">Country Scope</label>
            <select
              value={country}
              onChange={(e) => setCountry(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs"
            >
              <option value="ALL">All Countries</option>
              {filters?.countries.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-500">Product Scope</label>
            <select
              value={stockCode}
              onChange={(e) => setStockCode(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs"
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
            <label className="block text-[11px] font-medium text-slate-500">Window</label>
            <div className="mt-1 flex gap-1.5">
              <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="w-1/2 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 text-[11px]" />
              <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className="w-1/2 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 text-[11px]" />
            </div>
          </div>
        </div>

        {scenarioType === 'volume_shift' && (
          <div className="pt-2">
            <div className="flex justify-between text-xs">
              <span className="font-medium text-slate-600">Volume Change (%)</span>
              <span className="font-mono font-semibold text-indigo-700">{volumePct > 0 ? `+${volumePct}%` : `${volumePct}%`}</span>
            </div>
            <input
              type="range"
              min={-50}
              max={100}
              step={5}
              value={volumePct}
              onChange={(e) => setVolumePct(Number(e.target.value))}
              className="mt-1 w-full accent-indigo-600"
            />
          </div>
        )}

        {scenarioType === 'target_contribution' && (
          <div className="pt-2">
            <label className="block text-xs font-medium text-slate-600">Target Sales Uplift (GBP £)</label>
            <input
              type="number"
              min={1000}
              step={5000}
              value={targetUplift}
              onChange={(e) => setTargetUplift(Number(e.target.value))}
              className="mt-1 w-48 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 font-mono text-xs"
            />
          </div>
        )}
      </div>

      {loading && <LoadingPanel label="Running historical simulation..." />}
      {error && <ErrorPanel message={error} onRetry={runSim} />}

      {!loading && !error && data && (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <KpiCard label="Baseline Net Value" value={formatCompactGBP(data.baseline.net_value_gbp)} subtext={`${formatNum(data.baseline.units_net)} net units`} />
            <KpiCard label="Simulated Net Value (Hypothetical)" value={formatCompactGBP(data.simulated.net_value_gbp)} subtext={`${formatNum(data.simulated.units_net)} simulated units`} />
            <KpiCard
              label="Simulated Difference"
              value={`${data.difference.net_value_gbp >= 0 ? '+' : ''}${formatGBP(data.difference.net_value_gbp)}`}
              subtext={`${data.difference.net_value_pct >= 0 ? '+' : ''}${data.difference.net_value_pct}% vs baseline`}
              tone={data.difference.net_value_gbp >= 0 ? 'positive' : 'negative'}
            />
          </div>

          {data.details.top_contributors && (
            <div className="rounded-xl border border-slate-200 bg-white shadow-xs">
              <div className="border-b border-slate-200 px-5 py-3.5">
                <h3 className="text-sm font-semibold text-slate-900">Top 10 Products Needed to Reach Target Uplift</h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-[11px] text-slate-500">
                    <tr>
                      <th className="px-4 py-2.5">SKU</th>
                      <th className="px-4 py-2.5">Description</th>
                      <th className="px-4 py-2.5 text-right">Baseline</th>
                      <th className="px-4 py-2.5 text-right">Required Uplift</th>
                      <th className="px-4 py-2.5 text-right">Growth %</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.details.top_contributors.map((c) => (
                      <tr key={c.stock_code}>
                        <td className="px-4 py-2 font-mono font-medium">{c.stock_code}</td>
                        <td className="px-4 py-2 text-slate-600">{c.description}</td>
                        <td className="px-4 py-2 text-right font-mono">{formatGBP(c.baseline_gbp)}</td>
                        <td className="px-4 py-2 text-right font-mono font-semibold text-indigo-700">+{formatGBP(c.required_uplift_gbp)}</td>
                        <td className="px-4 py-2 text-right font-mono">+{c.required_growth_pct}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-600">Scenario Assumptions &amp; Limitations</h3>
            <ul className="mt-2 space-y-1.5 text-xs text-slate-600">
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
