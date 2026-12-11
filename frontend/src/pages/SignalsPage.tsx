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
import { Activity, Info } from 'lucide-react';
import { ErrorPanel, LoadingPanel } from '../components/States';
import { apiGet, formatCompactGBP, formatGBP } from '../lib/api';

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
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
        <div className="flex items-center gap-2.5 text-xs">
          <Activity className="h-4 w-4 text-indigo-600" />
          <span className="font-semibold text-slate-800">Modified Z-Score Sensitivity</span>
          <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-slate-700">|Z| ≥ {zThreshold.toFixed(1)}</span>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-[11px] text-slate-500">More sensitive (2.0)</span>
          <input
            type="range"
            min={2.0}
            max={4.5}
            step={0.2}
            value={zThreshold}
            onChange={(e) => setZThreshold(Number(e.target.value))}
            className="w-40 accent-indigo-600"
          />
          <span className="text-[11px] text-slate-500">Strict (4.5)</span>
        </div>
      </div>

      {loading && <LoadingPanel label="Scanning weekly series, cancellations, and country shifts..." />}
      {error && <ErrorPanel message={error} onRetry={load} />}

      {!loading && !error && data && (
        <>
          <div className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-700">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600" />
            <div>
              <strong>{data.method.algorithm}:</strong> {data.method.false_positive_control} {data.method.disclaimer}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
            <h2 className="text-sm font-semibold text-slate-900">Weekly Net Revenue Monitor</h2>
            <p className="mb-4 text-xs text-slate-500">Full weeks (≥30 invoices) tracked for revenue &amp; cancellation anomalies</p>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={data.weekly_monitor}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="week" tick={{ fontSize: 10, fill: '#64748B' }} minTickGap={24} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748B' }} tickFormatter={(v: number) => formatCompactGBP(v)} />
                  <Tooltip formatter={(val: unknown) => formatGBP(Number(val))} />
                  <Line type="monotone" dataKey="net_value_gbp" name="Weekly Net (£)" stroke="#4F46E5" strokeWidth={2} dot={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {data.signals.map((sig) => (
              <div key={sig.id} className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-indigo-700">
                    {sig.category}
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                      sig.severity === 'high' ? 'bg-rose-100 text-rose-700' : 'bg-amber-100 text-amber-800'
                    }`}
                  >
                    {sig.severity}
                  </span>
                </div>
                <p className="mt-2 text-sm font-semibold text-slate-900">{sig.what_was_unusual}</p>
                <div className="mt-2 space-y-1 text-xs text-slate-600">
                  <div><strong>Baseline:</strong> {sig.baseline}</div>
                  <div><strong>Deviation:</strong> <span className="font-mono text-slate-900">{sig.deviation}</span></div>
                  <div><strong>Why investigate:</strong> {sig.why_investigate}</div>
                </div>
                {sig.supporting_records.length > 0 && (
                  <div className="mt-3 rounded-lg bg-slate-50 p-2.5 font-mono text-[11px] text-slate-700">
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
            <div className="rounded-xl border border-slate-200 bg-white shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-4">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    Locally Trained Isolation Forest — Multivariate Weekly Anomalies ({data.isolation_forest.anomaly_count} flagged)
                  </h2>
                  <p className="text-xs text-slate-500">
                    {data.isolation_forest.algorithm} · Features: {data.isolation_forest.features.join(', ')} · Artifact:{' '}
                    <code className="font-mono">{data.isolation_forest.artifact_path}</code>
                  </p>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-[11px] font-semibold uppercase text-slate-500">
                    <tr>
                      <th className="px-4 py-2.5">Week Start</th>
                      <th className="px-4 py-2.5 text-right">IF Score</th>
                      <th className="px-4 py-2.5 text-right">Net Value</th>
                      <th className="px-4 py-2.5 text-right">Cancel Rate</th>
                      <th className="px-4 py-2.5 text-right">Invoices</th>
                      <th className="px-4 py-2.5 text-right">AOV</th>
                      <th className="px-4 py-2.5 text-right">WoW %</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono">
                    {data.isolation_forest.anomalies.map((a) => (
                      <tr key={a.week} className="hover:bg-slate-50">
                        <td className="px-4 py-2 font-semibold text-slate-900">{a.week}</td>
                        <td className="px-4 py-2 text-right text-rose-600">{a.anomaly_score.toFixed(4)}</td>
                        <td className="px-4 py-2 text-right">{formatGBP(a.net_value_gbp)}</td>
                        <td className="px-4 py-2 text-right">{a.cancel_rate_pct.toFixed(2)}%</td>
                        <td className="px-4 py-2 text-right">{a.invoices}</td>
                        <td className="px-4 py-2 text-right">{formatGBP(a.aov_gbp)}</td>
                        <td className="px-4 py-2 text-right">{a.wow_pct > 0 ? `+${a.wow_pct}%` : `${a.wow_pct}%`}</td>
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
