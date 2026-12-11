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
import { apiGet, formatCompactGBP, formatDateReadable, formatGBP, formatNum, type DatasetMode } from '../lib/api';
import type { FilterOptions, OverviewResponse } from '../types/api';

interface OverviewPageProps {
  dataset: DatasetMode;
  filters: FilterOptions | null;
  onNavigateTruth: () => void;
  onInvestigateProduct: (stockCode: string) => void;
}

interface ExtendedOverview extends OverviewResponse {
  revenue_formula?: string;
  categories?: Array<{
    category: string;
    net_value_gbp: number;
    h1_gbp: number;
    h2_gbp: number;
    growth_pct: number;
  }>;
  kpis: OverviewResponse['kpis'] & {
    discounts_total?: number;
    total_orders?: number;
    returning_customer_rate?: number;
  };
}

export const OverviewPage: React.FC<OverviewPageProps> = ({
  dataset,
  filters,
  onNavigateTruth,
  onInvestigateProduct,
}) => {
  const defaultStart = dataset === 'novamart' ? '2025-01-01' : '2009-12-01';
  const defaultEnd = dataset === 'novamart' ? '2025-12-31' : '2011-12-09';
  const [startDate, setStartDate] = useState(defaultStart);
  const [endDate, setEndDate] = useState(defaultEnd);
  const [country, setCountry] = useState('ALL');
  const [stockCode, setStockCode] = useState('ALL');
  const [includeOp, setIncludeOp] = useState(false);
  const [granularity, setGranularity] = useState<'daily' | 'weekly' | 'monthly'>('monthly');

  const [data, setData] = useState<ExtendedOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiGet<ExtendedOverview>('/api/overview', {
        start_date: startDate,
        end_date: endDate,
        country: country !== 'ALL' ? country : undefined,
        stock_code: stockCode !== 'ALL' ? stockCode : undefined,
        include_operational: includeOp,
        granularity,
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
  }, [startDate, endDate, country, stockCode, includeOp, granularity]);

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
            <label className="block text-[10px] font-medium uppercase tracking-[0.12em] text-[#77746F]">
              {dataset === 'novamart' ? 'City' : 'Country'}
            </label>
            <select
              value={country}
              onChange={(e) => setCountry(e.target.value)}
              className="mt-1 w-full border border-[#E8E6E1] bg-[#F5F4F0] px-2.5 py-1.5 text-xs text-[#111111] focus:border-[#111111] focus:bg-white focus:outline-none"
            >
              <option value="ALL">{dataset === 'novamart' ? 'All Cities (10)' : 'All Countries (43)'}</option>
              {filters?.countries.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </div>
          <div className="min-w-[200px] flex-1">
            <label className="block text-[10px] font-medium uppercase tracking-[0.12em] text-[#77746F]">Product</label>
            <select
              value={stockCode}
              onChange={(e) => setStockCode(e.target.value)}
              className="mt-1 w-full border border-[#E8E6E1] bg-[#F5F4F0] px-2.5 py-1.5 text-xs text-[#111111] focus:border-[#111111] focus:bg-white focus:outline-none"
            >
              <option value="ALL">All Products</option>
              {filters?.products.map((p) => (
                <option key={p.stock_code} value={p.stock_code}>
                  {p.stock_code} — {p.description.slice(0, 34)}
                </option>
              ))}
            </select>
          </div>
          {dataset === 'novamart' ? (
            <div>
              <label className="block text-[10px] font-medium uppercase tracking-[0.12em] text-[#77746F]">Trend View</label>
              <select
                value={granularity}
                onChange={(e) => setGranularity(e.target.value as typeof granularity)}
                className="mt-1 border border-[#E8E6E1] bg-[#F5F4F0] px-2.5 py-1.5 text-xs text-[#111111]"
              >
                <option value="daily">Daily Sales</option>
                <option value="weekly">Weekly Sales</option>
                <option value="monthly">Monthly Sales</option>
              </select>
            </div>
          ) : (
            <label className="flex cursor-pointer items-center gap-2 border border-[#E8E6E1] bg-[#F5F4F0] px-3 py-1.5 text-xs text-[#242424]">
              <input
                type="checkbox"
                checked={includeOp}
                onChange={(e) => setIncludeOp(e.target.checked)}
                className="accent-[#111111]"
              />
              Include operational codes
            </label>
          )}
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
              label="Total Sales (Amount Paid)"
              value={formatCompactGBP(data.kpis.net_transaction_value)}
              subtext={
                data.kpis.discounts_total !== undefined
                  ? `Money received from completed orders after ${formatCompactGBP(data.kpis.discounts_total)} saved in discounts`
                  : `Money received after returns (Total before returns: ${formatCompactGBP(data.kpis.gross_sales_value)})`
              }
              unit="INR (₹)"
              definition="Total Sales: Money received from completed orders after discounts (or returns). Sales is not profit."
            />
            <KpiCard
              label={dataset === 'novamart' ? 'Returning Customers' : 'Items Bought'}
              value={
                dataset === 'novamart' && data.kpis.returning_customer_rate !== undefined
                  ? `${data.kpis.returning_customer_rate.toFixed(1)}%`
                  : formatNum(data.kpis.units_sold)
              }
              subtext={
                dataset === 'novamart'
                  ? `Customers who placed more than one order (${formatNum(data.kpis.units_sold)} items bought)`
                  : `Total items bought across ${formatNum(data.kpis.row_count)} order lines`
              }
              unit={dataset === 'novamart' ? '% of Buyers' : 'Items'}
              definition={
                dataset === 'novamart'
                  ? 'Returning Customers: Customers who placed more than one completed order.'
                  : 'Items Bought: Total quantity sold minus cancelled/returned items.'
              }
            />
            <KpiCard
              label="Orders & Average Order Value"
              value={formatNum(data.kpis.invoice_count)}
              subtext={`Average Order Value: ${formatGBP(data.kpis.average_order_value)} per order`}
              unit="Orders"
              definition="Orders: Number of completed orders placed. Average Order Value: Average amount customers spend per order."
            />
            <KpiCard
              label="Cancelled Orders"
              value={`${data.kpis.cancellation_rate.toFixed(2)}%`}
              subtext={
                dataset === 'novamart'
                  ? `${formatNum(data.kpis.cancellation_invoices)} cancelled out of ${formatNum(data.kpis.total_orders || 0)} orders placed (₹0 counted in sales)`
                  : `${formatNum(data.kpis.identified_customers)} known customers · ${data.kpis.unattributed_pct}% guest orders`
              }
              unit="% Cancelled"
              definition="Share of orders cancelled. Cancelled orders are never counted as completed sales."
              tone={data.kpis.cancellation_rate > 5 ? 'negative' : 'default'}
            />
          </div>

          {data.revenue_formula && (
            <div className="border-l-2 border-[#111111] border-y border-r border-[#E8E6E1] bg-white px-5 py-3 text-xs text-[#242424]">
              <strong className="text-[#111111]">How Sales Are Calculated: </strong>
              {data.revenue_formula}. Revenue is not profit.
            </div>
          )}

          {/* Audit Reconciliation Notice */}
          <div className="flex flex-wrap items-center justify-between gap-4 border border-[#E8E6E1] bg-white px-5 py-3.5">
            <div className="text-xs text-[#242424]">
              <span className="font-semibold text-[#111111]">
                Data Health Score: {data.data_quality.overall_score}/100
              </span>{' '}
              — Duplicate Dec 2010 rows removed, £0/bad-debt entries cleaned, and cancellations kept for honest totals.
            </div>
            <button
              type="button"
              onClick={onNavigateTruth}
              className="border border-[#E8E6E1] bg-[#F5F4F0] px-3 py-1.5 text-xs font-medium text-[#111111] hover:border-[#111111]"
            >
              See Cleaning Proof
            </button>
          </div>

          {/* Charts */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            <div className="border border-[#E8E6E1] bg-white p-6 lg:col-span-2">
              <div className="mb-5">
                <h2 className="font-display text-sm font-semibold text-[#111111]">Sales Over Time (Amount Paid vs. Total Before Discount)</h2>
                <p className="text-xs text-[#77746F]">Shows money received per period in Indian Rupees (₹)</p>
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
                    <XAxis
                      dataKey="period"
                      tickFormatter={(v: string) => formatDateReadable(v)}
                      tick={{ fontSize: 11, fill: '#77746F' }}
                      axisLine={{ stroke: '#E8E6E1' }}
                      tickLine={false}
                      minTickGap={24}
                    />
                    <YAxis
                      tick={{ fontSize: 11, fill: '#77746F' }}
                      axisLine={false}
                      tickLine={false}
                      tickFormatter={(v: number) => formatCompactGBP(v)}
                    />
                    <Tooltip
                      labelFormatter={(lbl: unknown) => formatDateReadable(String(lbl))}
                      formatter={(val: unknown) => formatGBP(Number(val))}
                      contentStyle={{ fontSize: 12, borderRadius: 0, borderColor: '#242424', backgroundColor: '#FFFFFF' }}
                    />
                    <Area
                      type="monotone"
                      dataKey="gross_value_gbp"
                      name="Total Before Discount"
                      stroke="#A69F92"
                      strokeDasharray="4 4"
                      fill="none"
                      strokeWidth={1.5}
                    />
                    <Area
                      type="monotone"
                      dataKey="net_value_gbp"
                      name="Amount Paid (Net Sales)"
                      stroke="#111111"
                      fill="url(#obsidianGrad)"
                      strokeWidth={2}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
              <p className="mt-3 text-[11px] text-[#77746F]">
                The solid black line shows actual money paid from completed orders; the dashed line shows totals before discounts or returns.
              </p>
            </div>

            <div className="border border-[#E8E6E1] bg-white p-6">
              <h2 className="font-display text-sm font-semibold text-[#111111]">
                {dataset === 'novamart' ? 'Sales by City' : 'Sales by Country'}
              </h2>
              <p className="mb-5 text-xs text-[#77746F]">Top locations by Amount Paid (₹)</p>
              <div className="h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.countries.slice(0, 7)} layout="vertical" margin={{ left: 10 }}>
                    <CartesianGrid strokeDasharray="2 2" stroke="#E8E6E1" horizontal={false} />
                    <XAxis type="number" tick={{ fontSize: 10, fill: '#77746F' }} axisLine={false} tickLine={false} tickFormatter={(v: number) => formatCompactGBP(v)} />
                    <YAxis type="category" dataKey="country" width={92} tick={{ fontSize: 11, fill: '#242424' }} axisLine={false} tickLine={false} />
                    <Tooltip formatter={(val: unknown) => formatGBP(Number(val))} contentStyle={{ fontSize: 12, borderRadius: 0, borderColor: '#242424' }} />
                    <Bar dataKey="net_value_gbp" name="Amount Paid" fill="#242424" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <p className="mt-3 text-[11px] text-[#77746F]">
                Longer bars show which cities or countries bring in the most completed sales.
              </p>
            </div>
          </div>

          {/* Category Performance Table (NovaMart) */}
          {data.categories && data.categories.length > 0 && (
            <div className="border border-[#E8E6E1] bg-white">
              <div className="border-b border-[#E8E6E1] px-6 py-4">
                <h2 className="font-display text-sm font-semibold text-[#111111]">Category Revenue &amp; H1 vs. H2 Growth</h2>
                <p className="text-xs text-[#77746F]">Shows which product categories grew or slowed down in the second half of 2025</p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#E8E6E1] bg-[#F5F4F0] text-[10px] font-medium uppercase tracking-[0.12em] text-[#77746F]">
                    <tr>
                      <th className="px-5 py-3">Category</th>
                      <th className="px-5 py-3 text-right">Amount Paid (Total)</th>
                      <th className="px-5 py-3 text-right">First Half (Jan–Jun)</th>
                      <th className="px-5 py-3 text-right">Second Half (Jul–Dec)</th>
                      <th className="px-5 py-3 text-right">Second-Half Change</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E8E6E1] tabular-nums">
                    {data.categories.map((cat) => (
                      <tr key={cat.category} className="hover:bg-[#F5F4F0]/60">
                        <td className="px-5 py-2.5 font-medium text-[#111111]">{cat.category}</td>
                        <td className="px-5 py-2.5 text-right font-mono font-semibold">{formatGBP(cat.net_value_gbp)}</td>
                        <td className="px-5 py-2.5 text-right font-mono text-[#77746F]">{formatGBP(cat.h1_gbp)}</td>
                        <td className="px-5 py-2.5 text-right font-mono text-[#242424]">{formatGBP(cat.h2_gbp)}</td>
                        <td className={`px-5 py-2.5 text-right font-mono font-semibold ${cat.growth_pct >= 0 ? 'text-[#2E6F5E]' : 'text-[#9E3B3B]'}`}>
                          {cat.growth_pct >= 0 ? `+${cat.growth_pct}%` : `${cat.growth_pct}%`}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Top Products Table */}
          <div className="border border-[#E8E6E1] bg-white">
            <div className="flex items-center justify-between border-b border-[#E8E6E1] px-6 py-4">
              <div>
                <h2 className="font-display text-sm font-semibold text-[#111111]">Best-Selling Products (Real Sales)</h2>
                <p className="text-xs text-[#77746F]">Click Investigate on any item to see why its sales changed</p>
              </div>
              <span className="font-mono text-xs text-[#77746F]">
                Active SKUs: <strong className="text-[#111111]">{formatNum(data.kpis.active_products)}</strong>
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#E8E6E1] bg-[#F5F4F0] text-[10px] font-medium uppercase tracking-[0.12em] text-[#77746F]">
                  <tr>
                    <th className="px-5 py-3">Product</th>
                    <th className="px-5 py-3">Product Name</th>
                    <th className="px-5 py-3 text-right">Amount Paid</th>
                    <th className="px-5 py-3 text-right">{dataset === 'novamart' ? 'Money Saved' : 'Cancelled'}</th>
                    <th className="px-5 py-3 text-right">Items Bought</th>
                    <th className="px-5 py-3 text-right">Price per Item</th>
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
