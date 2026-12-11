import React, { useEffect, useState } from 'react';
import { Download, FileSpreadsheet, FileText } from 'lucide-react';
import { ErrorPanel, LoadingPanel } from '../components/States';
import { apiGet, formatGBP, formatNum } from '../lib/api';

interface ReportResponse {
  generated_at: string;
  title: string;
  business_question: string;
  executive_summary: string;
  key_findings: string[];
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
    verdict: string;
    models: Array<{ name: string; mae: number; rmse: number; mape_pct: number }>;
  };
  recommended_actions: string[];
  limitations: string[];
}

export const ReportsPage: React.FC = () => {
  const [question, setQuestion] = useState(
    'Why did net merchandise sales change between Sep–Nov 2010 and Sep–Nov 2011, and how do cleaning choices affect the answer?'
  );
  const [data, setData] = useState<ReportResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await apiGet<ReportResponse>('/api/reports', { question }));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to build report');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const exportUrl = (fmt: 'csv' | 'pdf') =>
    `/api/reports/export?format=${fmt}&question=${encodeURIComponent(question)}`;

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Executive Decision Report Builder</h2>
            <p className="text-xs text-slate-500">Generates a board-ready report with live evidence, Truth Engine audit, and scope limits</p>
          </div>
          <div className="flex items-center gap-2">
            <a
              href={exportUrl('csv')}
              download="retailiq_executive_report.csv"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600" />
              Export CSV
            </a>
            <a
              href={exportUrl('pdf')}
              download="retailiq_executive_report.pdf"
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-700"
            >
              <Download className="h-3.5 w-3.5" />
              Export PDF
            </a>
          </div>
        </div>

        <div className="flex gap-2">
          <input
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            className="flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-800 focus:border-indigo-500 focus:bg-white focus:outline-none"
          />
          <button
            type="button"
            onClick={load}
            className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800"
          >
            Refresh Report
          </button>
        </div>
      </div>

      {loading && <LoadingPanel label="Compiling evidence-based executive report..." />}
      {error && <ErrorPanel message={error} onRetry={load} />}

      {!loading && !error && data && (
        <div className="space-y-6 rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
          <div className="flex items-center justify-between border-b border-slate-200 pb-4">
            <div className="flex items-center gap-2">
              <FileText className="h-5 w-5 text-indigo-600" />
              <div>
                <h3 className="text-base font-bold text-slate-900">{data.title}</h3>
                <p className="text-xs text-slate-500">Generated {data.generated_at.slice(0, 19).replace('T', ' ')} UTC</p>
              </div>
            </div>
            <span className="rounded-full bg-emerald-50 px-3 py-1 font-mono text-xs font-semibold text-emerald-700">
              DQ Score: {data.data_cleaning_impact.dq_score}/100
            </span>
          </div>

          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500">Business Question</h4>
            <p className="mt-1 text-sm font-medium text-slate-900">{data.business_question}</p>
          </div>

          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500">Executive Summary</h4>
            <p className="mt-1 text-xs leading-relaxed text-slate-700">{data.executive_summary}</p>
          </div>

          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500">Key Findings</h4>
            <ul className="mt-2 space-y-1.5 text-xs text-slate-700">
              {data.key_findings.map((f, i) => (
                <li key={i}>• {f}</li>
              ))}
            </ul>
          </div>

          <div>
            <h4 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">Truth Engine Audit Summary</h4>
            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-[11px] text-slate-500">
                  <tr>
                    <th className="px-3 py-2">Rule</th>
                    <th className="px-3 py-2 text-right">Rows</th>
                    <th className="px-3 py-2 text-right">Value Impact</th>
                    <th className="px-3 py-2">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.data_cleaning_impact.steps.map((s) => (
                    <tr key={s.rule_id}>
                      <td className="px-3 py-2 font-mono text-[11px]">{s.rule_id}</td>
                      <td className="px-3 py-2 text-right font-mono">{formatNum(s.rows_affected)}</td>
                      <td className="px-3 py-2 text-right font-mono">{formatGBP(s.value_impact_gbp)}</td>
                      <td className="px-3 py-2 text-slate-600">{s.action}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="rounded-lg bg-slate-50 p-4">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-600">Recommended Next Actions</h4>
              <ul className="mt-2 space-y-1.5 text-xs text-slate-700">
                {data.recommended_actions.map((a, i) => (
                  <li key={i}>• {a}</li>
                ))}
              </ul>
            </div>
            <div className="rounded-lg bg-slate-50 p-4">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-600">Limitations &amp; Assumptions</h4>
              <ul className="mt-2 space-y-1.5 text-xs text-slate-700">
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
