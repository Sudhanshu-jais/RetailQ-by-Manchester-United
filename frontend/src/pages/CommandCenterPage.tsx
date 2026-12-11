import React, { useEffect, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import type { NavTab } from '../components/Layout';
import { ErrorPanel, LoadingPanel } from '../components/States';
import { apiGet, formatCompactGBP, formatGBP, formatNum } from '../lib/api';
import type { OverviewResponse, RootCauseResponse, TruthEngineResponse } from '../types/api';

import type { DatasetMode } from '../lib/api';

interface CommandCenterProps {
  dataset: DatasetMode;
  onNavigate: (tab: NavTab) => void;
}

type QuestionId = 'yoy_growth' | 'cleaning_illusion' | 'cross_sell' | 'vip_retention' | 'forecast_trust';

export const CommandCenterPage: React.FC<CommandCenterProps> = ({ dataset, onNavigate }) => {
  const [selectedQ, setSelectedQ] = useState<QuestionId>('yoy_growth');
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [truth, setTruth] = useState<TruthEngineResponse | null>(null);
  const [rc, setRc] = useState<RootCauseResponse | null>(null);
  const [basketTop, setBasketTop] = useState<{
    antecedent_code: string;
    antecedent_desc: string;
    consequent_code: string;
    consequent_desc: string;
    confidence_pct: number;
    lift: number;
    co_invoices: number;
  } | null>(null);
  const [forecastVerdict, setForecastVerdict] = useState<string>('');
  const [forecastBest, setForecastBest] = useState<{ name: string; mae: number; wape_pct: number } | null>(null);
  const [custSummary, setCustSummary] = useState<{ identified_customers: number; repeat_rate_pct: number; top_10_pct_revenue_share: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadAll = async () => {
    setLoading(true);
    setError(null);
    try {
      const [ov, tr, root, bs, fc, cu] = await Promise.all([
        apiGet<OverviewResponse>('/api/overview'),
        apiGet<TruthEngineResponse>('/api/truth-engine'),
        apiGet<RootCauseResponse>('/api/root-cause'),
        apiGet<{ rules: Array<NonNullable<typeof basketTop>> }>('/api/basket', { top_n: 5 }),
        apiGet<{ verdict: string; models: Array<{ name: string; mae: number; wape_pct: number }> }>('/api/forecast'),
        apiGet<{ summary: { identified_customers: number; repeat_rate_pct: number; top_10_pct_revenue_share: number } }>('/api/customers'),
      ]);
      setOverview(ov);
      setTruth(tr);
      setRc(root);
      setBasketTop(bs.rules[0] || null);
      setForecastVerdict(fc.verdict);
      setForecastBest(fc.models.reduce((a, b) => (a.mae <= b.mae ? a : b)));
      setCustSummary(cu.summary);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load Decision Center');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
  }, []);

  if (loading) return <LoadingPanel label="Preparing executive decision briefing..." />;
  if (error) return <ErrorPanel message={error} onRetry={loadAll} />;
  if (!overview || !truth || !rc) return null;

  const questions: Array<{
    id: QuestionId;
    num: string;
    category: string;
    label: string;
    headline: string;
    metrics: Array<{ label: string; value: string }>;
    explanation: string;
    implication: string;
    limitation: string;
    targetTab: NavTab;
    cta: string;
  }> = [
    {
      id: 'yoy_growth',
      num: '01',
      category: 'Why Sales Changed',
      label: dataset === 'novamart' ? 'How did H2 2025 sales compare to H1 2025?' : 'Why did Sep–Nov 2011 sales change versus 2010?',
      headline: `Completed Net Sales ${rc.headline.direction} by ${formatGBP(rc.headline.net_delta_gbp)} (${rc.headline.net_delta_pct >= 0 ? '+' : ''}${rc.headline.net_delta_pct}%)`,
      metrics: [
        { label: 'Price Effect', value: `${rc.decomposition.price_effect_gbp >= 0 ? '+' : ''}${formatGBP(rc.decomposition.price_effect_gbp)}` },
        { label: 'Volume Effect', value: `${rc.decomposition.volume_effect_gbp >= 0 ? '+' : ''}${formatGBP(rc.decomposition.volume_effect_gbp)}` },
        { label: 'Returns/Adj', value: `${rc.decomposition.cancellation_effect_gbp >= 0 ? '+' : ''}${formatGBP(rc.decomposition.cancellation_effect_gbp)}` },
      ],
      explanation:
        'We split the sales change into three clear parts: did we sell at better prices, did we sell more units, or did cancellations change?',
      implication: rc.findings[0] || 'Compare product-level winners and losers before adjusting purchasing.',
      limitation: 'Revenue is not profit; operating expenses and taxes are not included in this file.',
      targetTab: 'investigate',
      cta: 'See Why Sales Changed',
    },
    {
      id: 'cleaning_illusion',
      num: '02',
      category: 'Data Cleaning',
      label: dataset === 'novamart' ? 'How are cancellations and discounts handled?' : 'Which top-selling products are actually illusions?',
      headline: dataset === 'novamart'
        ? 'Cancelled orders are excluded (₹0 completed sales) and discounts are deducted'
        : 'Product 23843 drops from ₹1,68,469.60 before returns to ₹0.00 paid after cancellation',
      metrics: dataset === 'novamart'
        ? [
            { label: 'Completed Orders', value: formatNum(overview.kpis.invoice_count) },
            { label: 'Cancelled Orders', value: formatNum(overview.kpis.cancellation_invoices) },
            { label: 'Data Health', value: `${truth.data_quality.overall_score}/100` },
          ]
        : [
            { label: 'Before Returns', value: '₹1,68,469.60' },
            { label: 'Amount Paid', value: '₹0.00' },
            { label: 'Duplicate Rows Removed', value: '34,335' },
          ],
      explanation: dataset === 'novamart'
        ? 'Amount Paid = Total Before Discount − Money Saved across Completed orders only. Cancelled orders never inflate total sales.'
        : 'Two giant bulk orders were cancelled within 15 minutes. Also, both raw Excel sheets had 22,523 overlapping rows in Dec 2010.',
      implication: 'Clean separation of cancellations and discounts prevents overstated sales totals.',
      limitation: dataset === 'novamart' ? 'Synthetic demo records generated for demonstration.' : 'A 93.7/100 score means the records are clean and deduplicated—not a full bank audit.',
      targetTab: 'truth',
      cta: 'See Data Cleaning Proof',
    },
    {
      id: 'cross_sell',
      num: '03',
      category: 'Market Basket',
      label: 'Which products are bought together for bundles?',
      headline: basketTop
        ? `${basketTop.antecedent_desc} + ${basketTop.consequent_desc} (${basketTop.lift}x Lift)`
        : 'Association rules computed across 39,516 invoices',
      metrics: basketTop
        ? [
            { label: 'Confidence', value: `${basketTop.confidence_pct}%` },
            { label: 'Lift', value: `${basketTop.lift}x` },
            { label: 'Co-Invoices', value: formatNum(basketTop.co_invoices) },
          ]
        : [],
      explanation:
        'We checked all 39,516 completed orders to see which items shoppers naturally put in the same cart.',
      implication:
        'Products bought together often are ready-made bundles you can promote side by side to grow order size.',
      limitation: 'Shows past shopping habits; it does not test what happens if you change bundle prices.',
      targetTab: 'basket',
      cta: 'See Bought Together',
    },
    {
      id: 'vip_retention',
      num: '04',
      category: 'Customer Loyalty',
      label: 'Which customers drive value, and what is missing?',
      headline: custSummary
        ? `${custSummary.repeat_rate_pct}% repeat rate among ${formatNum(custSummary.identified_customers)} known buyers`
        : 'Repeat-buying and RFM segmentation',
      metrics: custSummary
        ? [
            { label: 'Known Buyers', value: formatNum(custSummary.identified_customers) },
            { label: 'Repeat Rate', value: `${custSummary.repeat_rate_pct}%` },
            { label: 'Top 10% Share', value: `${custSummary.top_10_pct_revenue_share}%` },
          ]
        : [],
      explanation: dataset === 'novamart'
        ? 'All 500 synthetic NovaMart customers have valid IDs, enabling complete RFM and cohort retention tracking.'
        : 'About 22% of orders are guest checkouts with no Customer ID. We keep them separate instead of faking one giant customer.',
      implication: custSummary
        ? `Your top 10% repeat buyers drive ${custSummary.top_10_pct_revenue_share}% of known sales—keeping those VIPs happy matters most.`
        : 'Focus retention on high-value repeat accounts.',
      limitation: dataset === 'novamart' ? 'Synthetic demo customer behavior.' : 'Repeat-buying numbers only cover the 77.8% of orders that have a Customer ID.',
      targetTab: 'customers',
      cta: 'See Customer Loyalty',
    },
    {
      id: 'forecast_trust',
      num: '05',
      category: 'Expected Sales',
      label: 'Can we trust expected sales predictions for upcoming days or weeks?',
      headline: forecastBest
        ? `${forecastBest.name} had an average prediction error of ${formatGBP(forecastBest.mae)}`
        : 'How well predictions worked on unseen future dates',
      metrics: forecastBest
        ? [
            { label: 'Closest Model', value: forecastBest.name.split(' ')[0] },
            { label: 'Average Prediction Error', value: formatGBP(forecastBest.mae) },
            { label: 'Error Share', value: `${forecastBest.wape_pct}%` },
          ]
        : [],
      explanation: forecastVerdict,
      implication: 'Tested on real later dates that the model never saw during training, so you can see honestly how close it gets.',
      limitation: 'Expected sales are estimates, not guarantees—and this file has no warehouse stock counts.',
      targetTab: 'forecast',
      cta: 'Open Expected Sales',
    },
  ];

  const activeQ = questions.find((q) => q.id === selectedQ) || questions[0];

  const workflowStages: Array<{ step: string; title: string; metric: string; tab: NavTab }> = [
    { step: '01', title: 'Data Cleaning', metric: `${truth.data_quality.overall_score}/100 Health`, tab: 'truth' },
    { step: '02', title: 'Why Sales Changed', metric: `${rc.headline.net_delta_pct >= 0 ? '+' : ''}${rc.headline.net_delta_pct}% Change`, tab: 'investigate' },
    { step: '03', title: 'Unusual Activity', metric: 'Flagged Days/Weeks', tab: 'signals' },
    { step: '04', title: 'Bought Together', metric: basketTop ? `${basketTop.lift}x Stronger` : 'Bundles', tab: 'basket' },
    { step: '05', title: 'What-If Planner', metric: 'Test Scenarios', tab: 'simulator' },
    { step: '06', title: 'Download Reports', metric: 'CSV & PDF', tab: 'reports' },
  ];

  return (
    <div className="space-y-10">
      {/* Editorial Executive Introduction */}
      <section className="border-b border-[#E8E6E1] bg-white p-7 sm:p-9">
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 lg:items-end">
          <div className="lg:col-span-7">
            <div className="text-[11px] font-medium uppercase tracking-[0.18em] text-[#77746F]">
              RETAILIQ Decision Intelligence
            </div>
            <h2 className="font-editorial mt-3 text-3xl font-normal tracking-tight text-[#111111] sm:text-4xl">
              From Transaction Data to Better Retail Decisions.
            </h2>
            <p className="mt-3 max-w-2xl text-sm leading-relaxed text-[#77746F]">
              {dataset === 'novamart'
                ? 'Select an owner question below to inspect live insights from the NovaMart synthetic demo store—or step through the six-stage workflow.'
                : 'Select an executive question below to inspect live, audited evidence across 1,021,332 cleaned merchandise records—or step through the six-stage workflow.'}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-6 border-t border-[#E8E6E1] pt-6 lg:col-span-5 lg:border-l lg:border-t-0 lg:pl-8 lg:pt-0">
            <div>
              <div className="text-[10px] font-medium uppercase tracking-[0.15em] text-[#77746F]">
                Real Store Sales (After Returns)
              </div>
              <div className="font-display mt-2 text-3xl font-semibold tracking-tight text-[#111111] tabular-nums">
                {formatCompactGBP(overview.kpis.net_transaction_value)}
              </div>
              <div className="mt-1 text-[11px] text-[#77746F]">
                {formatNum(overview.kpis.invoice_count)} completed orders
              </div>
            </div>
            <div>
              <div className="text-[10px] font-medium uppercase tracking-[0.15em] text-[#77746F]">
                Data Health Score
              </div>
              <div className="font-display mt-2 text-3xl font-semibold tracking-tight text-[#111111] tabular-nums">
                {truth.data_quality.overall_score}
                <span className="text-base font-normal text-[#77746F]"> / 100</span>
              </div>
              <div className="mt-1 text-[11px] text-[#77746F]">
                {dataset === 'novamart' ? 'Cancelled orders excluded' : '34,335 duplicate rows removed'}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Owner Questions + Evidence Panel */}
      <section className="grid grid-cols-1 gap-8 lg:grid-cols-12">
        <div className="lg:col-span-5">
          <div className="mb-3 text-[11px] font-medium uppercase tracking-[0.16em] text-[#77746F]">
            Owner Questions
          </div>
          <div className="divide-y divide-[#E8E6E1] border-y border-[#E8E6E1] bg-white">
            {questions.map((q) => {
              const active = q.id === selectedQ;
              return (
                <button
                  key={q.id}
                  type="button"
                  onClick={() => setSelectedQ(q.id)}
                  className={`flex w-full items-start justify-between gap-4 border-l-2 p-4 text-left transition-colors ${
                    active
                      ? 'border-[#111111] bg-[#F5F4F0]/70'
                      : 'border-transparent hover:bg-[#F5F4F0]/40'
                  }`}
                >
                  <div className="flex items-start gap-3.5">
                    <span className="font-mono text-[11px] text-[#A69F92] pt-0.5">{q.num}</span>
                    <div>
                      <div className="text-[10px] font-medium uppercase tracking-[0.14em] text-[#77746F]">
                        {q.category}
                      </div>
                      <div className={`mt-1 text-xs leading-snug ${active ? 'font-semibold text-[#111111]' : 'font-medium text-[#242424]'}`}>
                        {q.label}
                      </div>
                    </div>
                  </div>
                  <ArrowRight className={`mt-1 h-3.5 w-3.5 shrink-0 transition-transform ${active ? 'translate-x-0.5 text-[#111111]' : 'text-[#A69F92]'}`} />
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-col justify-between border border-[#E8E6E1] bg-white p-7 lg:col-span-7">
          <div>
            <div className="flex items-center justify-between border-b border-[#E8E6E1] pb-4">
              <span className="text-[10px] font-medium uppercase tracking-[0.16em] text-[#77746F]">
                Evidence Briefing · {activeQ.num} / {activeQ.category}
              </span>
              <span className="font-mono text-[10px] text-[#77746F]">LIVE PARQUET QUERY</span>
            </div>

            <h3 className="font-display mt-5 text-xl font-semibold tracking-tight text-[#111111]">
              {activeQ.headline}
            </h3>

            {activeQ.metrics.length > 0 && (
              <div className="mt-5 grid grid-cols-3 gap-4 border-y border-[#E8E6E1] py-4">
                {activeQ.metrics.map((m) => (
                  <div key={m.label}>
                    <div className="text-[10px] uppercase tracking-[0.12em] text-[#77746F]">{m.label}</div>
                    <div className="font-mono mt-1 text-sm font-semibold text-[#111111] tabular-nums">{m.value}</div>
                  </div>
                ))}
              </div>
            )}

            <div className="mt-5 space-y-3 text-xs leading-relaxed text-[#242424]">
              <p>
                <span className="font-semibold text-[#111111]">Analytical Basis: </span>
                {activeQ.explanation}
              </p>
              <p>
                <span className="font-semibold text-[#111111]">Business Implication: </span>
                {activeQ.implication}
              </p>
              <p className="text-[#77746F]">
                <span className="font-medium text-[#242424]">Scope Limitation: </span>
                {activeQ.limitation}
              </p>
            </div>
          </div>

          <div className="mt-7 flex items-center justify-between border-t border-[#E8E6E1] pt-5">
            <span className="text-[11px] text-[#77746F]">Audited transaction evidence</span>
            <button
              type="button"
              onClick={() => onNavigate(activeQ.targetTab)}
              className="inline-flex items-center gap-2 bg-[#111111] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#242424]"
            >
              {activeQ.cta}
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </section>

      {/* Six-Stage Decision Workflow */}
      <section>
        <div className="mb-3 flex items-center justify-between">
          <span className="text-[11px] font-medium uppercase tracking-[0.16em] text-[#77746F]">
            Analytical Workflow
          </span>
          <button
            type="button"
            onClick={() => onNavigate('overview')}
            className="text-xs font-medium text-[#111111] underline-offset-4 hover:underline"
          >
            View Executive Overview →
          </button>
        </div>
        <div className="grid grid-cols-2 border border-[#E8E6E1] bg-white sm:grid-cols-3 lg:grid-cols-6 divide-y sm:divide-y-0 sm:divide-x divide-[#E8E6E1]">
          {workflowStages.map((s) => (
            <button
              key={s.step}
              type="button"
              onClick={() => onNavigate(s.tab)}
              className="group p-4 text-left transition-colors hover:bg-[#F5F4F0]"
            >
              <div className="font-mono text-[10px] text-[#A69F92]">{s.step}</div>
              <div className="mt-2 text-xs font-semibold text-[#111111]">{s.title}</div>
              <div className="font-mono mt-1 text-[11px] text-[#77746F]">{s.metric}</div>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
};
