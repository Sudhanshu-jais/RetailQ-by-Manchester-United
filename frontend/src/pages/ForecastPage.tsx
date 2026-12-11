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
import { ChevronDown } from 'lucide-react';
import { ErrorPanel, LoadingPanel } from '../components/States';
import { apiGet, formatCompactGBP, formatDateReadable, formatGBP, formatNum, type DatasetMode } from '../lib/api';

interface ProductDemandRow {
  product_id: string;
  product_name: string;
  category: string;
  h1_units: number;
  h2_units: number;
  growth_pct: number;
  monthly_slope: number;
  est_next_30d_units: number;
  trend_label: string;
}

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
  product_demand?: {
    method: string;
    growing_products: ProductDemandRow[];
    declining_products: ProductDemandRow[];
  };
  limitations: string[];
}

export const ForecastPage: React.FC<{ dataset: DatasetMode }> = ({ dataset }) => {
  const [target, setTarget] = useState<'net_value_gbp' | 'units_net' | 'daily' | 'weekly'>(
    dataset === 'novamart' ? 'daily' : 'net_value_gbp'
  );
  const [data, setData] = useState<ForecastResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await apiGet<ForecastResponse>('/api/forecast', { target }));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load expected sales');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [target]);

  const fmtVal = (v: number) => (target === 'units_net' ? formatNum(Math.round(v)) : formatGBP(v));

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4 border border-[#E8E6E1] bg-white p-5">
        <div>
          <div className="text-[10px] font-medium uppercase tracking-[0.14em] text-[#77746F]">
            Expected Sales &amp; Expected Product Demand
          </div>
          <div className="mt-0.5 text-xs text-[#242424]">
            Estimated sales for upcoming periods—trained on earlier dates and checked on later unseen dates
          </div>
        </div>
        <select
          value={target}
          onChange={(e) => setTarget(e.target.value as typeof target)}
          className="border border-[#E8E6E1] bg-[#F5F4F0] px-3 py-1.5 text-xs text-[#111111]"
        >
          {dataset === 'novamart' ? (
            <>
              <option value="daily">Show: Daily Expected Sales (₹)</option>
              <option value="weekly">Show: Weekly Expected Sales (₹)</option>
            </>
          ) : (
            <>
              <option value="net_value_gbp">Show: Weekly Expected Sales (₹)</option>
              <option value="units_net">Show: Weekly Expected Items Sold</option>
            </>
          )}
        </select>
      </div>

      {loading && <LoadingPanel label="Loading expected sales predictions..." />}
      {error && <ErrorPanel message={error} onRetry={load} />}

      {!loading && !error && data && (
        <>
          <div className="border-l-2 border-[#111111] border-y border-r border-[#E8E6E1] bg-white p-5 text-xs">
            <div className="font-semibold text-[#111111]">{data.verdict}</div>
            <div className="mt-1.5 text-[#77746F]">
              Learned from: {data.split.train_range} ({data.split.train_weeks} periods) · Checked on later dates: {data.split.test_range} ({data.split.test_weeks} periods).
            </div>
          </div>

          <div className="border border-[#E8E6E1] bg-white p-6">
            <h2 className="font-display text-sm font-semibold text-[#111111]">
              Actual Sales vs. Expected Sales Over Time
            </h2>
            <p className="mb-5 text-xs text-[#77746F]">
              Compares real past sales (black line) with what our models expected on unseen future dates (shaded area = likely range)
            </p>
            <div className="h-80 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={data.series}>
                  <CartesianGrid strokeDasharray="2 2" stroke="#E8E6E1" vertical={false} />
                  <XAxis
                    dataKey="week"
                    tickFormatter={(v: string) => formatDateReadable(v)}
                    tick={{ fontSize: 10, fill: '#77746F' }}
                    axisLine={{ stroke: '#E8E6E1' }}
                    tickLine={false}
                    minTickGap={24}
                  />
                  <YAxis
                    tick={{ fontSize: 11, fill: '#77746F' }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={(v: number) => (target === 'units_net' ? formatNum(v) : formatCompactGBP(v))}
                  />
                  <Tooltip
                    labelFormatter={(lbl: unknown) => formatDateReadable(String(lbl))}
                    formatter={(val: unknown) => fmtVal(Number(val))}
                    contentStyle={{ fontSize: 12, borderRadius: 0, borderColor: '#242424' }}
                  />
                  <Area type="monotone" dataKey="ci_upper" name="Expected High Range" stroke="none" fill="#E8E6E1" fillOpacity={0.55} />
                  <Line type="monotone" dataKey="actual" name="Actual Sales" stroke="#111111" strokeWidth={1.75} dot={false} />
                  <Line type="monotone" dataKey="ma4_pred" name="Simple Average" stroke="#A69F92" strokeDasharray="4 4" strokeWidth={2} dot={false} />
                  <Line type="monotone" dataKey="rf_pred" name="Manchester United" stroke="#2E6F5E" strokeWidth={2.25} dot={{ r: 2.5 }} />
                  <Line type="monotone" dataKey="hgb_pred" name="Gradient Boosting" stroke="#77746F" strokeWidth={1.5} dot={false} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
            <p className="mt-3 text-[11px] text-[#77746F]">
              Expected sales are estimates based on past patterns—treat them as planning guides, not guaranteed results.
            </p>
          </div>

          <div className="border border-[#E8E6E1] bg-white">
            <div className="border-b border-[#E8E6E1] px-6 py-4">
              <h2 className="font-display text-sm font-semibold text-[#111111]">How Well Predictions Worked</h2>
              <p className="text-xs text-[#77746F]">Lower error means closer predictions on the unseen test dates</p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#E8E6E1] bg-[#F5F4F0] text-[10px] font-medium uppercase tracking-[0.12em] text-[#77746F]">
                  <tr>
                    <th className="px-5 py-3">Prediction Method</th>
                    <th className="px-5 py-3 text-right">Average Prediction Error</th>
                    <th className="px-5 py-3 text-right">Overall Prediction Error</th>
                    <th className="px-5 py-3 text-right">Typical % Off</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E8E6E1] tabular-nums">
                  {data.models.map((m) => (
                    <tr key={m.name} className="hover:bg-[#F5F4F0]/60">
                      <td className="px-5 py-2.5 font-medium text-[#111111]">{m.name}</td>
                      <td className="px-5 py-2.5 text-right font-mono font-semibold">{fmtVal(m.mae)}</td>
                      <td className="px-5 py-2.5 text-right font-mono">{fmtVal(m.rmse)}</td>
                      <td className="px-5 py-2.5 text-right font-mono">{m.wape_pct.toFixed(1)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {data.product_demand && (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <div className="border border-[#E8E6E1] bg-white">
                <div className="border-b border-[#E8E6E1] px-5 py-3.5">
                  <h3 className="font-display text-sm font-semibold text-[#111111]">Expected Product Demand: Growing Items</h3>
                  <p className="text-xs text-[#77746F]">Shoppers are buying more of these items—estimates include normal seasonal uncertainty</p>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[#E8E6E1] bg-[#F5F4F0] text-[10px] uppercase tracking-wider text-[#77746F]">
                      <tr>
                        <th className="px-4 py-2.5">Product</th>
                        <th className="px-4 py-2.5 text-right">Items Bought (H1 → H2)</th>
                        <th className="px-4 py-2.5 text-right">Plain-English Outlook</th>
                        <th className="px-4 py-2.5 text-right">Expected Next 30d</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E8E6E1] tabular-nums">
                      {data.product_demand.growing_products.map((p) => (
                        <tr key={p.product_id}>
                          <td className="px-4 py-2.5">
                            <div className="font-medium text-[#111111]">{p.product_name}</div>
                            <div className="text-[10px] text-[#77746F]">{p.category}</div>
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono">{p.h1_units} → {p.h2_units}</td>
                          <td className="px-4 py-2.5 text-right text-[11px] font-medium text-[#2E6F5E]">
                            ~{Math.round(Math.abs(p.growth_pct))}% more bought
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono font-semibold text-[#111111]">~{p.est_next_30d_units} items</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="border border-[#E8E6E1] bg-white">
                <div className="border-b border-[#E8E6E1] px-5 py-3.5">
                  <h3 className="font-display text-sm font-semibold text-[#111111]">Expected Product Demand: Slowing Items</h3>
                  <p className="text-xs text-[#77746F]">Shoppers bought fewer of these items in the second half—check before reordering</p>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[#E8E6E1] bg-[#F5F4F0] text-[10px] uppercase tracking-wider text-[#77746F]">
                      <tr>
                        <th className="px-4 py-2.5">Product</th>
                        <th className="px-4 py-2.5 text-right">Items Bought (H1 → H2)</th>
                        <th className="px-4 py-2.5 text-right">Plain-English Outlook</th>
                        <th className="px-4 py-2.5 text-right">Expected Next 30d</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E8E6E1] tabular-nums">
                      {data.product_demand.declining_products.map((p) => (
                        <tr key={p.product_id}>
                          <td className="px-4 py-2.5">
                            <div className="font-medium text-[#111111]">{p.product_name}</div>
                            <div className="text-[10px] text-[#77746F]">{p.category}</div>
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono">{p.h1_units} → {p.h2_units}</td>
                          <td className="px-4 py-2.5 text-right text-[11px] font-medium text-[#9E3B3B]">
                            ~{Math.round(Math.abs(p.growth_pct))}% fewer bought
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono text-[#242424]">~{p.est_next_30d_units} items</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* Collapsible Technical Details Section */}
          <details className="border border-[#E8E6E1] bg-white p-5">
            <summary className="flex cursor-pointer items-center justify-between text-xs font-semibold uppercase tracking-[0.14em] text-[#111111]">
              <span>Technical Details (For Data Scientists &amp; Judges)</span>
              <ChevronDown className="h-4 w-4 text-[#77746F]" />
            </summary>
            <div className="mt-4 space-y-5 border-t border-[#E8E6E1] pt-4">
              <div className="font-mono text-[11px] text-[#77746F]">
                Artifact: {data.artifact_path} · Trained: {data.trained_at.slice(0, 19).replace('T', ' ')} UTC · {data.split.leakage_guard}
              </div>

              <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                <div>
                  <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#77746F]">
                    Engineered Features ({data.features.length})
                  </div>
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {data.features.map((f) => (
                      <span key={f} className="border border-[#E8E6E1] bg-[#F5F4F0] px-2.5 py-1 font-mono text-[11px] text-[#242424]">
                        {f}
                      </span>
                    ))}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#77746F]">
                    Random Forest Feature Importances
                  </div>
                  <div className="mt-2.5 space-y-2">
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
            </div>
          </details>

          <div className="border border-[#E8E6E1] bg-white p-5 text-xs text-[#77746F]">
            <div className="mb-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-[#77746F]">
              What Expected Sales Cannot Tell You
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
