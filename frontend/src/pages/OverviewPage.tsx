import React, { useEffect, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Filter, RotateCcw, ShieldCheck } from 'lucide-react';
import { KpiCard } from '../components/KpiCard';
import { EmptyPanel, ErrorPanel, LoadingPanel } from '../components/States';
import { apiGet, formatCompactGBP, formatGBP, formatNum } from '../lib/api';
import type { FilterOptions, OverviewResponse } from '../types/api';

interface OverviewPageProps {
  filters: FilterOptions | null;
  onNavigateTruth: () => void;
  onInvestigateProduct: (stockCode: string) => void;
}

export const OverviewPage: React.FC<OverviewPageProps> = ({
  filters,
  onNavigateTruth,
  onInvestigateProduct,
}) => {
  const [startDate, setStartDate] = useState('2009-12-01');
  const [endDate, setEndDate] = useState('2011-12-09');
  const [country, setCountry] = useState('ALL');
  const [stockCode, setStockCode] = useState('ALL');
  const [includeOp, setIncludeOp] = useState(false);

  const [data, setData] = useState<OverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiGet<OverviewResponse>('/api/overview', {
        start_date: startDate,
        end_date: endDate,
        country: country !== 'ALL' ? country : undefined,
        stock_code: stockCode !== 'ALL' ? stockCode : undefined,
        include_operational: includeOp,
      });
      setData(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load overview');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [startDate, endDate, country, stockCode, includeOp]);

  const resetFilters = () => {
    setStartDate(filters?.date_min || '2009-12-01');
    setEndDate(filters?.date_max || '2011-12-09');
    setCountry('ALL');
    setStockCode('ALL');
    setIncludeOp(false);
  };

  return (
    <div className="space-y-6">
      {/* Filter Bar */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-600 mr-1 pb-2">
            <Filter className="h-3.5 w-3.5 text-indigo-600" />
            Scope
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-500">From</label>
            <input
              type="date"
              value={startDate}
              min={filters?.date_min}
              max={filters?.date_max}
              onChange={(e) => setStartDate(e.target.value)}
              className="mt-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-800 focus:border-indigo-500 focus:bg-white focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-500">To</label>
            <input
              type="date"
              value={endDate}
              min={filters?.date_min}
              max={filters?.date_max}
              onChange={(e) => setEndDate(e.target.value)}
              className="mt-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-800 focus:border-indigo-500 focus:bg-white focus:outline-none"
            />
          </div>
          <div className="min-w-[160px] flex-1">
            <label className="block text-[11px] font-medium text-slate-500">Country</label>
            <select
              value={country}
              onChange={(e) => setCountry(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-800 focus:border-indigo-500 focus:bg-white focus:outline-none"
            >
              <option value="ALL">All Countries (43)</option>
              {filters?.countries.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <div className="min-w-[200px] flex-1">
            <label className="block text-[11px] font-medium text-slate-500">Product (Top 200)</label>
            <select
              value={stockCode}
              onChange={(e) => setStockCode(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-800 focus:border-indigo-500 focus:bg-white focus:outline-none"
            >
              <option value="ALL">All Merchandise Products</option>
              {filters?.products.map((p) => (
                <option key={p.stock_code} value={p.stock_code}>
                  {p.stock_code} — {p.description.slice(0, 34)}
                </option>
              ))}
            </select>
          </div>
          <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-700">
            <input
              type="checkbox"
              checked={includeOp}
              onChange={(e) => setIncludeOp(e.target.checked)}
              className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            Include operational codes (POST/M/D)
          </label>
          <button
            type="button"
            onClick={resetFilters}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset
          </button>
        </div>
      </div>

      {loading && <LoadingPanel />}
      {error && <ErrorPanel message={error} onRetry={load} />}
      {!loading && !error && data?.empty && <EmptyPanel />}

      {!loading && !error && data && !data.empty && (
        <>
          {/* KPI Grid */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <KpiCard
              label="Net Transaction Value"
              value={formatCompactGBP(data.kpis.net_transaction_value)}
              subtext={`Gross ${formatCompactGBP(data.kpis.gross_sales_value)} · Cancels ${formatCompactGBP(data.kpis.cancellation_value)}`}
              unit={data.metric_definitions.net_transaction_value?.unit}
              definition={data.metric_definitions.net_transaction_value?.definition}
            />
            <KpiCard
              label="Net Units Sold"
              value={formatNum(data.kpis.units_sold)}
              subtext={`${formatNum(data.kpis.units_gross)} gross units across ${formatNum(data.kpis.row_count)} lines`}
              unit={data.metric_definitions.units_sold?.unit}
              definition={data.metric_definitions.units_sold?.definition}
            />
            <KpiCard
              label="Fulfilled Invoices & AOV"
              value={formatNum(data.kpis.invoice_count)}
              subtext={`AOV ${formatGBP(data.kpis.average_order_value)} · ${formatNum(data.kpis.cancellation_invoices)} cancel invoices`}
              unit={data.metric_definitions.average_order_value?.unit}
              definition={data.metric_definitions.average_order_value?.definition}
            />
            <KpiCard
              label="Cancellation Rate"
              value={`${data.kpis.cancellation_rate.toFixed(2)}%`}
              subtext={`${formatNum(data.kpis.identified_customers)} IDs · ${data.kpis.unattributed_pct}% unattributed rows`}
              unit={data.metric_definitions.cancellation_rate?.unit}
              definition={data.metric_definitions.cancellation_rate?.definition}
              tone={data.kpis.cancellation_rate > 5 ? 'warning' : 'default'}
            />
          </div>

          {/* Truth Engine Banner */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-indigo-200 bg-indigo-50/70 px-4 py-3">
            <div className="flex items-center gap-3">
              <ShieldCheck className="h-5 w-5 text-indigo-600" />
              <div className="text-xs text-slate-700">
                <span className="font-semibold text-slate-900">
                  Truth Engine Quality Score: {data.data_quality.overall_score}/100
                </span>{' '}
                — Cross-sheet Dec 2010 overlap deduplicated, bad-debt &amp; zero-price lines excluded, cancellations preserved for net accuracy.
              </div>
            </div>
            <button
              type="button"
              onClick={onNavigateTruth}
              className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-700"
            >
              Inspect Audit Trail
            </button>
          </div>

          {/* Charts Row */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-2">
              <div className="mb-4 flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">Monthly Net vs Gross Sales Trend</h2>
                  <p className="text-xs text-slate-500">GBP (£) per month across selected scope</p>
                </div>
              </div>
              <div className="h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={data.trend}>
                    <defs>
                      <linearGradient id="netGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#4F46E5" stopOpacity={0.22} />
                        <stop offset="95%" stopColor="#4F46E5" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis dataKey="period" tick={{ fontSize: 11, fill: '#64748B' }} />
                    <YAxis
                      tick={{ fontSize: 11, fill: '#64748B' }}
                      tickFormatter={(v: number) => formatCompactGBP(v)}
                    />
                    <Tooltip
                      formatter={(val: unknown) => formatGBP(Number(val))}
                      contentStyle={{ fontSize: 12, borderRadius: 8, borderColor: '#E2E8F0' }}
                    />
                    <Area
                      type="monotone"
                      dataKey="gross_value_gbp"
                      name="Gross Sales"
                      stroke="#94A3B8"
                      strokeDasharray="4 4"
                      fill="none"
                      strokeWidth={1.5}
                    />
                    <Area
                      type="monotone"
                      dataKey="net_value_gbp"
                      name="Net Value"
                      stroke="#4F46E5"
                      fill="url(#netGrad)"
                      strokeWidth={2}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
              <h2 className="text-sm font-semibold text-slate-900">Top Countries by Net Value</h2>
              <p className="mb-4 text-xs text-slate-500">Share of net transaction value (£)</p>
              <div className="h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.countries.slice(0, 7)} layout="vertical" margin={{ left: 10 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" horizontal={false} />
                    <XAxis type="number" tick={{ fontSize: 10, fill: '#64748B' }} tickFormatter={(v: number) => formatCompactGBP(v)} />
                    <YAxis type="category" dataKey="country" width={92} tick={{ fontSize: 11, fill: '#334155' }} />
                    <Tooltip formatter={(val: unknown) => formatGBP(Number(val))} />
                    <Bar dataKey="net_value_gbp" name="Net Value" fill="#4F46E5" radius={[0, 4, 4, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* Top Products Table */}
          <div className="rounded-xl border border-slate-200 bg-white shadow-xs">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Top Performing Products (Net Value)</h2>
                <p className="text-xs text-slate-500">Click Investigate to run Root Cause period decomposition on any SKU</p>
              </div>
              <span className="text-xs text-slate-500">
                Active Products: <strong className="text-slate-800">{formatNum(data.kpis.active_products)}</strong>
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-4 py-3">StockCode</th>
                    <th className="px-4 py-3">Description</th>
                    <th className="px-4 py-3 text-right">Net Value</th>
                    <th className="px-4 py-3 text-right">Cancellations</th>
                    <th className="px-4 py-3 text-right">Net Units</th>
                    <th className="px-4 py-3 text-right">Avg Price</th>
                    <th className="px-4 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.top_products.map((p) => (
                    <tr key={p.stock_code} className="hover:bg-slate-50/80">
                      <td className="px-4 py-2.5 font-mono font-medium text-slate-900">{p.stock_code}</td>
                      <td className="px-4 py-2.5 text-slate-700">{p.description}</td>
                      <td className="px-4 py-2.5 text-right font-mono font-semibold text-slate-900 tabular-nums">
                        {formatGBP(p.net_value_gbp)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono text-rose-600 tabular-nums">
                        {p.cancel_value_gbp > 0 ? `-${formatGBP(p.cancel_value_gbp)}` : '£0.00'}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono text-slate-700 tabular-nums">
                        {formatNum(p.units_net)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono text-slate-700 tabular-nums">
                        {formatGBP(p.avg_unit_price)}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => onInvestigateProduct(p.stock_code)}
                          className="rounded-md border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-[11px] font-medium text-indigo-700 hover:bg-indigo-100"
                        >
                          Investigate
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Scope Limitations */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-600">
              What This Transaction Dataset Cannot Establish
            </h3>
            <ul className="mt-2 grid grid-cols-1 gap-1.5 text-xs text-slate-600 md:grid-cols-2">
              {data.limitations.map((lim, i) => (
                <li key={i} className="flex items-start gap-2">
                  <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-slate-400" />
                  <span>{lim}</span>
                </li>
              ))}
            </ul>
          </div>
        </>
      )}
    </div>
  );
};
