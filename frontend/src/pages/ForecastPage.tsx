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
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4 border border-[#E8E6E1] bg-white p-5">
        <div>
          <div className="text-[10px] font-medium uppercase tracking-[0.14em] text-[#77746F]">
            Chronological Research Evaluation
          </div>
          <div className="mt-0.5 text-xs text-[#242424]">
            Locally trained models evaluated strictly on unseen future holdout weeks
          </div>
        </div>
        <select
          value={target}
          onChange={(e) => setTarget(e.target.value as typeof target)}
          className="border border-[#E8E6E1] bg-[#F5F4F0] px-3 py-1.5 text-xs text-[#111111]"
        >
          <option value="net_value_gbp">Target: Weekly Net Value (£)</option>
          <option value="units_net">Target: Weekly Net Units</option>
        </select>
      </div>

      {loading && <LoadingPanel label="Loading trained forecast artifacts..." />}
      {error && <ErrorPanel message={error} onRetry={load} />}

      {!loading && !error && data && (
        <>
          <div className="border-l-2 border-[#111111] border-y border-r border-[#E8E6E1] bg-white p-5 text-xs">
            <div className="font-semibold text-[#111111]">{data.verdict}</div>
            <div className="mt-1.5 text-[#77746F]">
              Train: {data.split.train_range} ({data.split.train_weeks} weeks) · Test: {data.split.test_range} ({data.split.test_weeks} weeks).{' '}
              {data.split.leakage_guard}
            </div>
            <div className="mt-1.5 font-mono text-[11px] text-[#A69F92]">
              Artifact: {data.artifact_path} · Trained: {data.trained_at.slice(0, 19).replace('T', ' ')} UTC
            </div>
          </div>

          <div className="border border-[#E8E6E1] bg-white p-6">
            <h2 className="font-display text-sm font-semibold text-[#111111]">
              {data.target_label} — Historical Actuals vs. Out-of-Sample Predictions
            </h2>
            <p className="mb-5 text-xs text-[#77746F]">
              Holdout window compares Manchester United (Random Forest), HistGradientBoosting, and 4-Week MA Baseline with 95% empirical residual band
            </p>
            <div className="h-80 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={data.series}>
                  <CartesianGrid strokeDasharray="2 2" stroke="#E8E6E1" vertical={false} />
                  <XAxis dataKey="week" tick={{ fontSize: 10, fill: '#77746F' }} axisLine={{ stroke: '#E8E6E1' }} tickLine={false} minTickGap={24} />
                  <YAxis
                    tick={{ fontSize: 11, fill: '#77746F' }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={(v: number) => (target === 'net_value_gbp' ? formatCompactGBP(v) : formatNum(v))}
                  />
                  <Tooltip formatter={(val: unknown) => fmtVal(Number(val))} contentStyle={{ fontSize: 12, borderRadius: 0, borderColor: '#242424' }} />
                  <Area type="monotone" dataKey="ci_upper" name="95% Upper Interval" stroke="none" fill="#E8E6E1" fillOpacity={0.55} />
                  <Line type="monotone" dataKey="actual" name="Historical Actual" stroke="#111111" strokeWidth={1.75} dot={false} />
                  <Line type="monotone" dataKey="ma4_pred" name="4-Week MA Baseline" stroke="#A69F92" strokeDasharray="4 4" strokeWidth={2} dot={false} />
                  <Line type="monotone" dataKey="rf_pred" name="Manchester United" stroke="#2E6F5E" strokeWidth={2.25} dot={{ r: 2.5 }} />
                  <Line type="monotone" dataKey="hgb_pred" name="HistGradientBoosting" stroke="#77746F" strokeWidth={1.5} dot={false} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="border border-[#E8E6E1] bg-white">
            <div className="border-b border-[#E8E6E1] px-6 py-4">
              <h2 className="font-display text-sm font-semibold text-[#111111]">Out-of-Sample Benchmark ({data.unit})</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#E8E6E1] bg-[#F5F4F0] text-[10px] font-medium uppercase tracking-[0.12em] text-[#77746F]">
                  <tr>
                    <th className="px-5 py-3">Model</th>
                    <th className="px-5 py-3 text-right">MAE</th>
                    <th className="px-5 py-3 text-right">RMSE</th>
                    <th className="px-5 py-3 text-right">MAPE (%)</th>
                    <th className="px-5 py-3 text-right">WAPE (%)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E8E6E1] tabular-nums">
                  {data.models.map((m) => (
                    <tr key={m.name} className="hover:bg-[#F5F4F0]/60">
                      <td className="px-5 py-2.5 font-medium text-[#111111]">{m.name}</td>
                      <td className="px-5 py-2.5 text-right font-mono font-semibold">{fmtVal(m.mae)}</td>
                      <td className="px-5 py-2.5 text-right font-mono">{fmtVal(m.rmse)}</td>
                      <td className="px-5 py-2.5 text-right font-mono">{m.mape_pct.toFixed(2)}%</td>
                      <td className="px-5 py-2.5 text-right font-mono">{m.wape_pct.toFixed(2)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <div className="border border-[#E8E6E1] bg-white p-6">
              <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#77746F]">
                Engineered Lag &amp; Calendar Features ({data.features.length})
              </div>
              <div className="mt-3 flex flex-wrap gap-1.5">
                {data.features.map((f) => (
                  <span key={f} className="border border-[#E8E6E1] bg-[#F5F4F0] px-2.5 py-1 font-mono text-[11px] text-[#242424]">
                    {f}
                  </span>
                ))}
              </div>
            </div>

            <div className="border border-[#E8E6E1] bg-white p-6">
              <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#77746F]">
                Manchester United Top Feature Importances
              </div>
              <div className="mt-3 space-y-2.5">
                {data.feature_importances.slice(0, 6).map((fi) => (
                  <div key={fi.feature} className="flex items-center gap-3 text-xs">
                    <span className="w-32 font-mono text-[11px] text-[#242424]">{fi.feature}</span>
                    <div className="h-1.5 flex-1 bg-[#E8E6E1]">
                      <div className="h-full bg-[#111111]" style={{ width: `${Math.min(100, fi.importance * 220)}%` }} />
                    </div>
                    <span className="w-12 text-right font-mono text-[11px] font-semibold text-[#111111] tabular-nums">
                      {(fi.importance * 100).toFixed(1)}%
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="border border-[#E8E6E1] bg-white p-5 text-xs text-[#77746F]">
            <div className="mb-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-[#77746F]">
              Model Limitations
            </div>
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
