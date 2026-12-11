import React, { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { KpiCard } from '../components/KpiCard';
import { ErrorPanel, LoadingPanel } from '../components/States';
import { apiGet, formatCompactGBP, formatGBP, type DatasetMode } from '../lib/api';
import type { FilterOptions, RootCauseResponse } from '../types/api';

interface RootCausePageProps {
  dataset: DatasetMode;
  filters: FilterOptions | null;
  initialStockCode?: string;
}

export const RootCausePage: React.FC<RootCausePageProps> = ({ dataset, filters, initialStockCode }) => {
  const [pAStart, setPAStart] = useState(dataset === 'novamart' ? '2025-01-01' : '2010-09-01');
  const [pAEnd, setPAEnd] = useState(dataset === 'novamart' ? '2025-06-30' : '2010-11-30');
  const [pBStart, setPBStart] = useState(dataset === 'novamart' ? '2025-07-01' : '2011-09-01');
  const [pBEnd, setPBEnd] = useState(dataset === 'novamart' ? '2025-12-31' : '2011-11-30');
  const [country, setCountry] = useState('ALL');
  const [stockCode, setStockCode] = useState(initialStockCode || 'ALL');

  const [data, setData] = useState<RootCauseResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (initialStockCode) setStockCode(initialStockCode);
  }, [initialStockCode]);

  const runInvestigation = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiGet<RootCauseResponse>('/api/root-cause', {
        period_a_start: pAStart,
        period_a_end: pAEnd,
        period_b_start: pBStart,
        period_b_end: pBEnd,
        country: country !== 'ALL' ? country : undefined,
        stock_code: stockCode !== 'ALL' ? stockCode : undefined,
      });
      setData(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Investigation failed');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void runInvestigation();
  }, [pAStart, pAEnd, pBStart, pBEnd, country, stockCode]);

  const applyPreset = (preset: 'q4_yoy' | 'h1_h2_2011' | 'spring_yoy') => {
    if (preset === 'q4_yoy') {
      setPAStart('2010-09-01'); setPAEnd('2010-11-30');
      setPBStart('2011-09-01'); setPBEnd('2011-11-30');
    } else if (preset === 'h1_h2_2011') {
      setPAStart('2011-01-01'); setPAEnd('2011-06-30');
      setPBStart('2011-07-01'); setPBEnd('2011-12-09');
    } else {
      setPAStart('2010-03-01'); setPAEnd('2010-05-31');
      setPBStart('2011-03-01'); setPBEnd('2011-05-31');
    }
  };

  const decompChartData = data
    ? [
        { driver: 'Volume Effect', value: data.decomposition.volume_effect_gbp },
        { driver: 'Price Effect', value: data.decomposition.price_effect_gbp },
        { driver: 'Cancellation Shift', value: data.decomposition.cancellation_effect_gbp },
        { driver: 'Net Change', value: data.decomposition.net_delta_gbp },
      ]
    : [];

  return (
    <div className="space-y-8">
      <div className="border border-[#E8E6E1] bg-white p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div className="text-[11px] font-medium uppercase tracking-[0.14em] text-[#77746F]">
            Comparable-Period Investigation Scope
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => applyPreset('q4_yoy')}
              className="border border-[#E8E6E1] bg-[#F5F4F0] px-2.5 py-1 text-[11px] font-medium text-[#242424] hover:border-[#111111]"
            >
              Sep–Nov YoY
            </button>
            <button
              type="button"
              onClick={() => applyPreset('spring_yoy')}
              className="border border-[#E8E6E1] bg-[#F5F4F0] px-2.5 py-1 text-[11px] font-medium text-[#242424] hover:border-[#111111]"
            >
              Mar–May YoY
            </button>
            <button
              type="button"
              onClick={() => applyPreset('h1_h2_2011')}
              className="border border-[#E8E6E1] bg-[#F5F4F0] px-2.5 py-1 text-[11px] font-medium text-[#242424] hover:border-[#111111]"
            >
              H1 vs H2 2011
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <div>
            <label className="block text-[10px] font-medium uppercase tracking-[0.12em] text-[#77746F]">Period A Start</label>
            <input type="date" value={pAStart} onChange={(e) => setPAStart(e.target.value)} className="mt-1 w-full border border-[#E8E6E1] bg-[#F5F4F0] px-2.5 py-1.5 text-xs" />
          </div>
          <div>
            <label className="block text-[10px] font-medium uppercase tracking-[0.12em] text-[#77746F]">Period A End</label>
            <input type="date" value={pAEnd} onChange={(e) => setPAEnd(e.target.value)} className="mt-1 w-full border border-[#E8E6E1] bg-[#F5F4F0] px-2.5 py-1.5 text-xs" />
          </div>
          <div>
            <label className="block text-[10px] font-medium uppercase tracking-[0.12em] text-[#77746F]">Period B Start</label>
            <input type="date" value={pBStart} onChange={(e) => setPBStart(e.target.value)} className="mt-1 w-full border border-[#E8E6E1] bg-[#F5F4F0] px-2.5 py-1.5 text-xs" />
          </div>
          <div>
            <label className="block text-[10px] font-medium uppercase tracking-[0.12em] text-[#77746F]">Period B End</label>
            <input type="date" value={pBEnd} onChange={(e) => setPBEnd(e.target.value)} className="mt-1 w-full border border-[#E8E6E1] bg-[#F5F4F0] px-2.5 py-1.5 text-xs" />
          </div>
          <div>
            <label className="block text-[10px] font-medium uppercase tracking-[0.12em] text-[#77746F]">Country</label>
            <select value={country} onChange={(e) => setCountry(e.target.value)} className="mt-1 w-full border border-[#E8E6E1] bg-[#F5F4F0] px-2.5 py-1.5 text-xs">
              <option value="ALL">All Countries</option>
              {filters?.countries.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[10px] font-medium uppercase tracking-[0.12em] text-[#77746F]">Product (SKU)</label>
            <select value={stockCode} onChange={(e) => setStockCode(e.target.value)} className="mt-1 w-full border border-[#E8E6E1] bg-[#F5F4F0] px-2.5 py-1.5 text-xs">
              <option value="ALL">All Merchandise</option>
              {filters?.products.map((p) => (
                <option key={p.stock_code} value={p.stock_code}>
                  {p.stock_code} — {p.description.slice(0, 26)}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {loading && <LoadingPanel label="Decomposing volume, price, cancellation, and country drivers..." />}
      {error && <ErrorPanel message={error} onRetry={runInvestigation} />}

      {!loading && !error && data && (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <KpiCard
              label="First Period Sales"
              value={formatCompactGBP(data.period_a_summary.net_value_gbp)}
              subtext={`${data.period_a_summary.invoices.toLocaleString('en-IN')} orders · Avg ${formatGBP(data.period_a_summary.avg_unit_price_gbp)}/item`}
            />
            <KpiCard
              label="Second Period Sales"
              value={formatCompactGBP(data.period_b_summary.net_value_gbp)}
              subtext={`${data.period_b_summary.invoices.toLocaleString('en-IN')} orders · Avg ${formatGBP(data.period_b_summary.avg_unit_price_gbp)}/item`}
            />
            <KpiCard
              label="Total Sales Change"
              value={`${data.headline.net_delta_gbp >= 0 ? '+' : ''}${formatCompactGBP(data.headline.net_delta_gbp)}`}
              subtext={`${data.headline.net_delta_pct >= 0 ? '+' : ''}${data.headline.net_delta_pct}% vs first period`}
              tone={data.headline.net_delta_gbp >= 0 ? 'positive' : 'negative'}
            />
            <KpiCard
              label="Cancelled Share Shift"
              value={`${data.period_a_summary.cancellation_rate_pct}% → ${data.period_b_summary.cancellation_rate_pct}%`}
              subtext={`Saved/lost from returns: ${formatGBP(data.decomposition.cancellation_effect_gbp)}`}
            />
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <div className="border border-[#E8E6E1] bg-white p-6">
              <h2 className="font-display text-sm font-semibold text-[#111111]">What Drove the Sales Change? (₹)</h2>
              <p className="mb-5 text-xs text-[#77746F]">
                Shows how much came from selling more items, charging higher prices, or fewer returns
              </p>
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={decompChartData}>
                    <CartesianGrid strokeDasharray="2 2" stroke="#E8E6E1" vertical={false} />
                    <XAxis dataKey="driver" tick={{ fontSize: 11, fill: '#242424' }} axisLine={{ stroke: '#E8E6E1' }} tickLine={false} />
                    <YAxis tick={{ fontSize: 11, fill: '#77746F' }} axisLine={false} tickLine={false} tickFormatter={(v: number) => formatCompactGBP(v)} />
                    <ReferenceLine y={0} stroke="#A69F92" />
                    <Tooltip formatter={(val: unknown) => formatGBP(Number(val))} contentStyle={{ fontSize: 12, borderRadius: 0, borderColor: '#242424' }} />
                    <Bar dataKey="value" name="Impact (£)">
                      {decompChartData.map((entry, idx) => (
                        <Cell
                          key={idx}
                          fill={entry.driver === 'Net Change' ? '#111111' : entry.value >= 0 ? '#2E6F5E' : '#9E3B3B'}
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="flex flex-col justify-between border border-[#E8E6E1] bg-white p-6">
              <div>
                <h2 className="font-display text-sm font-semibold text-[#111111]">Simple Summary of What Happened</h2>
                <ul className="mt-4 space-y-3 text-xs leading-relaxed text-[#242424]">
                  {data.findings.map((f, i) => (
                    <li key={i} className="border-l-2 border-[#E8E6E1] pl-3">
                      {f}
                    </li>
                  ))}
                </ul>
              </div>

              <div className="mt-5 border border-[#E8E6E1] bg-[#F5F4F0] p-4 text-xs">
                <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[#77746F]">
                  Cleaning Sensitivity Check
                </div>
                <div className="mt-2 grid grid-cols-3 gap-3 font-mono text-[11px]">
                  <div>
                    <span className="block text-[10px] text-[#77746F]">Clean Merch</span>
                    <span className="font-semibold text-[#111111] tabular-nums">{formatGBP(data.cleaning_sensitivity.net_merchandise_delta_gbp)}</span>
                  </div>
                  <div>
                    <span className="block text-[10px] text-[#77746F]">Gross Only</span>
                    <span className="font-semibold text-[#242424] tabular-nums">{formatGBP(data.cleaning_sensitivity.gross_without_cancellations_delta_gbp)}</span>
                  </div>
                  <div>
                    <span className="block text-[10px] text-[#77746F]">With Op Codes</span>
                    <span className="font-semibold text-[#242424] tabular-nums">{formatGBP(data.cleaning_sensitivity.including_operational_codes_delta_gbp)}</span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <div className="border border-[#E8E6E1] bg-white">
              <div className="border-b border-[#E8E6E1] px-5 py-3.5">
                <h3 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#77746F]">
                  Largest Negative Product Contributors
                </h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#E8E6E1] bg-[#F5F4F0] text-[10px] uppercase tracking-wider text-[#77746F]">
                    <tr>
                      <th className="px-4 py-2.5">Product</th>
                      <th className="px-4 py-2.5">Product Name</th>
                      <th className="px-4 py-2.5 text-right">Sales Change</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E8E6E1]">
                    {data.top_declines.map((p) => (
                      <tr key={p.stock_code} className="hover:bg-[#F5F4F0]/60">
                        <td className="px-4 py-2 font-mono font-medium text-[#111111]">{p.stock_code}</td>
                        <td className="px-4 py-2 text-[#242424]">{p.description}</td>
                        <td className="px-4 py-2 text-right font-mono font-semibold text-[#9E3B3B] tabular-nums">
                          {formatGBP(p.delta_gbp)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="border border-[#E8E6E1] bg-white">
              <div className="border-b border-[#E8E6E1] px-5 py-3.5">
                <h3 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#77746F]">
                  Largest Positive Product Contributors
                </h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#E8E6E1] bg-[#F5F4F0] text-[10px] uppercase tracking-wider text-[#77746F]">
                    <tr>
                      <th className="px-4 py-2.5">Product</th>
                      <th className="px-4 py-2.5">Product Name</th>
                      <th className="px-4 py-2.5 text-right">Sales Change</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E8E6E1]">
                    {data.top_gains.map((p) => (
                      <tr key={p.stock_code} className="hover:bg-[#F5F4F0]/60">
                        <td className="px-4 py-2 font-mono font-medium text-[#111111]">{p.stock_code}</td>
                        <td className="px-4 py-2 text-[#242424]">{p.description}</td>
                        <td className="px-4 py-2 text-right font-mono font-semibold text-[#2E6F5E] tabular-nums">
                          +{formatGBP(p.delta_gbp)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          <div className="border border-[#E8E6E1] bg-white p-6">
            <h3 className="font-display text-sm font-semibold text-[#111111]">Recommended Next Investigations</h3>
            <ul className="mt-3 grid grid-cols-1 gap-3 text-xs text-[#242424] md:grid-cols-2">
              {data.next_actions.map((a, i) => (
                <li key={i} className="border border-[#E8E6E1] bg-[#F5F4F0] p-3.5 leading-relaxed">
                  {a}
                </li>
              ))}
            </ul>
          </div>
        </>
      )}
    </div>
  );
};
