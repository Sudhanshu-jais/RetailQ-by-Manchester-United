import React, { useEffect, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import type { NavTab } from '../components/Layout';
import { ErrorPanel, LoadingPanel } from '../components/States';
import { apiGet, formatCompactGBP, formatGBP, formatNum } from '../lib/api';
import type { OverviewResponse, RootCauseResponse, TruthEngineResponse } from '../types/api';

interface CommandCenterProps {
  onNavigate: (tab: NavTab) => void;
}

type QuestionId = 'yoy_growth' | 'cleaning_illusion' | 'cross_sell' | 'vip_retention' | 'forecast_trust';

export const CommandCenterPage: React.FC<CommandCenterProps> = ({ onNavigate }) => {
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
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadAll = async () => {
    setLoading(true);
    setError(null);
    try {
      const [ov, tr, root, bs, fc] = await Promise.all([
        apiGet<OverviewResponse>('/api/overview'),
        apiGet<TruthEngineResponse>('/api/truth-engine'),
        apiGet<RootCauseResponse>('/api/root-cause'),
        apiGet<{ rules: Array<NonNullable<typeof basketTop>> }>('/api/basket', { top_n: 5 }),
        apiGet<{ verdict: string }>('/api/forecast'),
      ]);
      setOverview(ov);
      setTruth(tr);
      setRc(root);
      setBasketTop(bs.rules[0] || null);
      setForecastVerdict(fc.verdict);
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
      category: 'Root Cause',
      label: 'Why did Sep–Nov 2011 sales change versus 2010?',
      headline: `Net merchandise revenue ${rc.headline.direction} by ${formatGBP(rc.headline.net_delta_gbp)} (${rc.headline.net_delta_pct >= 0 ? '+' : ''}${rc.headline.net_delta_pct}%)`,
      metrics: [
        { label: 'Price Effect', value: `+${formatGBP(rc.decomposition.price_effect_gbp)}` },
        { label: 'Volume Effect', value: `+${formatGBP(rc.decomposition.volume_effect_gbp)}` },
        { label: 'Cancellation Shift', value: `+${formatGBP(rc.decomposition.cancellation_effect_gbp)}` },
      ],
      explanation:
        'Midpoint decomposition separates gross revenue changes into realized unit price versus unit quantity sold, adjusted for cancellation reversals.',
      implication:
        'Approximately 90% of the year-over-year gain came from stronger realized unit pricing rather than unit volume expansion.',
      limitation: 'Unit cost (COGS) is absent, so margin expansion cannot be inferred from realized price alone.',
      targetTab: 'investigate',
      cta: 'Open Root Cause Investigator',
    },
    {
      id: 'cleaning_illusion',
      num: '02',
      category: 'Truth Engine',
      label: 'Which top-selling products are actually illusions?',
      headline: 'SKU 23843 drops from £168,469.60 gross to £0.00 net after immediate cancellation',
      metrics: [
        { label: 'SKU 23843 Gross', value: '£168,469.60' },
        { label: 'SKU 23843 Net', value: '£0.00' },
        { label: 'Dec 2010 Overlap', value: '22,523 rows' },
      ],
      explanation:
        'Single-invoice bulk orders (581483 and 541431) were cancelled within 12–16 minutes. Additionally, both Excel worksheets overlap on 1–9 Dec 2010.',
      implication:
        'Ranking products on uncleaned gross sales misallocates purchasing attention toward items with zero or minimal net demand.',
      limitation: 'Data quality score (93.7/100) reflects structural completeness and validity, not external ledger accuracy.',
      targetTab: 'truth',
      cta: 'Inspect Truth Engine Audit',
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
        'Exact sparse co-occurrence across all 39,516 fulfilled invoices measures how frequently pairs appear together relative to independent chance.',
      implication:
        'High-lift product pairs provide immediate candidates for curated bundles and cart cross-sell placement.',
      limitation: 'Co-occurrence reflects historical basket composition without testing price elasticity.',
      targetTab: 'basket',
      cta: 'Open Market Basket Analysis',
    },
    {
      id: 'vip_retention',
      num: '04',
      category: 'Customer Intel',
      label: 'Which customers drive value, and what is missing?',
      headline: '72.35% repeat rate among identified buyers — 22.24% of lines lack CustomerID',
      metrics: [
        { label: 'Identified Buyers', value: '5,852' },
        { label: 'Top 10% Share', value: '63.28%' },
        { label: 'Unattributed Sales', value: '£2.57M' },
      ],
      explanation:
        'Guest checkouts lacking CustomerID (227,167 merchandise lines) are isolated rather than merged into a synthetic customer.',
      implication:
        'Revenue is highly concentrated in the top decile; retaining lapsed high-value accounts should precede broad acquisition.',
      limitation: 'Repeat-purchase and RFM metrics apply strictly to the 77.76% of lines with CustomerID.',
      targetTab: 'customers',
      cta: 'Open Customer Intelligence',
    },
    {
      id: 'forecast_trust',
      num: '05',
      category: 'Forecast Lab',
      label: 'Can we trust a complex ML forecast for next quarter?',
      headline: 'Manchester United (Random Forest) achieved £45,761.44 MAE, outperforming baselines',
      metrics: [
        { label: 'Random Forest MAE', value: '£45,761.44' },
        { label: '4-Week MA MAE', value: '£47,926.99' },
        { label: 'Holdout WAPE', value: '15.96%' },
      ],
      explanation: forecastVerdict,
      implication:
        'Trained strictly chronologically on 84 earlier weeks and evaluated on 12 later holdout weeks using 12 lagged, rolling, and calendar features.',
      limitation: 'Two years of history cannot capture multi-year macro shifts, and forecasts cannot prescribe reorder quantities without stock-on-hand.',
      targetTab: 'forecast',
      cta: 'Open Forecast Lab',
    },
  ];

  const activeQ = questions.find((q) => q.id === selectedQ) || questions[0];

  const workflowStages: Array<{ step: string; title: string; metric: string; tab: NavTab }> = [
    { step: '01', title: 'Truth Engine', metric: `${truth.data_quality.overall_score}/100 DQ`, tab: 'truth' },
    { step: '02', title: 'Root Cause', metric: `${rc.headline.net_delta_pct >= 0 ? '+' : ''}${rc.headline.net_delta_pct}% YoY`, tab: 'investigate' },
    { step: '03', title: 'Silent Signals', metric: '7 IF Anomalies', tab: 'signals' },
    { step: '04', title: 'Market Basket', metric: basketTop ? `${basketTop.lift}x Top Lift` : 'Bundles', tab: 'basket' },
    { step: '05', title: 'What-If Sim', metric: 'Counterfactuals', tab: 'simulator' },
    { step: '06', title: 'Board Report', metric: 'CSV & PDF', tab: 'reports' },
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
              Select an executive question below to inspect live, audited evidence across 1,021,332 cleaned merchandise records—or step through the six-stage intelligence workflow.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-6 border-t border-[#E8E6E1] pt-6 lg:col-span-5 lg:border-l lg:border-t-0 lg:pl-8 lg:pt-0">
            <div>
              <div className="text-[10px] font-medium uppercase tracking-[0.15em] text-[#77746F]">
                Clean Net Merchandise Sales
              </div>
              <div className="font-display mt-2 text-3xl font-semibold tracking-tight text-[#111111] tabular-nums">
                {formatCompactGBP(overview.kpis.net_transaction_value)}
              </div>
              <div className="mt-1 text-[11px] text-[#77746F]">
                {formatNum(overview.kpis.invoice_count)} fulfilled invoices
              </div>
            </div>
            <div>
              <div className="text-[10px] font-medium uppercase tracking-[0.15em] text-[#77746F]">
                Data Quality Score
              </div>
              <div className="font-display mt-2 text-3xl font-semibold tracking-tight text-[#111111] tabular-nums">
                {truth.data_quality.overall_score}
                <span className="text-base font-normal text-[#77746F]"> / 100</span>
              </div>
              <div className="mt-1 text-[11px] text-[#77746F]">
                34,335 duplicates removed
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
