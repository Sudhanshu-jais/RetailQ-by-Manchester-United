import React, { useEffect, useState } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { AlertTriangle } from 'lucide-react';
import { KpiCard } from '../components/KpiCard';
import { EmptyPanel, ErrorPanel, LoadingPanel } from '../components/States';
import { apiGet, formatCompactGBP, formatGBP, formatNum } from '../lib/api';
import type { FilterOptions } from '../types/api';

interface CustomersResponse {
  empty: boolean;
  attribution: {
    total_rows: number;
    identified_rows: number;
    unattributed_rows: number;
    unattributed_row_pct: number;
    total_net_gbp: number;
    identified_net_gbp: number;
    unattributed_net_gbp: number;
    unattributed_net_pct: number;
    note: string;
  };
  summary: {
    identified_customers: number;
    repeat_customers: number;
    repeat_rate_pct: number;
    median_frequency: number;
    median_monetary_gbp: number;
    top_10_pct_revenue_share: number;
    top_20_pct_revenue_share: number;
  };
  frequency_distribution: Array<{ bucket: string; customers: number }>;
  rfm_segments: Array<{
    segment: string;
    customers: number;
    customer_share_pct: number;
    net_value_gbp: number;
    revenue_share_pct: number;
    avg_frequency: number;
    avg_recency_days: number;
  }>;
  at_risk_customers: Array<{
    customer_id: number;
    country: string;
    frequency: number;
    recency_days: number;
    net_value_gbp: number;
  }>;
  cohorts: Array<{
    cohort: string;
    size: number;
    m0: number;
    m1: number | null;
    m2: number | null;
    m3: number | null;
    m4: number | null;
    m5: number | null;
  }>;
}

export const CustomersPage: React.FC<{ filters: FilterOptions | null }> = ({ filters }) => {
  const [country, setCountry] = useState('ALL');
  const [data, setData] = useState<CustomersResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      setData(
        await apiGet<CustomersResponse>('/api/customers', {
          country: country !== 'ALL' ? country : undefined,
        })
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load customer analytics');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [country]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
        <div className="text-xs font-semibold text-slate-800">Customer Intelligence Scope (Identified CustomerIDs Only)</div>
        <select
          value={country}
          onChange={(e) => setCountry(e.target.value)}
          className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs"
        >
          <option value="ALL">All Countries</option>
          {filters?.countries.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
      </div>

      {loading && <LoadingPanel label="Computing RFM segments and monthly cohort retention..." />}
      {error && <ErrorPanel message={error} onRetry={load} />}
      {!loading && !error && data?.empty && <EmptyPanel />}

      {!loading && !error && data && !data.empty && (
        <>
          {/* Missing CustomerID Attribution Banner */}
          <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <div>
              <strong>Attribution Coverage Notice:</strong>{' '}
              {formatNum(data.attribution.unattributed_rows)} of {formatNum(data.attribution.total_rows)} lines (
              <strong>{data.attribution.unattributed_row_pct}%</strong>, representing{' '}
              <strong>{formatGBP(data.attribution.unattributed_net_gbp)}</strong> / {data.attribution.unattributed_net_pct}% of net sales) lack a{' '}
              <code className="font-mono">CustomerID</code>. {data.attribution.note}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <KpiCard label="Identified Customers" value={formatNum(data.summary.identified_customers)} subtext={`${formatNum(data.summary.repeat_customers)} repeat buyers`} />
            <KpiCard label="Repeat Purchase Rate" value={`${data.summary.repeat_rate_pct}%`} subtext={`Median ${data.summary.median_frequency} orders/customer`} />
            <KpiCard label="Top 10% Value Share" value={`${data.summary.top_10_pct_revenue_share}%`} subtext={`Top 20% generate ${data.summary.top_20_pct_revenue_share}% of ID'd net sales`} />
            <KpiCard label="Median Customer Value" value={formatGBP(data.summary.median_monetary_gbp)} subtext="Across identified buyers" />
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
              <h2 className="text-sm font-semibold text-slate-900">RFM Segment Revenue Share</h2>
              <p className="mb-4 text-xs text-slate-500">Net merchandise value (£) by Recency-Frequency-Monetary segment</p>
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.rfm_segments} layout="vertical" margin={{ left: 16 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" horizontal={false} />
                    <XAxis type="number" tick={{ fontSize: 10 }} tickFormatter={(v: number) => formatCompactGBP(v)} />
                    <YAxis type="category" dataKey="segment" width={125} tick={{ fontSize: 11 }} />
                    <Tooltip formatter={(val: unknown) => formatGBP(Number(val))} />
                    <Bar dataKey="net_value_gbp" name="Net Value" fill="#4F46E5" radius={[0, 4, 4, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
              <h2 className="text-sm font-semibold text-slate-900">Purchase Frequency Distribution</h2>
              <p className="mb-4 text-xs text-slate-500">Count of identified customers by fulfilled invoice count</p>
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.frequency_distribution}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis dataKey="bucket" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Bar dataKey="customers" name="Customers" fill="#0F172A" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* Cohort Retention Table */}
          <div className="rounded-xl border border-slate-200 bg-white shadow-xs">
            <div className="border-b border-slate-200 px-5 py-4">
              <h2 className="text-sm font-semibold text-slate-900">Monthly Cohort Retention (% Active)</h2>
              <p className="text-xs text-slate-500">Recent 12 acquisition cohorts tracked across Months +1 to +5</p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-[11px] font-semibold text-slate-500">
                  <tr>
                    <th className="px-4 py-2.5">Cohort</th>
                    <th className="px-4 py-2.5 text-right">New IDs</th>
                    <th className="px-4 py-2.5 text-right">M0</th>
                    <th className="px-4 py-2.5 text-right">M+1</th>
                    <th className="px-4 py-2.5 text-right">M+2</th>
                    <th className="px-4 py-2.5 text-right">M+3</th>
                    <th className="px-4 py-2.5 text-right">M+4</th>
                    <th className="px-4 py-2.5 text-right">M+5</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono">
                  {data.cohorts.map((c) => (
                    <tr key={c.cohort}>
                      <td className="px-4 py-2 font-semibold text-slate-900">{c.cohort}</td>
                      <td className="px-4 py-2 text-right text-slate-700">{c.size}</td>
                      <td className="px-4 py-2 text-right text-slate-500">100%</td>
                      {[c.m1, c.m2, c.m3, c.m4, c.m5].map((m, idx) => (
                        <td key={idx} className="px-4 py-2 text-right">
                          {m === null ? (
                            <span className="text-slate-300">—</span>
                          ) : (
                            <span
                              className="inline-block rounded px-1.5 py-0.5 text-[11px]"
                              style={{
                                backgroundColor: `rgba(79, 70, 229, ${Math.min(0.45, m / 100)})`,
                                color: m > 30 ? '#1E1B4B' : '#334155',
                              }}
                            >
                              {m.toFixed(1)}%
                            </span>
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* At-Risk High Value Customers */}
          <div className="rounded-xl border border-slate-200 bg-white shadow-xs">
            <div className="border-b border-slate-200 px-5 py-4">
              <h2 className="text-sm font-semibold text-slate-900">At-Risk High-Value Customers</h2>
              <p className="text-xs text-slate-500">Historically frequent/high-spend accounts with high recency days since last order</p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-[11px] text-slate-500">
                  <tr>
                    <th className="px-4 py-2.5">CustomerID</th>
                    <th className="px-4 py-2.5">Country</th>
                    <th className="px-4 py-2.5 text-right">Orders</th>
                    <th className="px-4 py-2.5 text-right">Recency (Days)</th>
                    <th className="px-4 py-2.5 text-right">Net Spend</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.at_risk_customers.map((c) => (
                    <tr key={c.customer_id}>
                      <td className="px-4 py-2 font-mono font-semibold text-slate-900">{c.customer_id}</td>
                      <td className="px-4 py-2 text-slate-600">{c.country}</td>
                      <td className="px-4 py-2 text-right font-mono">{c.frequency}</td>
                      <td className="px-4 py-2 text-right font-mono text-amber-700">{c.recency_days}d</td>
                      <td className="px-4 py-2 text-right font-mono font-semibold">{formatGBP(c.net_value_gbp)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
