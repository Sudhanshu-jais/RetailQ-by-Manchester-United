import React, { useEffect, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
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

  const chartData =
    data?.rules.slice(0, 8).map((r) => ({
      pair: `${r.antecedent_code} → ${r.consequent_code}`,
      lift: r.lift,
      confidence: r.confidence_pct,
    })) || [];

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border border-[#E8E6E1] bg-white p-5">
        <div>
          <div className="text-[10px] font-medium uppercase tracking-[0.14em] text-[#77746F]">
            Product Relationship Analysis
          </div>
          <div className="mt-1 text-xs text-[#242424]">
            Association rules computed across fulfilled multi-item invoices
          </div>
        </div>
        <div className="flex flex-wrap items-end gap-4">
          <div>
            <label className="block text-[10px] font-medium uppercase tracking-[0.12em] text-[#77746F]">
              Focus Product (SKU)
            </label>
            <select
              value={selectedSku}
              onChange={(e) => setSelectedSku(e.target.value)}
              className="mt-1 border border-[#E8E6E1] bg-[#F5F4F0] px-3 py-1.5 text-xs text-[#111111]"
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
            <label className="block text-[10px] font-medium uppercase tracking-[0.12em] text-[#77746F]">
              Min Co-Invoices
            </label>
            <select
              value={minSupport}
              onChange={(e) => setMinSupport(Number(e.target.value))}
              className="mt-1 border border-[#E8E6E1] bg-[#F5F4F0] px-3 py-1.5 text-xs text-[#111111]"
            >
              <option value={25}>25+ invoices</option>
              <option value={40}>40+ invoices</option>
              <option value={80}>80+ invoices</option>
              <option value={150}>150+ invoices</option>
            </select>
          </div>
        </div>
      </div>

      {loading && <LoadingPanel label="Computing association rules across 39,516 invoices..." />}
      {error && <ErrorPanel message={error} onRetry={load} />}
      {!loading && !error && data && data.rules.length === 0 && (
        <EmptyPanel message="No association rules met the minimum co-occurrence threshold. Lower Min Co-Invoices to inspect rarer pairs." />
      )}

      {!loading && !error && data && data.rules.length > 0 && (
        <>
          <div className="border border-[#E8E6E1] bg-white p-6">
            <h2 className="font-display text-sm font-semibold text-[#111111]">
              Best Bundle Pairs (How Much More Likely Than Chance)
            </h2>
            <p className="mb-5 text-xs text-[#77746F]">
              Longer bars show product pairs that shoppers add to the same cart most strongly
            </p>
            <div className="h-60 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData}>
                  <CartesianGrid strokeDasharray="2 2" stroke="#E8E6E1" vertical={false} />
                  <XAxis dataKey="pair" tick={{ fontSize: 11, fill: '#242424' }} axisLine={{ stroke: '#E8E6E1' }} tickLine={false} />
                  <YAxis tick={{ fontSize: 11, fill: '#77746F' }} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={{ fontSize: 12, borderRadius: 0, borderColor: '#242424' }} />
                  <Bar dataKey="lift" name="Bundle Strength (x)" fill="#111111" />
                </BarChart>
              </ResponsiveContainer>
            </div>
            <p className="mt-3 text-[11px] text-[#77746F]">
              For example, 5x means customers buy those two items together 5 times more often than random shopping.
            </p>
          </div>

          <div className="border border-[#E8E6E1] bg-white">
            <div className="flex items-center justify-between border-b border-[#E8E6E1] px-6 py-4">
              <div>
                <h2 className="font-display text-sm font-semibold text-[#111111]">
                  Association Rules Ledger ({formatNum(data.total_invoices)} Fulfilled Invoices)
                </h2>
                <p className="text-xs text-[#77746F]">
                  Support, Confidence, and Lift across {formatNum(data.analyzed_skus)} analyzed SKUs
                </p>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#E8E6E1] bg-[#F5F4F0] text-[10px] font-medium uppercase tracking-[0.12em] text-[#77746F]">
                  <tr>
                    <th className="px-5 py-3">If Customer Buys</th>
                    <th className="px-2 py-3"></th>
                    <th className="px-5 py-3">They Also Buy</th>
                    <th className="px-5 py-3 text-right">Orders Together</th>
                    <th className="px-5 py-3 text-right">% of All Orders</th>
                    <th className="px-5 py-3 text-right">How Often Together</th>
                    <th className="px-5 py-3 text-right">Bundle Strength</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E8E6E1]">
                  {data.rules.map((r, idx) => (
                    <tr key={idx} className="hover:bg-[#F5F4F0]/60">
                      <td className="px-5 py-2.5">
                        <span className="font-mono font-semibold text-[#111111]">{r.antecedent_code}</span>
                        <div className="text-[11px] text-[#77746F]">{r.antecedent_desc}</div>
                      </td>
                      <td className="px-2 py-2.5 text-[#A69F92]">
                        <ArrowRight className="h-3.5 w-3.5" />
                      </td>
                      <td className="px-5 py-2.5">
                        <span className="font-mono font-semibold text-[#111111]">{r.consequent_code}</span>
                        <div className="text-[11px] text-[#77746F]">{r.consequent_desc}</div>
                      </td>
                      <td className="px-5 py-2.5 text-right font-mono tabular-nums">{formatNum(r.co_invoices)}</td>
                      <td className="px-5 py-2.5 text-right font-mono text-[#77746F] tabular-nums">{r.support_pct}%</td>
                      <td className="px-5 py-2.5 text-right font-mono font-semibold text-[#111111] tabular-nums">
                        {r.confidence_pct}%
                      </td>
                      <td className="px-5 py-2.5 text-right font-mono font-semibold text-[#2E6F5E] tabular-nums">
                        {r.lift}x
                      </td>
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
