import React, { useEffect, useState } from 'react';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { CheckCircle2, Cpu, Info, TrendingUp } from 'lucide-react';
import { ErrorPanel, LoadingPanel } from '../components/States';
import { apiGet, formatCompactGBP, formatGBP, formatNum } from '../lib/api';

interface ForecastResponse {
  target: string;
  target_label: string;
  unit: string;
  trained_at: string;
  artifact_path: string;
  split: {
    total_feature_weeks: number;
    train_weeks: number;
    test_weeks: number;
    train_range: string;
    test_range: string;
    leakage_guard: string;
  };
  features: string[];
  feature_importances: Array<{ feature: string; importance: number }>;
  models: Array<{
    name: string;
    mae: number;
    rmse: number;
    mape_pct: number;
    wape_pct: number;
  }>;
  verdict: string;
  beats_baseline: boolean;
  series: Array<{
    week: string;
    split: string;
    actual: number;
    naive_pred?: number;
    ma4_pred?: number;
    ridge_pred?: number;
    rf_pred?: number;
    hgb_pred?: number;
    ci_lower?: number;
    ci_upper?: number;
  }>;
  limitations: string[];
}

export const ForecastPage: React.FC = () => {
  const [target, setTarget] = useState<'net_value_gbp' | 'units_net'>('net_value_gbp');
  const [data, setData] = useState<ForecastResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await apiGet<ForecastResponse>('/api/forecast', { target }));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Forecast evaluation failed');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [target]);

  const fmtVal = (v: number) => (target === 'net_value_gbp' ? formatGBP(v) : formatNum(Math.round(v)));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
          <TrendingUp className="h-4 w-4 text-indigo-600" />
          Locally Trained ML Forecasting (Zero External AI APIs)
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <select
            value={target}
            onChange={(e) => setTarget(e.target.value as typeof target)}
            className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs"
          >
            <option value="net_value_gbp">Target: Weekly Net Value (£)</option>
            <option value="units_net">Target: Weekly Net Units</option>
          </select>
        </div>
      </div>

      {loading && <LoadingPanel label="Loading locally trained Random Forest & HistGradientBoosting models..." />}
      {error && <ErrorPanel message={error} onRetry={load} />}

      {!loading && !error && data && (
        <>
          <div
            className={`flex items-start gap-2.5 rounded-xl border p-4 text-xs ${
              data.beats_baseline
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                : 'border-amber-200 bg-amber-50 text-amber-900'
            }`}
          >
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <div className="font-semibold">{data.verdict}</div>
              <div className="mt-1 opacity-85">
                Train: {data.split.train_range} ({data.split.train_weeks} weeks) · Test: {data.split.test_range} ({data.split.test_weeks} weeks).{' '}
                {data.split.leakage_guard}
              </div>
              <div className="mt-1 font-mono text-[11px] opacity-80">
                Artifact: {data.artifact_path} · Trained: {data.trained_at.slice(0, 19).replace('T', ' ')} UTC
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
            <h2 className="text-sm font-semibold text-slate-900">{data.target_label} — Actual vs. Chronological Holdout Predictions</h2>
            <p className="mb-4 text-xs text-slate-500">
              Test window compares locally trained Random Forest, HistGradientBoosting, and 4-Week MA Baseline
            </p>
            <div className="h-80 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={data.series}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="week" tick={{ fontSize: 10, fill: '#64748B' }} minTickGap={24} />
                  <YAxis
                    tick={{ fontSize: 11, fill: '#64748B' }}
                    tickFormatter={(v: number) => (target === 'net_value_gbp' ? formatCompactGBP(v) : formatNum(v))}
                  />
                  <Tooltip formatter={(val: unknown) => fmtVal(Number(val))} />
                  <Area type="monotone" dataKey="ci_upper" name="95% Upper" stroke="none" fill="#C7D2FE" fillOpacity={0.3} />
                  <Line type="monotone" dataKey="actual" name="Actual" stroke="#0F172A" strokeWidth={2} dot={false} />
                  <Line type="monotone" dataKey="ma4_pred" name="4-Week MA Baseline" stroke="#F59E0B" strokeDasharray="4 4" strokeWidth={2} dot={false} />
                  <Line type="monotone" dataKey="rf_pred" name="Manchester United" stroke="#10B981" strokeWidth={2.5} dot={{ r: 2.5 }} />
                  <Line type="monotone" dataKey="hgb_pred" name="HistGradientBoosting" stroke="#4F46E5" strokeWidth={2} dot={false} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white shadow-xs">
            <div className="border-b border-slate-200 px-5 py-4">
              <h2 className="text-sm font-semibold text-slate-900">Out-of-Sample Model Benchmark ({data.unit})</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-[11px] font-semibold uppercase text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Model</th>
                    <th className="px-4 py-3 text-right">MAE</th>
                    <th className="px-4 py-3 text-right">RMSE</th>
                    <th className="px-4 py-3 text-right">MAPE (%)</th>
                    <th className="px-4 py-3 text-right">WAPE (%)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.models.map((m) => (
                    <tr key={m.name}>
                      <td className="px-4 py-2.5 font-medium text-slate-900">{m.name}</td>
                      <td className="px-4 py-2.5 text-right font-mono font-semibold">{fmtVal(m.mae)}</td>
                      <td className="px-4 py-2.5 text-right font-mono">{fmtVal(m.rmse)}</td>
                      <td className="px-4 py-2.5 text-right font-mono">{m.mape_pct.toFixed(2)}%</td>
                      <td className="px-4 py-2.5 text-right font-mono">{m.wape_pct.toFixed(2)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-700">
                <Cpu className="h-4 w-4 text-indigo-600" />
                Engineered Time-Series Features ({data.features.length})
              </div>
              <div className="mt-3 flex flex-wrap gap-1.5">
                {data.features.map((f) => (
                  <span key={f} className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 font-mono text-[11px] text-slate-700">
                    {f}
                  </span>
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
              <div className="text-xs font-semibold uppercase tracking-wider text-slate-700">
                Manchester United Top Feature Importances
              </div>
              <div className="mt-3 space-y-2">
                {data.feature_importances.slice(0, 6).map((fi) => (
                  <div key={fi.feature} className="flex items-center gap-3 text-xs">
                    <span className="w-32 font-mono text-[11px] text-slate-700">{fi.feature}</span>
                    <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100">
                      <div className="h-full rounded-full bg-indigo-600" style={{ width: `${Math.min(100, fi.importance * 220)}%` }} />
                    </div>
                    <span className="w-12 text-right font-mono text-[11px] font-semibold text-slate-900">
                      {(fi.importance * 100).toFixed(1)}%
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-700">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" />
            <ul className="space-y-1">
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
