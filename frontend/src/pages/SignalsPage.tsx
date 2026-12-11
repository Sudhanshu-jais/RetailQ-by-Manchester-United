import React, { useEffect, useState } from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ErrorPanel, LoadingPanel } from '../components/States';
import { apiGet, formatCompactGBP, formatDateReadable, formatGBP } from '../lib/api';

interface SignalsResponse {
  method: {
    algorithm: string;
    z_threshold: number;
    false_positive_control: string;
    disclaimer: string;
  };
  signal_count: number;
  signals: Array<{
    id: string;
    category: string;
    severity: string;
    what_was_unusual: string;
    baseline: string;
    deviation: string;
    supporting_records: Array<Record<string, string | number>>;
    why_investigate: string;
  }>;
  isolation_forest?: {
    artifact_path: string;
    algorithm: string;
    features: string[];
    weeks_evaluated: number;
    anomaly_count: number;
    anomalies: Array<{
      week: string;
      anomaly_score: number;
      net_value_gbp: number;
      cancel_rate_pct: number;
      invoices: number;
      aov_gbp: number;
      wow_pct: number;
    }>;
  };
  weekly_monitor: Array<{
    week: string;
    net_value_gbp: number;
    cancel_rate_pct: number;
    is_anomaly: boolean;
  }>;
}

export const SignalsPage: React.FC = () => {
  const [zThreshold, setZThreshold] = useState(2.8);
  const [data, setData] = useState<SignalsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await apiGet<SignalsResponse>('/api/signals', { z_threshold: zThreshold }));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to detect signals');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [zThreshold]);

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4 border border-[#E8E6E1] bg-white p-5">
        <div className="flex items-center gap-3 text-xs">
          <span className="text-[10px] font-medium uppercase tracking-[0.14em] text-[#77746F]">
            Modified Z-Score Threshold
          </span>
          <span className="border border-[#E8E6E1] bg-[#F5F4F0] px-2.5 py-0.5 font-mono text-[#111111]">
            |Z| ≥ {zThreshold.toFixed(1)}
          </span>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-[11px] text-[#77746F]">Sensitive (2.0)</span>
          <input
            type="range"
            min={2.0}
            max={4.5}
            step={0.2}
            value={zThreshold}
            onChange={(e) => setZThreshold(Number(e.target.value))}
            className="w-40 accent-[#111111]"
          />
          <span className="text-[11px] text-[#77746F]">Strict (4.5)</span>
        </div>
      </div>

      {loading && <LoadingPanel label="Running statistical and Isolation Forest anomaly checks..." />}
      {error && <ErrorPanel message={error} onRetry={load} />}

      {!loading && !error && data && (
        <>
          <div className="border border-[#E8E6E1] bg-white p-4 text-xs text-[#77746F]">
            <strong className="text-[#111111]">{data.method.algorithm}: </strong>
            {data.method.false_positive_control} {data.method.disclaimer}
          </div>

          <div className="border border-[#E8E6E1] bg-white p-6">
            <h2 className="font-display text-sm font-semibold text-[#111111]">Weekly Sales Monitor (Unusual Activity Check)</h2>
            <p className="mb-5 text-xs text-[#77746F]">Shows weekly Amount Paid (₹) so sudden spikes or drops stand out clearly</p>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={data.weekly_monitor}>
                  <CartesianGrid strokeDasharray="2 2" stroke="#E8E6E1" vertical={false} />
                  <XAxis dataKey="week" tickFormatter={(v: string) => formatDateReadable(v)} tick={{ fontSize: 10, fill: '#77746F' }} axisLine={{ stroke: '#E8E6E1' }} tickLine={false} minTickGap={24} />
                  <YAxis tick={{ fontSize: 11, fill: '#77746F' }} axisLine={false} tickLine={false} tickFormatter={(v: number) => formatCompactGBP(v)} />
                  <Tooltip labelFormatter={(l: unknown) => formatDateReadable(String(l))} formatter={(val: unknown) => formatGBP(Number(val))} contentStyle={{ fontSize: 12, borderRadius: 0, borderColor: '#242424' }} />
                  <Line type="monotone" dataKey="net_value_gbp" name="Weekly Sales (₹)" stroke="#111111" strokeWidth={1.75} dot={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
            <p className="mt-3 text-[11px] text-[#77746F]">
              Unusual Activity means sales or order patterns that differ noticeably from normal store activity—always check the reason before acting.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {data.signals.map((sig) => (
              <div key={sig.id} className="border border-[#E8E6E1] bg-white p-5">
                <div className="flex items-center justify-between gap-2 border-b border-[#E8E6E1] pb-2.5">
                  <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#77746F]">
                    {sig.category}
                  </span>
                  <span className={`font-mono text-[10px] uppercase ${sig.severity === 'high' ? 'text-[#9E3B3B]' : 'text-[#77746F]'}`}>
                    {sig.severity}
                  </span>
                </div>
                <p className="mt-3 text-xs font-semibold text-[#111111]">{sig.what_was_unusual}</p>
                <div className="mt-2.5 space-y-1 text-xs text-[#77746F]">
                  <div><strong className="text-[#242424]">Baseline:</strong> {sig.baseline}</div>
                  <div><strong className="text-[#242424]">Deviation:</strong> <span className="font-mono text-[#111111]">{sig.deviation}</span></div>
                  <div><strong className="text-[#242424]">Investigation note:</strong> {sig.why_investigate}</div>
                </div>
                {sig.supporting_records.length > 0 && (
                  <div className="mt-3 border border-[#E8E6E1] bg-[#F5F4F0] p-2.5 font-mono text-[11px] text-[#242424]">
                    {sig.supporting_records.map((rec, i) => (
                      <div key={i} className="truncate">
                        {Object.entries(rec).map(([k, v]) => `${k}=${v}`).join(' · ')}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>

          {data.isolation_forest && (
            <div className="border border-[#E8E6E1] bg-white">
              <div className="border-b border-[#E8E6E1] px-6 py-4">
                <div>
                  <h2 className="font-display text-sm font-semibold text-[#111111]">
                    Unusual Weeks Spotted by AI (Isolation Forest · {data.isolation_forest.anomaly_count} weeks)
                  </h2>
                  <p className="mt-0.5 text-xs text-[#77746F]">
                    Our local ML model checked weekly sales, returns, order counts, and jumps together to flag these {data.isolation_forest.anomaly_count} unusual weeks for review.
                  </p>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#E8E6E1] bg-[#F5F4F0] text-[10px] font-medium uppercase tracking-[0.12em] text-[#77746F]">
                    <tr>
                      <th className="px-5 py-3">Date / Week</th>
                      <th className="px-5 py-3 text-right">Unusualness Score</th>
                      <th className="px-5 py-3 text-right">Amount Paid</th>
                      <th className="px-5 py-3 text-right">Cancelled Share</th>
                      <th className="px-5 py-3 text-right">Orders</th>
                      <th className="px-5 py-3 text-right">Average Order Value</th>
                      <th className="px-5 py-3 text-right">Change / Discount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E8E6E1] font-mono tabular-nums">
                    {data.isolation_forest.anomalies.map((a) => (
                      <tr key={a.week} className="hover:bg-[#F5F4F0]/60">
                        <td className="px-5 py-2.5 font-semibold text-[#111111]">{formatDateReadable(a.week)}</td>
                        <td className="px-5 py-2.5 text-right text-[#9E3B3B]">{a.anomaly_score.toFixed(4)}</td>
                        <td className="px-5 py-2.5 text-right">{formatGBP(a.net_value_gbp)}</td>
                        <td className="px-5 py-2.5 text-right">{a.cancel_rate_pct.toFixed(2)}%</td>
                        <td className="px-5 py-2.5 text-right">{a.invoices}</td>
                        <td className="px-5 py-2.5 text-right">{formatGBP(a.aov_gbp)}</td>
                        <td className="px-5 py-2.5 text-right">{a.wow_pct > 0 ? `+${a.wow_pct}%` : `${a.wow_pct}%`}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};
