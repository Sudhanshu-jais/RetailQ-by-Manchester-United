import React, { useEffect, useState } from 'react';
import { ArrowRight, Layers } from 'lucide-react';
import { EmptyPanel, ErrorPanel, LoadingPanel } from '../components/States';
import { apiGet, formatNum } from '../lib/api';

interface BasketResponse {
  total_invoices: number;
  analyzed_skus: number;
  selected_sku: string;
  rules: Array<{
    antecedent_code: string;
    antecedent_desc: string;
    consequent_code: string;
    consequent_desc: string;
    co_invoices: number;
    support_pct: number;
    confidence_pct: number;
    lift: number;
  }>;
  available_skus: Array<{ stock_code: string; description: string }>;
}

export const BasketPage: React.FC = () => {
  const [selectedSku, setSelectedSku] = useState('ALL');
  const [minSupport, setMinSupport] = useState(40);
  const [data, setData] = useState<BasketResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      setData(
        await apiGet<BasketResponse>('/api/basket', {
          stock_code: selectedSku !== 'ALL' ? selectedSku : undefined,
          min_support_invoices: minSupport,
          top_n: 20,
        })
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to compute basket rules');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [selectedSku, minSupport]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 pb-2">
          <Layers className="h-4 w-4 text-indigo-600" />
          Market Basket &amp; Cross-Sell Rules
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label className="block text-[11px] font-medium text-slate-500">Focus Product (SKU)</label>
            <select
              value={selectedSku}
              onChange={(e) => setSelectedSku(e.target.value)}
              className="mt-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs"
            >
              <option value="ALL">All Top Bundles (Global Lift)</option>
              {data?.available_skus.map((s) => (
                <option key={s.stock_code} value={s.stock_code}>
                  {s.stock_code} — {s.description.slice(0, 32)}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-500">Min Co-Invoices</label>
            <select
              value={minSupport}
              onChange={(e) => setMinSupport(Number(e.target.value))}
              className="mt-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs"
            >
              <option value={25}>25+ invoices</option>
              <option value={40}>40+ invoices</option>
              <option value={80}>80+ invoices</option>
              <option value={150}>150+ invoices</option>
            </select>
          </div>
        </div>
      </div>

      {loading && <LoadingPanel label="Computing sparse co-occurrence Lift across 39,516 invoices..." />}
      {error && <ErrorPanel message={error} onRetry={load} />}
      {!loading && !error && data && data.rules.length === 0 && (
        <EmptyPanel message="No association rules met the minimum co-occurrence threshold for this selection. Try lowering Min Co-Invoices." />
      )}

      {!loading && !error && data && data.rules.length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-white shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Top Product Pairings ({formatNum(data.total_invoices)} Fulfilled Invoices)
              </h2>
              <p className="text-xs text-slate-500">
                Lift &gt; 1.0 indicates items are bought together more often than independent chance.
              </p>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-4 py-3">If Customer Buys (Antecedent)</th>
                  <th className="px-2 py-3"></th>
                  <th className="px-4 py-3">They Also Buy (Consequent)</th>
                  <th className="px-4 py-3 text-right">Co-Invoices</th>
                  <th className="px-4 py-3 text-right">Confidence</th>
                  <th className="px-4 py-3 text-right">Lift</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.rules.map((r, idx) => (
                  <tr key={idx} className="hover:bg-slate-50/80">
                    <td className="px-4 py-2.5">
                      <span className="font-mono font-semibold text-slate-900">{r.antecedent_code}</span>
                      <div className="text-[11px] text-slate-500">{r.antecedent_desc}</div>
                    </td>
                    <td className="px-2 py-2.5 text-slate-400">
                      <ArrowRight className="h-3.5 w-3.5" />
                    </td>
                    <td className="px-4 py-2.5">
                      <span className="font-mono font-semibold text-indigo-700">{r.consequent_code}</span>
                      <div className="text-[11px] text-slate-500">{r.consequent_desc}</div>
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono">{formatNum(r.co_invoices)}</td>
                    <td className="px-4 py-2.5 text-right font-mono font-semibold text-slate-900">
                      {r.confidence_pct}%
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <span className="rounded-full bg-emerald-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-700">
                        {r.lift}x
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
