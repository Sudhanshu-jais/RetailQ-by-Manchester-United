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
import { RotateCcw } from 'lucide-react';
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
    <div className="space-y-8">
      {/* Scope Filter Bar */}
      <div className="border border-[#E8E6E1] bg-white p-5">
        <div className="flex flex-wrap items-end gap-4">
          <div>
            <label className="block text-[10px] font-medium uppercase tracking-[0.12em] text-[#77746F]">From</label>
            <input
              type="date"
              value={startDate}
              min={filters?.date_min}
              max={filters?.date_max}
              onChange={(e) => setStartDate(e.target.value)}
              className="mt-1 border border-[#E8E6E1] bg-[#F5F4F0] px-2.5 py-1.5 text-xs text-[#111111] focus:border-[#111111] focus:bg-white focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-[10px] font-medium uppercase tracking-[0.12em] text-[#77746F]">To</label>
            <input
              type="date"
              value={endDate}
              min={filters?.date_min}
              max={filters?.date_max}
              onChange={(e) => setEndDate(e.target.value)}
              className="mt-1 border border-[#E8E6E1] bg-[#F5F4F0] px-2.5 py-1.5 text-xs text-[#111111] focus:border-[#111111] focus:bg-white focus:outline-none"
            />
          </div>
          <div className="min-w-[160px] flex-1">
            <label className="block text-[10px] font-medium uppercase tracking-[0.12em] text-[#77746F]">Country</label>
            <select
              value={country}
              onChange={(e) => setCountry(e.target.value)}
              className="mt-1 w-full border border-[#E8E6E1] bg-[#F5F4F0] px-2.5 py-1.5 text-xs text-[#111111] focus:border-[#111111] focus:bg-white focus:outline-none"
            >
              <option value="ALL">All Countries (43)</option>
              {filters?.countries.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </div>
          <div className="min-w-[200px] flex-1">
            <label className="block text-[10px] font-medium uppercase tracking-[0.12em] text-[#77746F]">Product (Top 200)</label>
            <select
              value={stockCode}
              onChange={(e) => setStockCode(e.target.value)}
              className="mt-1 w-full border border-[#E8E6E1] bg-[#F5F4F0] px-2.5 py-1.5 text-xs text-[#111111] focus:border-[#111111] focus:bg-white focus:outline-none"
            >
              <option value="ALL">All Merchandise Products</option>
              {filters?.products.map((p) => (
                <option key={p.stock_code} value={p.stock_code}>
                  {p.stock_code} — {p.description.slice(0, 34)}
                </option>
              ))}
            </select>
          </div>
          <label className="flex cursor-pointer items-center gap-2 border border-[#E8E6E1] bg-[#F5F4F0] px-3 py-1.5 text-xs text-[#242424]">
            <input
              type="checkbox"
              checked={includeOp}
              onChange={(e) => setIncludeOp(e.target.checked)}
              className="accent-[#111111]"
            />
            Include operational codes
          </label>
          <button
            type="button"
            onClick={resetFilters}
            className="inline-flex items-center gap-1.5 border border-[#E8E6E1] bg-white px-3 py-1.5 text-xs font-medium text-[#242424] hover:border-[#111111]"
          >
            <RotateCcw className="h-3 w-3" />
            Reset
          </button>
        </div>
      </div>

      {loading && <LoadingPanel />}
      {error && <ErrorPanel message={error} onRetry={load} />}
      {!loading && !error && data?.empty && <EmptyPanel />}

      {!loading && !error && data && !data.empty && (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <KpiCard
              label="Net Merchandise Revenue"
              value={formatCompactGBP(data.kpis.net_transaction_value)}
              subtext={`Gross ${formatCompactGBP(data.kpis.gross_sales_value)} · Cancels ${formatCompactGBP(data.kpis.cancellation_value)}`}
              unit={data.metric_definitions.net_transaction_value?.unit}
              definition={data.metric_definitions.net_transaction_value?.definition}
            />
            <KpiCard
              label="Net Units Sold"
              value={formatNum(data.kpis.units_sold)}
              subtext={`${formatNum(data.kpis.units_gross)} gross units · ${formatNum(data.kpis.row_count)} lines`}
              unit={data.metric_definitions.units_sold?.unit}
              definition={data.metric_definitions.units_sold?.definition}
            />
            <KpiCard
              label="Fulfilled Invoices"
              value={formatNum(data.kpis.invoice_count)}
              subtext={`AOV ${formatGBP(data.kpis.average_order_value)} · ${formatNum(data.kpis.cancellation_invoices)} cancel invoices`}
              unit={data.metric_definitions.average_order_value?.unit}
              definition={data.metric_definitions.average_order_value?.definition}
            />
            <KpiCard
              label="Cancellation Rate"
              value={`${data.kpis.cancellation_rate.toFixed(2)}%`}
              subtext={`${formatNum(data.kpis.identified_customers)} IDs · ${data.kpis.unattributed_pct}% unattributed`}
              unit={data.metric_definitions.cancellation_rate?.unit}
              definition={data.metric_definitions.cancellation_rate?.definition}
              tone={data.kpis.cancellation_rate > 5 ? 'negative' : 'default'}
            />
          </div>

          {/* Audit Reconciliation Notice */}
          <div className="flex flex-wrap items-center justify-between gap-4 border border-[#E8E6E1] bg-white px-5 py-3.5">
            <div className="text-xs text-[#242424]">
              <span className="font-semibold text-[#111111]">
                Truth Engine Quality Score: {data.data_quality.overall_score}/100
              </span>{' '}
              — Cross-sheet Dec 2010 overlap deduplicated, bad-debt &amp; zero-price lines excluded, cancellations retained.
            </div>
            <button
              type="button"
              onClick={onNavigateTruth}
              className="border border-[#E8E6E1] bg-[#F5F4F0] px-3 py-1.5 text-xs font-medium text-[#111111] hover:border-[#111111]"
            >
              Inspect Audit Ledger
            </button>
          </div>

          {/* Charts */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            <div className="border border-[#E8E6E1] bg-white p-6 lg:col-span-2">
              <div className="mb-5">
                <h2 className="font-display text-sm font-semibold text-[#111111]">Monthly Net vs. Gross Revenue</h2>
                <p className="text-xs text-[#77746F]">GBP (£) per month across selected scope</p>
              </div>
              <div className="h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={data.trend}>
                    <defs>
                      <linearGradient id="obsidianGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#111111" stopOpacity={0.14} />
                        <stop offset="95%" stopColor="#111111" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="2 2" stroke="#E8E6E1" vertical={false} />
                    <XAxis dataKey="period" tick={{ fontSize: 11, fill: '#77746F' }} axisLine={{ stroke: '#E8E6E1' }} tickLine={false} />
                    <YAxis
                      tick={{ fontSize: 11, fill: '#77746F' }}
                      axisLine={false}
                      tickLine={false}
                      tickFormatter={(v: number) => formatCompactGBP(v)}
                    />
                    <Tooltip
                      formatter={(val: unknown) => formatGBP(Number(val))}
                      contentStyle={{ fontSize: 12, borderRadius: 0, borderColor: '#242424', backgroundColor: '#FFFFFF' }}
                    />
                    <Area
                      type="monotone"
                      dataKey="gross_value_gbp"
                      name="Gross Sales"
                      stroke="#A69F92"
                      strokeDasharray="4 4"
                      fill="none"
                      strokeWidth={1.5}
                    />
                    <Area
                      type="monotone"
                      dataKey="net_value_gbp"
                      name="Net Value"
                      stroke="#111111"
                      fill="url(#obsidianGrad)"
                      strokeWidth={2}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="border border-[#E8E6E1] bg-white p-6">
              <h2 className="font-display text-sm font-semibold text-[#111111]">Country Performance</h2>
              <p className="mb-5 text-xs text-[#77746F]">Top markets by net transaction value (£)</p>
              <div className="h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.countries.slice(0, 7)} layout="vertical" margin={{ left: 10 }}>
                    <CartesianGrid strokeDasharray="2 2" stroke="#E8E6E1" horizontal={false} />
                    <XAxis type="number" tick={{ fontSize: 10, fill: '#77746F' }} axisLine={false} tickLine={false} tickFormatter={(v: number) => formatCompactGBP(v)} />
                    <YAxis type="category" dataKey="country" width={92} tick={{ fontSize: 11, fill: '#242424' }} axisLine={false} tickLine={false} />
                    <Tooltip formatter={(val: unknown) => formatGBP(Number(val))} contentStyle={{ fontSize: 12, borderRadius: 0, borderColor: '#242424' }} />
                    <Bar dataKey="net_value_gbp" name="Net Value" fill="#242424" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* Top Products Table */}
          <div className="border border-[#E8E6E1] bg-white">
            <div className="flex items-center justify-between border-b border-[#E8E6E1] px-6 py-4">
              <div>
                <h2 className="font-display text-sm font-semibold text-[#111111]">Top Performing Products (Net Value)</h2>
                <p className="text-xs text-[#77746F]">Select Investigate to run Root Cause period decomposition</p>
              </div>
              <span className="font-mono text-xs text-[#77746F]">
                Active SKUs: <strong className="text-[#111111]">{formatNum(data.kpis.active_products)}</strong>
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#E8E6E1] bg-[#F5F4F0] text-[10px] font-medium uppercase tracking-[0.12em] text-[#77746F]">
                  <tr>
                    <th className="px-5 py-3">StockCode</th>
                    <th className="px-5 py-3">Description</th>
                    <th className="px-5 py-3 text-right">Net Value</th>
                    <th className="px-5 py-3 text-right">Cancellations</th>
                    <th className="px-5 py-3 text-right">Net Units</th>
                    <th className="px-5 py-3 text-right">Avg Price</th>
                    <th className="px-5 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E8E6E1]">
                  {data.top_products.map((p) => (
                    <tr key={p.stock_code} className="hover:bg-[#F5F4F0]/60">
                      <td className="px-5 py-2.5 font-mono font-medium text-[#111111]">{p.stock_code}</td>
                      <td className="px-5 py-2.5 text-[#242424]">{p.description}</td>
                      <td className="px-5 py-2.5 text-right font-mono font-semibold text-[#111111] tabular-nums">
                        {formatGBP(p.net_value_gbp)}
                      </td>
                      <td className="px-5 py-2.5 text-right font-mono text-[#9E3B3B] tabular-nums">
                        {p.cancel_value_gbp > 0 ? `-${formatGBP(p.cancel_value_gbp)}` : '£0.00'}
                      </td>
                      <td className="px-5 py-2.5 text-right font-mono text-[#242424] tabular-nums">
                        {formatNum(p.units_net)}
                      </td>
                      <td className="px-5 py-2.5 text-right font-mono text-[#77746F] tabular-nums">
                        {formatGBP(p.avg_unit_price)}
                      </td>
                      <td className="px-5 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => onInvestigateProduct(p.stock_code)}
                          className="border border-[#E8E6E1] bg-white px-2.5 py-1 text-[11px] font-medium text-[#111111] hover:border-[#111111]"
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
          <div className="border border-[#E8E6E1] bg-white p-5">
            <h3 className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[#77746F]">
              Scope Boundaries — What This Dataset Cannot Establish
            </h3>
            <ul className="mt-3 grid grid-cols-1 gap-2 text-xs text-[#77746F] md:grid-cols-2">
              {data.limitations.map((lim, i) => (
                <li key={i}>• {lim}</li>
              ))}
            </ul>
          </div>
        </>
      )}
    </div>
  );
};
