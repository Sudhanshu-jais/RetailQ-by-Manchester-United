import React, { useEffect, useState } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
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
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4 border border-[#E8E6E1] bg-white p-5">
        <div>
          <div className="text-[10px] font-medium uppercase tracking-[0.14em] text-[#77746F]">
            Customer Identity Scope
          </div>
          <div className="mt-0.5 text-xs text-[#242424]">
            RFM segmentation and cohort retention across identified CustomerIDs only
          </div>
        </div>
        <select
          value={country}
          onChange={(e) => setCountry(e.target.value)}
          className="border border-[#E8E6E1] bg-[#F5F4F0] px-3 py-1.5 text-xs text-[#111111]"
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
          <div className="border-l-2 border-[#111111] border-y border-r border-[#E8E6E1] bg-white px-5 py-3.5 text-xs text-[#242424]">
            <span className="font-semibold text-[#111111]">Identity Coverage Notice: </span>
            {formatNum(data.attribution.unattributed_rows)} of {formatNum(data.attribution.total_rows)} lines (
            <strong className="font-mono">{data.attribution.unattributed_row_pct}%</strong>, representing{' '}
            <strong className="font-mono">{formatGBP(data.attribution.unattributed_net_gbp)}</strong> / {data.attribution.unattributed_net_pct}% of net sales) lack a{' '}
            <code className="font-mono">CustomerID</code>. {data.attribution.note}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <KpiCard label="Identified Customers" value={formatNum(data.summary.identified_customers)} subtext={`${formatNum(data.summary.repeat_customers)} repeat buyers`} />
            <KpiCard label="Repeat Purchase Rate" value={`${data.summary.repeat_rate_pct}%`} subtext={`Median ${data.summary.median_frequency} orders/customer`} />
            <KpiCard label="Top 10% Value Share" value={`${data.summary.top_10_pct_revenue_share}%`} subtext={`Top 20% generate ${data.summary.top_20_pct_revenue_share}%`} />
            <KpiCard label="Median Customer Value" value={formatGBP(data.summary.median_monetary_gbp)} subtext="Across identified buyers" />
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <div className="border border-[#E8E6E1] bg-white p-6">
              <h2 className="font-display text-sm font-semibold text-[#111111]">RFM Segment Revenue Contribution</h2>
              <p className="mb-5 text-xs text-[#77746F]">Net merchandise value (£) by Recency-Frequency-Monetary segment</p>
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.rfm_segments} layout="vertical" margin={{ left: 16 }}>
                    <CartesianGrid strokeDasharray="2 2" stroke="#E8E6E1" horizontal={false} />
                    <XAxis type="number" tick={{ fontSize: 10, fill: '#77746F' }} axisLine={false} tickLine={false} tickFormatter={(v: number) => formatCompactGBP(v)} />
                    <YAxis type="category" dataKey="segment" width={125} tick={{ fontSize: 11, fill: '#242424' }} axisLine={false} tickLine={false} />
                    <Tooltip formatter={(val: unknown) => formatGBP(Number(val))} contentStyle={{ fontSize: 12, borderRadius: 0, borderColor: '#242424' }} />
                    <Bar dataKey="net_value_gbp" name="Net Value" fill="#111111" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="border border-[#E8E6E1] bg-white p-6">
              <h2 className="font-display text-sm font-semibold text-[#111111]">Purchase Frequency Distribution</h2>
              <p className="mb-5 text-xs text-[#77746F]">Identified customers grouped by fulfilled invoice count</p>
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.frequency_distribution}>
                    <CartesianGrid strokeDasharray="2 2" stroke="#E8E6E1" vertical={false} />
                    <XAxis dataKey="bucket" tick={{ fontSize: 11, fill: '#242424' }} axisLine={{ stroke: '#E8E6E1' }} tickLine={false} />
                    <YAxis tick={{ fontSize: 11, fill: '#77746F' }} axisLine={false} tickLine={false} />
                    <Tooltip contentStyle={{ fontSize: 12, borderRadius: 0, borderColor: '#242424' }} />
                    <Bar dataKey="customers" name="Customers" fill="#242424" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          <div className="border border-[#E8E6E1] bg-white">
            <div className="border-b border-[#E8E6E1] px-6 py-4">
              <h2 className="font-display text-sm font-semibold text-[#111111]">Monthly Cohort Retention (% Active)</h2>
              <p className="text-xs text-[#77746F]">Recent 12 acquisition cohorts tracked across Months +1 to +5</p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#E8E6E1] bg-[#F5F4F0] text-[10px] font-medium uppercase tracking-[0.12em] text-[#77746F]">
                  <tr>
                    <th className="px-5 py-3">Cohort</th>
                    <th className="px-5 py-3 text-right">New IDs</th>
                    <th className="px-5 py-3 text-right">M0</th>
                    <th className="px-5 py-3 text-right">M+1</th>
                    <th className="px-5 py-3 text-right">M+2</th>
                    <th className="px-5 py-3 text-right">M+3</th>
                    <th className="px-5 py-3 text-right">M+4</th>
                    <th className="px-5 py-3 text-right">M+5</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E8E6E1] font-mono tabular-nums">
                  {data.cohorts.map((c) => (
                    <tr key={c.cohort}>
                      <td className="px-5 py-2.5 font-semibold text-[#111111]">{c.cohort}</td>
                      <td className="px-5 py-2.5 text-right text-[#242424]">{c.size}</td>
                      <td className="px-5 py-2.5 text-right text-[#77746F]">100%</td>
                      {[c.m1, c.m2, c.m3, c.m4, c.m5].map((m, idx) => (
                        <td key={idx} className="px-5 py-2.5 text-right">
                          {m === null ? (
                            <span className="text-[#A69F92]">—</span>
                          ) : (
                            <span
                              className="inline-block px-1.5 py-0.5 text-[11px]"
                              style={{
                                backgroundColor: `rgba(17, 17, 17, ${Math.min(0.22, m / 180)})`,
                                color: '#111111',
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

          <div className="border border-[#E8E6E1] bg-white">
            <div className="border-b border-[#E8E6E1] px-6 py-4">
              <h2 className="font-display text-sm font-semibold text-[#111111]">At-Risk High-Value Accounts</h2>
              <p className="text-xs text-[#77746F]">Historically frequent or high-spend buyers with elevated recency days</p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#E8E6E1] bg-[#F5F4F0] text-[10px] font-medium uppercase tracking-[0.12em] text-[#77746F]">
                  <tr>
                    <th className="px-5 py-3">CustomerID</th>
                    <th className="px-5 py-3">Country</th>
                    <th className="px-5 py-3 text-right">Orders</th>
                    <th className="px-5 py-3 text-right">Recency (Days)</th>
                    <th className="px-5 py-3 text-right">Net Spend</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E8E6E1] tabular-nums">
                  {data.at_risk_customers.map((c) => (
                    <tr key={c.customer_id} className="hover:bg-[#F5F4F0]/60">
                      <td className="px-5 py-2.5 font-mono font-semibold text-[#111111]">{c.customer_id}</td>
                      <td className="px-5 py-2.5 text-[#242424]">{c.country}</td>
                      <td className="px-5 py-2.5 text-right font-mono">{c.frequency}</td>
                      <td className="px-5 py-2.5 text-right font-mono text-[#9E3B3B]">{c.recency_days}d</td>
                      <td className="px-5 py-2.5 text-right font-mono font-semibold text-[#111111]">{formatGBP(c.net_value_gbp)}</td>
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
