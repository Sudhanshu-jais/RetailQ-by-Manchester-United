import React, { useEffect, useState } from 'react';
import { Download, FileSpreadsheet } from 'lucide-react';
import { ErrorPanel, LoadingPanel } from '../components/States';
import { API_BASE, apiGet, formatGBP, formatNum, type DatasetMode } from '../lib/api';
import type { FilterOptions } from '../types/api';

interface ReportResponse {
  generated_at: string;
  title: string;
  business_question: string;
  scope: {
    period_a: { start: string; end: string };
    period_b: { start: string; end: string };
    country: string;
    stock_code: string;
  };
  executive_summary: string;
  key_findings: string[];
  top_products_in_scope: Array<{
    stock_code: string;
    description: string;
    net_value_gbp: number;
    cancel_value_gbp: number;
    units_net: number;
    invoices: number;
  }>;
  data_cleaning_impact: {
    raw_rows: number;
    dq_score: number;
    steps: Array<{
      rule_id: string;
      title: string;
      rows_affected: number;
      value_impact_gbp: number;
      action: string;
    }>;
  };
  forecast_evaluation: {
    target: string;
    verdict: string;
    models: Array<{ name: string; mae: number; rmse: number; mape_pct: number }>;
  };
  recommended_actions: string[];
  limitations: string[];
}

export const ReportsPage: React.FC<{ dataset: DatasetMode; filters: FilterOptions | null }> = ({ dataset, filters }) => {
  const [question, setQuestion] = useState(
    dataset === 'novamart'
      ? 'How did NovaMart perform in 2025, and which products are growing?'
      : 'Why did net merchandise sales change between Sep–Nov 2010 and Sep–Nov 2011, and how do cleaning choices affect the answer?'
  );
  const [pAStart, setPAStart] = useState(dataset === 'novamart' ? '2025-01-01' : '2010-09-01');
  const [pAEnd, setPAEnd] = useState(dataset === 'novamart' ? '2025-06-30' : '2010-11-30');
  const [pBStart, setPBStart] = useState(dataset === 'novamart' ? '2025-07-01' : '2011-09-01');
  const [pBEnd, setPBEnd] = useState(dataset === 'novamart' ? '2025-12-31' : '2011-11-30');
  const [country, setCountry] = useState('ALL');
  const [stockCode, setStockCode] = useState('ALL');
  const [forecastTarget, setForecastTarget] = useState<'net_value_gbp' | 'units_net' | 'daily' | 'weekly'>(
    dataset === 'novamart' ? 'daily' : 'net_value_gbp'
  );

  const [showTopProducts, setShowTopProducts] = useState(true);
  const [showAudit, setShowAudit] = useState(true);
  const [showForecast, setShowForecast] = useState(true);

  const [data, setData] = useState<ReportResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      setData(
        await apiGet<ReportResponse>('/api/reports', {
          question,
          period_a_start: pAStart,
          period_a_end: pAEnd,
          period_b_start: pBStart,
          period_b_end: pBEnd,
          country: country !== 'ALL' ? country : undefined,
          stock_code: stockCode !== 'ALL' ? stockCode : undefined,
          forecast_target: forecastTarget,
        })
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to build custom report');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [pAStart, pAEnd, pBStart, pBEnd, country, stockCode, forecastTarget]);

  const exportUrl = (fmt: 'csv' | 'pdf') => {
    const params = new URLSearchParams({
      dataset,
      format: fmt,
      question,
      period_a_start: pAStart,
      period_a_end: pAEnd,
      period_b_start: pBStart,
      period_b_end: pBEnd,
      forecast_target: forecastTarget,
    });
    if (country !== 'ALL') params.set('country', country);
    if (stockCode !== 'ALL') params.set('stock_code', stockCode);
    return `${API_BASE}/api/reports/export?${params.toString()}`;
  };

  return (
    <div className="space-y-8">
      {/* Custom Report Builder Controls */}
      <div className="border border-[#E8E6E1] bg-white p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-sm font-semibold text-[#111111]">Custom Meeting Report</h2>
            <p className="text-xs text-[#77746F]">
              Pick your own dates, country, or product below, then download a ready-to-share CSV or PDF
            </p>
          </div>
          <div className="flex items-center gap-2.5">
            <a
              href={exportUrl('csv')}
              download="retailiq_custom_report.csv"
              className="inline-flex items-center gap-1.5 border border-[#E8E6E1] bg-white px-3.5 py-2 text-xs font-medium text-[#111111] hover:border-[#111111]"
            >
              <FileSpreadsheet className="h-3.5 w-3.5 text-[#242424]" />
              Export CSV
            </a>
            <a
              href={exportUrl('pdf')}
              download="retailiq_custom_report.pdf"
              className="inline-flex items-center gap-1.5 bg-[#111111] px-4 py-2 text-xs font-medium text-white hover:bg-[#242424]"
            >
              <Download className="h-3.5 w-3.5" />
              Export PDF
            </a>
          </div>
        </div>

        {/* Custom Data Scope */}
        <div className="grid grid-cols-1 gap-3 border-t border-[#E8E6E1] pt-4 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label className="block text-[10px] font-medium uppercase tracking-[0.12em] text-[#77746F]">Period A (Baseline)</label>
            <div className="mt-1 flex gap-1.5">
              <input type="date" value={pAStart} onChange={(e) => setPAStart(e.target.value)} className="w-1/2 border border-[#E8E6E1] bg-[#F5F4F0] px-2 py-1.5 text-[11px]" />
              <input type="date" value={pAEnd} onChange={(e) => setPAEnd(e.target.value)} className="w-1/2 border border-[#E8E6E1] bg-[#F5F4F0] px-2 py-1.5 text-[11px]" />
            </div>
          </div>
          <div>
            <label className="block text-[10px] font-medium uppercase tracking-[0.12em] text-[#77746F]">Period B (Comparison)</label>
            <div className="mt-1 flex gap-1.5">
              <input type="date" value={pBStart} onChange={(e) => setPBStart(e.target.value)} className="w-1/2 border border-[#E8E6E1] bg-[#F5F4F0] px-2 py-1.5 text-[11px]" />
              <input type="date" value={pBEnd} onChange={(e) => setPBEnd(e.target.value)} className="w-1/2 border border-[#E8E6E1] bg-[#F5F4F0] px-2 py-1.5 text-[11px]" />
            </div>
          </div>
          <div>
            <label className="block text-[10px] font-medium uppercase tracking-[0.12em] text-[#77746F]">Country Scope</label>
            <select value={country} onChange={(e) => setCountry(e.target.value)} className="mt-1 w-full border border-[#E8E6E1] bg-[#F5F4F0] px-2.5 py-1.5 text-xs text-[#111111]">
              <option value="ALL">All Countries (43)</option>
              {filters?.countries.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[10px] font-medium uppercase tracking-[0.12em] text-[#77746F]">Product (SKU)</label>
            <select value={stockCode} onChange={(e) => setStockCode(e.target.value)} className="mt-1 w-full border border-[#E8E6E1] bg-[#F5F4F0] px-2.5 py-1.5 text-xs text-[#111111]">
              <option value="ALL">All Merchandise Products</option>
              {filters?.products.map((p) => (
                <option key={p.stock_code} value={p.stock_code}>
                  {p.stock_code} — {p.description.slice(0, 26)}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Question + Forecast Target + Section Toggles */}
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
          <div className="flex gap-2 lg:col-span-8">
            <input
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Enter your custom business question..."
              className="flex-1 border border-[#E8E6E1] bg-[#F5F4F0] px-3 py-2 text-xs text-[#111111] focus:border-[#111111] focus:bg-white focus:outline-none"
            />
            <button
              type="button"
              onClick={load}
              className="border border-[#111111] bg-[#111111] px-4 py-2 text-xs font-medium text-white hover:bg-[#242424]"
            >
              Update Report
            </button>
          </div>
          <div className="lg:col-span-4">
            <select
              value={forecastTarget}
              onChange={(e) => setForecastTarget(e.target.value as typeof forecastTarget)}
              className="w-full border border-[#E8E6E1] bg-[#F5F4F0] px-2.5 py-2 text-xs text-[#111111]"
            >
              {dataset === 'novamart' ? (
                <>
                  <option value="daily">Forecast Horizon: Daily Sales (£)</option>
                  <option value="weekly">Forecast Horizon: Weekly Sales (£)</option>
                </>
              ) : (
                <>
                  <option value="net_value_gbp">Forecast Target: Weekly Net Value (£)</option>
                  <option value="units_net">Forecast Target: Weekly Net Units</option>
                </>
              )}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-5 border-t border-[#E8E6E1] pt-3 text-xs text-[#77746F]">
          <span className="text-[10px] font-medium uppercase tracking-[0.12em]">Preview Sections:</span>
          <label className="flex cursor-pointer items-center gap-1.5">
            <input type="checkbox" checked={showTopProducts} onChange={(e) => setShowTopProducts(e.target.checked)} className="accent-[#111111]" />
            Top Products in Scope
          </label>
          <label className="flex cursor-pointer items-center gap-1.5">
            <input type="checkbox" checked={showAudit} onChange={(e) => setShowAudit(e.target.checked)} className="accent-[#111111]" />
            Truth Engine Audit
          </label>
          <label className="flex cursor-pointer items-center gap-1.5">
            <input type="checkbox" checked={showForecast} onChange={(e) => setShowForecast(e.target.checked)} className="accent-[#111111]" />
            Forecast Benchmark
          </label>
        </div>
      </div>

      {loading && <LoadingPanel label="Compiling custom-scoped executive report..." />}
      {error && <ErrorPanel message={error} onRetry={load} />}

      {!loading && !error && data && (
        <div className="space-y-7 border border-[#E8E6E1] bg-white p-7 sm:p-9">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E8E6E1] pb-5">
            <div>
              <div className="text-[10px] font-medium uppercase tracking-[0.16em] text-[#77746F]">
                Executive Memorandum
              </div>
              <h3 className="font-editorial mt-1.5 text-2xl font-normal text-[#111111]">{data.title}</h3>
              <p className="mt-1 font-mono text-[11px] text-[#77746F]">
                Period A: {data.scope.period_a.start}..{data.scope.period_a.end} · Period B: {data.scope.period_b.start}..{data.scope.period_b.end} · Country: {data.scope.country} · SKU: {data.scope.stock_code}
              </p>
            </div>
            <span className="border border-[#E8E6E1] bg-[#F5F4F0] px-3 py-1 font-mono text-xs font-semibold text-[#111111]">
              DQ Score: {data.data_cleaning_impact.dq_score}/100
            </span>
          </div>

          <div>
            <h4 className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#77746F]">Business Question</h4>
            <p className="mt-1.5 text-sm font-medium text-[#111111]">{data.business_question}</p>
          </div>

          <div>
            <h4 className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#77746F]">Executive Summary</h4>
            <p className="mt-1.5 text-xs leading-relaxed text-[#242424]">{data.executive_summary}</p>
          </div>

          <div>
            <h4 className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#77746F]">Key Findings</h4>
            <ul className="mt-2 space-y-1.5 text-xs text-[#242424]">
              {data.key_findings.map((f, i) => (
                <li key={i}>• {f}</li>
              ))}
            </ul>
          </div>

          {showTopProducts && data.top_products_in_scope.length > 0 && (
            <div>
              <h4 className="mb-2.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-[#77746F]">
                Top Products in Period B Scope ({data.scope.period_b.start}..{data.scope.period_b.end})
              </h4>
              <div className="overflow-x-auto border border-[#E8E6E1]">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#E8E6E1] bg-[#F5F4F0] text-[10px] uppercase tracking-wider text-[#77746F]">
                    <tr>
                      <th className="px-4 py-2.5">Product</th>
                      <th className="px-4 py-2.5">Product Name</th>
                      <th className="px-4 py-2.5 text-right">Amount Paid</th>
                      <th className="px-4 py-2.5 text-right">Items Bought</th>
                      <th className="px-4 py-2.5 text-right">Orders</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E8E6E1] tabular-nums">
                    {data.top_products_in_scope.map((p) => (
                      <tr key={p.stock_code}>
                        <td className="px-4 py-2 font-mono text-[11px] text-[#111111]">{p.stock_code}</td>
                        <td className="px-4 py-2 text-[#242424]">{p.description}</td>
                        <td className="px-4 py-2 text-right font-mono font-semibold">{formatGBP(p.net_value_gbp)}</td>
                        <td className="px-4 py-2 text-right font-mono">{formatNum(p.units_net)}</td>
                        <td className="px-4 py-2 text-right font-mono">{formatNum(p.invoices)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {showAudit && (
            <div>
              <h4 className="mb-2.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-[#77746F]">Truth Engine Audit Summary</h4>
              <div className="overflow-x-auto border border-[#E8E6E1]">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#E8E6E1] bg-[#F5F4F0] text-[10px] uppercase tracking-wider text-[#77746F]">
                    <tr>
                      <th className="px-4 py-2.5">Rule</th>
                      <th className="px-4 py-2.5 text-right">Rows</th>
                      <th className="px-4 py-2.5 text-right">Value Impact</th>
                      <th className="px-4 py-2.5">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E8E6E1] tabular-nums">
                    {data.data_cleaning_impact.steps.map((s) => (
                      <tr key={s.rule_id}>
                        <td className="px-4 py-2 font-mono text-[11px] text-[#111111]">{s.rule_id}</td>
                        <td className="px-4 py-2 text-right font-mono">{formatNum(s.rows_affected)}</td>
                        <td className="px-4 py-2 text-right font-mono">{formatGBP(s.value_impact_gbp)}</td>
                        <td className="px-4 py-2 text-[#77746F]">{s.action}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {showForecast && (
            <div>
              <h4 className="mb-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-[#77746F]">
                How Well Expected Sales Worked ({data.forecast_evaluation.target})
              </h4>
              <p className="mb-2.5 text-xs text-[#242424]">{data.forecast_evaluation.verdict}</p>
              <div className="overflow-x-auto border border-[#E8E6E1]">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#E8E6E1] bg-[#F5F4F0] text-[10px] uppercase tracking-wider text-[#77746F]">
                    <tr>
                      <th className="px-4 py-2.5">Prediction Method</th>
                      <th className="px-4 py-2.5 text-right">Average Prediction Error</th>
                      <th className="px-4 py-2.5 text-right">Overall Prediction Error</th>
                      <th className="px-4 py-2.5 text-right">Typical % Off</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E8E6E1] tabular-nums">
                    {data.forecast_evaluation.models.map((m) => (
                      <tr key={m.name}>
                        <td className="px-4 py-2 text-[#111111]">{m.name}</td>
                        <td className="px-4 py-2 text-right font-mono">{formatGBP(m.mae)}</td>
                        <td className="px-4 py-2 text-right font-mono">{formatGBP(m.rmse)}</td>
                        <td className="px-4 py-2 text-right font-mono">{m.mape_pct.toFixed(1)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
            <div className="border border-[#E8E6E1] bg-[#F5F4F0] p-5">
              <h4 className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#77746F]">Recommended Next Actions</h4>
              <ul className="mt-2.5 space-y-1.5 text-xs text-[#242424]">
                {data.recommended_actions.map((a, i) => (
                  <li key={i}>• {a}</li>
                ))}
              </ul>
            </div>
            <div className="border border-[#E8E6E1] bg-[#F5F4F0] p-5">
              <h4 className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#77746F]">Limitations &amp; Assumptions</h4>
              <ul className="mt-2.5 space-y-1.5 text-xs text-[#77746F]">
                {data.limitations.map((l, i) => (
                  <li key={i}>• {l}</li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
