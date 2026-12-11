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
import { ArrowDownRight, ArrowUpRight, Search } from 'lucide-react';
import { KpiCard } from '../components/KpiCard';
import { ErrorPanel, LoadingPanel } from '../components/States';
import { apiGet, formatCompactGBP, formatGBP } from '../lib/api';
import type { FilterOptions, RootCauseResponse } from '../types/api';

interface RootCausePageProps {
  filters: FilterOptions | null;
  initialStockCode?: string;
}

export const RootCausePage: React.FC<RootCausePageProps> = ({ filters, initialStockCode }) => {
  const [pAStart, setPAStart] = useState('2010-09-01');
  const [pAEnd, setPAEnd] = useState('2010-11-30');
  const [pBStart, setPBStart] = useState('2011-09-01');
  const [pBEnd, setPBEnd] = useState('2011-11-30');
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
    <div className="space-y-6">
      {/* Controls */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
            <Search className="h-4 w-4 text-indigo-600" />
            Comparable-Period Root Cause Configuration
          </div>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => applyPreset('q4_yoy')}
              className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
            >
              Sep–Nov YoY (2010 vs 2011)
            </button>
            <button
              type="button"
              onClick={() => applyPreset('spring_yoy')}
              className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
            >
              Mar–May YoY (2010 vs 2011)
            </button>
            <button
              type="button"
              onClick={() => applyPreset('h1_h2_2011')}
              className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
            >
              H1 vs H2 2011
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <div>
            <label className="block text-[11px] font-medium text-slate-500">Period A Start</label>
            <input type="date" value={pAStart} onChange={(e) => setPAStart(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs" />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-500">Period A End</label>
            <input type="date" value={pAEnd} onChange={(e) => setPAEnd(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs" />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-500">Period B Start</label>
            <input type="date" value={pBStart} onChange={(e) => setPBStart(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs" />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-500">Period B End</label>
            <input type="date" value={pBEnd} onChange={(e) => setPBEnd(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs" />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-500">Country</label>
            <select value={country} onChange={(e) => setCountry(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs">
              <option value="ALL">All Countries</option>
              {filters?.countries.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-500">Product (SKU)</label>
            <select value={stockCode} onChange={(e) => setStockCode(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs">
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
          {/* Headline KPIs */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <KpiCard
              label="Period A Net Value"
              value={formatCompactGBP(data.period_a_summary.net_value_gbp)}
              subtext={`${data.period_a_summary.invoices.toLocaleString()} invoices · Avg £${data.period_a_summary.avg_unit_price_gbp.toFixed(2)}/unit`}
            />
            <KpiCard
              label="Period B Net Value"
              value={formatCompactGBP(data.period_b_summary.net_value_gbp)}
              subtext={`${data.period_b_summary.invoices.toLocaleString()} invoices · Avg £${data.period_b_summary.avg_unit_price_gbp.toFixed(2)}/unit`}
            />
            <KpiCard
              label="Net Change (B − A)"
              value={`${data.headline.net_delta_gbp >= 0 ? '+' : ''}${formatCompactGBP(data.headline.net_delta_gbp)}`}
              subtext={`${data.headline.net_delta_pct >= 0 ? '+' : ''}${data.headline.net_delta_pct}% vs Period A`}
              tone={data.headline.net_delta_gbp >= 0 ? 'positive' : 'negative'}
            />
            <KpiCard
              label="Cancellation Rate Shift"
              value={`${data.period_a_summary.cancellation_rate_pct}% → ${data.period_b_summary.cancellation_rate_pct}%`}
              subtext={`Net cancellation effect: ${formatGBP(data.decomposition.cancellation_effect_gbp)}`}
            />
          </div>

          {/* Decomposition + Narrative Findings */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
              <h2 className="text-sm font-semibold text-slate-900">Revenue Change Attribution (GBP)</h2>
              <p className="mb-4 text-xs text-slate-500">
                Exact midpoint decomposition: Volume Effect + Price Effect + Cancellation Shift = Net Change
              </p>
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={decompChartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis dataKey="driver" tick={{ fontSize: 11, fill: '#475569' }} />
                    <YAxis tick={{ fontSize: 11, fill: '#64748B' }} tickFormatter={(v: number) => formatCompactGBP(v)} />
                    <ReferenceLine y={0} stroke="#94A3B8" />
                    <Tooltip formatter={(val: unknown) => formatGBP(Number(val))} />
                    <Bar dataKey="value" name="Impact (£)" radius={[4, 4, 0, 0]}>
                      {decompChartData.map((entry, idx) => (
                        <Cell
                          key={idx}
                          fill={entry.driver === 'Net Change' ? '#4F46E5' : entry.value >= 0 ? '#10B981' : '#EF4444'}
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Evidence-Backed Diagnosis</h2>
                <ul className="mt-3 space-y-2.5 text-xs leading-relaxed text-slate-700">
                  {data.findings.map((f, i) => (
                    <li key={i} className="flex items-start gap-2">
                      <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-indigo-600" />
                      <span>{f}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
                <div className="font-semibold text-slate-800">Cleaning Sensitivity Check</div>
                <div className="mt-1 grid grid-cols-3 gap-2 font-mono text-[11px]">
                  <div>
                    <span className="block text-[10px] text-slate-500">Clean Merch</span>
                    <span className="font-semibold text-slate-900">{formatGBP(data.cleaning_sensitivity.net_merchandise_delta_gbp)}</span>
                  </div>
                  <div>
                    <span className="block text-[10px] text-slate-500">Gross (No Cancels)</span>
                    <span className="font-semibold text-slate-700">{formatGBP(data.cleaning_sensitivity.gross_without_cancellations_delta_gbp)}</span>
                  </div>
                  <div>
                    <span className="block text-[10px] text-slate-500">With Op Codes</span>
                    <span className="font-semibold text-slate-700">{formatGBP(data.cleaning_sensitivity.including_operational_codes_delta_gbp)}</span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Product & Country Contributors */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <div className="rounded-xl border border-slate-200 bg-white shadow-xs">
              <div className="flex items-center gap-2 border-b border-slate-200 px-5 py-3.5">
                <ArrowDownRight className="h-4 w-4 text-rose-600" />
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-700">
                  Largest Negative Product Contributors
                </h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-[11px] text-slate-500">
                    <tr>
                      <th className="px-4 py-2.5">SKU</th>
                      <th className="px-4 py-2.5">Description</th>
                      <th className="px-4 py-2.5 text-right">Delta</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.top_declines.map((p) => (
                      <tr key={p.stock_code} className="hover:bg-slate-50">
                        <td className="px-4 py-2 font-mono font-medium text-slate-900">{p.stock_code}</td>
                        <td className="px-4 py-2 text-slate-600">{p.description}</td>
                        <td className="px-4 py-2 text-right font-mono font-semibold text-rose-600">
                          {formatGBP(p.delta_gbp)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white shadow-xs">
              <div className="flex items-center gap-2 border-b border-slate-200 px-5 py-3.5">
                <ArrowUpRight className="h-4 w-4 text-emerald-600" />
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-700">
                  Largest Positive Product Contributors
                </h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-[11px] text-slate-500">
                    <tr>
                      <th className="px-4 py-2.5">SKU</th>
                      <th className="px-4 py-2.5">Description</th>
                      <th className="px-4 py-2.5 text-right">Delta</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.top_gains.map((p) => (
                      <tr key={p.stock_code} className="hover:bg-slate-50">
                        <td className="px-4 py-2 font-mono font-medium text-slate-900">{p.stock_code}</td>
                        <td className="px-4 py-2 text-slate-600">{p.description}</td>
                        <td className="px-4 py-2 text-right font-mono font-semibold text-emerald-600">
                          +{formatGBP(p.delta_gbp)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* Recommended Next Actions */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
            <h3 className="text-sm font-semibold text-slate-900">Recommended Next Investigations for the Retailer</h3>
            <ul className="mt-2.5 grid grid-cols-1 gap-2 text-xs text-slate-700 md:grid-cols-2">
              {data.next_actions.map((a, i) => (
                <li key={i} className="rounded-lg border border-slate-100 bg-slate-50 p-3">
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
