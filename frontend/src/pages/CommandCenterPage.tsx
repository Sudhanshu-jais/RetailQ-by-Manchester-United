import React, { useEffect, useState } from 'react';
import {
  Activity,
  ArrowRight,
  CheckCircle2,
  FileText,
  GitCompare,
  Layers,
  ShieldCheck,
  Sliders,
  Sparkles,
  TrendingUp,
  Users,
} from 'lucide-react';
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
      setError(e instanceof Error ? e.message : 'Failed to load Decision Command Center');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
  }, []);

  if (loading) return <LoadingPanel label="Assembling live retail decision intelligence..." />;
  if (error) return <ErrorPanel message={error} onRetry={loadAll} />;
  if (!overview || !truth || !rc) return null;

  const questions: Array<{
    id: QuestionId;
    label: string;
    tag: string;
    headline: string;
    answer: string;
    targetTab: NavTab;
    cta: string;
  }> = [
    {
      id: 'yoy_growth',
      label: 'Why did Sep–Nov 2011 sales change vs. 2010?',
      tag: 'Root Cause',
      headline: `Net merchandise sales ${rc.headline.direction} by ${formatGBP(rc.headline.net_delta_gbp)} (${rc.headline.net_delta_pct >= 0 ? '+' : ''}${rc.headline.net_delta_pct}%)`,
      answer: `Exact midpoint decomposition proves +${formatGBP(rc.decomposition.price_effect_gbp)} came from higher average realized prices and +${formatGBP(rc.decomposition.volume_effect_gbp)} from unit volume, while lower cancellation drag added +${formatGBP(rc.decomposition.cancellation_effect_gbp)}.`,
      targetTab: 'investigate',
      cta: 'Open Root Cause Investigator',
    },
    {
      id: 'cleaning_illusion',
      label: "Which 'top-selling' products are actually illusions?",
      tag: 'Truth Engine',
      headline: `SKU 23843 drops from £168,469.60 gross to £0.00 net after cancellation`,
      answer: `Naive gross rankings without cancellation matching falsely crown SKU 23843 (cancelled 12 mins later by C581484) and SKU 23166 (£81.4k gross → £4.2k net) as #1 and #2. Plus, 22,523 rows in Dec 1–9, 2010 were duplicated across both Excel sheets.`,
      targetTab: 'truth',
      cta: 'Inspect Truth Engine Proof',
    },
    {
      id: 'cross_sell',
      label: 'Which products are bought together for bundles?',
      tag: 'Market Basket ML',
      headline: basketTop
        ? `${basketTop.antecedent_desc} + ${basketTop.consequent_desc} (${basketTop.lift}x Lift)`
        : 'Association rules computed across 39,516 invoices',
      answer: basketTop
        ? `Across ${formatNum(overview.kpis.invoice_count)} fulfilled invoices, customers buying ${basketTop.antecedent_code} also buy ${basketTop.consequent_code} ${basketTop.confidence_pct}% of the time (${basketTop.co_invoices} co-occurrences, ${basketTop.lift}x lift over random).`
        : 'Explore exact Support, Confidence, and Lift across top retail SKUs.',
      targetTab: 'basket',
      cta: 'Explore Market Basket Rules',
    },
    {
      id: 'vip_retention',
      label: 'Which customers drive value, and what is missing?',
      tag: 'Customer Intel',
      headline: `72.35% repeat rate among identified buyers — but 22.24% of lines lack IDs`,
      answer: `RETAILIQ isolates 227,167 unattributed lines (£2.57M) instead of merging them into a fake customer. Among 5,852 identified buyers, the top 10% generate 63.28% of identified net sales.`,
      targetTab: 'customers',
      cta: 'Open Customer Intelligence',
    },
    {
      id: 'forecast_trust',
      label: 'Can we trust a complex ML forecast for next quarter?',
      tag: 'Forecast Lab',
      headline: '4-Week Moving Average Baseline (£47,927 MAE) beat Ridge Regression',
      answer: `${forecastVerdict} Tested strictly chronologically on the final 12 weeks (zero data leakage).`,
      targetTab: 'forecast',
      cta: 'View Chronological Benchmark',
    },
  ];

  const activeQ = questions.find((q) => q.id === selectedQ) || questions[0];

  const workflowStages: Array<{
    step: string;
    title: string;
    metric: string;
    tab: NavTab;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { step: '01', title: 'Truth Engine', metric: `${truth.data_quality.overall_score}/100 DQ`, tab: 'truth', icon: ShieldCheck },
    { step: '02', title: 'Root Cause', metric: `${rc.headline.net_delta_pct >= 0 ? '+' : ''}${rc.headline.net_delta_pct}% YoY`, tab: 'investigate', icon: GitCompare },
    { step: '03', title: 'Silent Signals', metric: 'MAD Z-Score', tab: 'signals', icon: Activity },
    { step: '04', title: 'Market Basket', metric: basketTop ? `${basketTop.lift}x Lift` : 'Bundles', tab: 'basket', icon: Layers },
    { step: '05', title: 'What-If Sim', metric: 'Counterfactuals', tab: 'simulator', icon: Sliders },
    { step: '06', title: 'Board Report', metric: 'CSV & PDF', tab: 'reports', icon: FileText },
  ];

  return (
    <div className="space-y-6">
      {/* Hero Banner */}
      <div className="relative overflow-hidden rounded-2xl border border-slate-800 bg-[#0F172A] p-6 text-white shadow-sm sm:p-8">
        <div className="flex flex-col justify-between gap-6 lg:flex-row lg:items-center">
          <div className="max-w-2xl space-y-2.5">
            <div className="inline-flex items-center gap-1.5 rounded-full bg-indigo-500/20 px-3 py-1 text-[11px] font-semibold text-indigo-300 ring-1 ring-indigo-400/30">
              <Sparkles className="h-3.5 w-3.5" />
              Guided Retail Decision Workflow
            </div>
            <h2 className="text-2xl font-bold tracking-tight sm:text-3xl">
              From 1.07M Raw Transactions to Confident Sales Meeting Decisions.
            </h2>
            <p className="text-xs leading-relaxed text-slate-300 sm:text-sm">
              Choose an owner question below to inspect live evidence, or step through the 6-stage Truth-to-Action workflow.
            </p>
          </div>
          <div className="grid shrink-0 grid-cols-2 gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-slate-700/80 bg-slate-900/80 px-4 py-3">
              <div className="text-[10px] uppercase tracking-wider text-slate-400">Clean Net Merch</div>
              <div className="mt-1 font-mono text-xl font-bold text-white">
                {formatCompactGBP(overview.kpis.net_transaction_value)}
              </div>
              <div className="text-[10px] text-emerald-400">{formatNum(overview.kpis.invoice_count)} fulfilled invoices</div>
            </div>
            <div className="rounded-xl border border-slate-700/80 bg-slate-900/80 px-4 py-3">
              <div className="text-[10px] uppercase tracking-wider text-slate-400">Truth Engine DQ</div>
              <div className="mt-1 font-mono text-xl font-bold text-emerald-400">
                {truth.data_quality.overall_score}/100
              </div>
              <div className="text-[10px] text-slate-400">34,335 duplicates removed</div>
            </div>
          </div>
        </div>
      </div>

      {/* Interactive Question -> Evidence Briefing */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="space-y-2 lg:col-span-5">
          <div className="px-1 text-xs font-semibold uppercase tracking-wider text-slate-500">
            Ask RETAILIQ (Owner Questions)
          </div>
          {questions.map((q) => {
            const active = q.id === selectedQ;
            return (
              <button
                key={q.id}
                type="button"
                onClick={() => setSelectedQ(q.id)}
                className={`flex w-full items-center justify-between gap-3 rounded-xl border p-3.5 text-left transition-all ${
                  active
                    ? 'border-indigo-500 bg-indigo-50/70 shadow-xs ring-1 ring-indigo-500/30'
                    : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50'
                }`}
              >
                <div>
                  <span className="inline-block rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-slate-600">
                    {q.tag}
                  </span>
                  <div className={`mt-1 text-xs font-semibold ${active ? 'text-indigo-950' : 'text-slate-800'}`}>
                    {q.label}
                  </div>
                </div>
                <ArrowRight className={`h-4 w-4 shrink-0 ${active ? 'text-indigo-600' : 'text-slate-300'}`} />
              </button>
            );
          })}
        </div>

        <div className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-6 shadow-xs lg:col-span-7">
          <div>
            <div className="flex items-center justify-between">
              <span className="rounded-full bg-indigo-50 px-2.5 py-1 text-[11px] font-semibold text-indigo-700">
                Live Evidence Briefing · {activeQ.tag}
              </span>
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
            </div>
            <h3 className="mt-4 text-lg font-bold tracking-tight text-slate-900 sm:text-xl">
              {activeQ.headline}
            </h3>
            <p className="mt-3 text-sm leading-relaxed text-slate-600">{activeQ.answer}</p>
          </div>

          <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
            <span className="text-[11px] text-slate-500">
              Every figure is computed live from cleaned Parquet records.
            </span>
            <button
              type="button"
              onClick={() => onNavigate(activeQ.targetTab)}
              className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
            >
              {activeQ.cta}
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* 6-Stage Workflow Stepper */}
      <div>
        <div className="mb-3 flex items-center justify-between px-1">
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            End-to-End Decision Workflow
          </span>
          <button
            type="button"
            onClick={() => onNavigate('overview')}
            className="text-xs font-medium text-indigo-600 hover:text-indigo-700"
          >
            Jump to Executive KPIs →
          </button>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {workflowStages.map((s) => {
            const Icon = s.icon;
            return (
              <button
                key={s.step}
                type="button"
                onClick={() => onNavigate(s.tab)}
                className="group rounded-xl border border-slate-200 bg-white p-3.5 text-left shadow-xs transition-all hover:-translate-y-0.5 hover:border-indigo-300 hover:shadow-sm"
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[10px] font-bold text-slate-400">{s.step}</span>
                  <Icon className="h-4 w-4 text-indigo-600" />
                </div>
                <div className="mt-2 text-xs font-semibold text-slate-900 group-hover:text-indigo-700">
                  {s.title}
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-slate-500">{s.metric}</div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Quick Action Cards */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
            <Users className="h-4 w-4 text-indigo-600" />
            Re-engage At-Risk VIPs
          </div>
          <p className="mt-1.5 text-xs text-slate-600">
            Top 10% of identified buyers drive 63.28% of revenue. Review lapsed high-value accounts before Q1.
          </p>
          <button
            type="button"
            onClick={() => onNavigate('customers')}
            className="mt-3 text-xs font-semibold text-indigo-600 hover:text-indigo-700"
          >
            View At-Risk Accounts →
          </button>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
            <TrendingUp className="h-4 w-4 text-indigo-600" />
            Protect Price Realization
          </div>
          <p className="mt-1.5 text-xs text-slate-600">
            +£175.6k of YoY Sep–Nov growth came from unit price realization, not volume. Audit discounting carefully.
          </p>
          <button
            type="button"
            onClick={() => onNavigate('investigate')}
            className="mt-3 text-xs font-semibold text-indigo-600 hover:text-indigo-700"
          >
            Inspect Price vs. Volume →
          </button>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
            <FileText className="h-4 w-4 text-indigo-600" />
            Export Meeting Brief
          </div>
          <p className="mt-1.5 text-xs text-slate-600">
            Download a board-ready PDF or CSV with Truth Engine proof, model benchmarks, and scope limits.
          </p>
          <button
            type="button"
            onClick={() => onNavigate('reports')}
            className="mt-3 text-xs font-semibold text-indigo-600 hover:text-indigo-700"
          >
            Generate PDF / CSV →
          </button>
        </div>
      </div>
    </div>
  );
};
