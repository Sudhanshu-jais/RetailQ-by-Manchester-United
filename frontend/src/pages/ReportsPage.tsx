import React, { useEffect, useState } from 'react';
import { Download, FileSpreadsheet } from 'lucide-react';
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
    <div className="space-y-8">
      <div className="border border-[#E8E6E1] bg-white p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-sm font-semibold text-[#111111]">Executive Decision Report Builder</h2>
            <p className="text-xs text-[#77746F]">Generates an audited report with live evidence, Truth Engine ledger, and scope limits</p>
          </div>
          <div className="flex items-center gap-2.5">
            <a
              href={exportUrl('csv')}
              download="retailiq_executive_report.csv"
              className="inline-flex items-center gap-1.5 border border-[#E8E6E1] bg-white px-3.5 py-2 text-xs font-medium text-[#111111] hover:border-[#111111]"
            >
              <FileSpreadsheet className="h-3.5 w-3.5 text-[#242424]" />
              Export CSV
            </a>
            <a
              href={exportUrl('pdf')}
              download="retailiq_executive_report.pdf"
              className="inline-flex items-center gap-1.5 bg-[#111111] px-4 py-2 text-xs font-medium text-white hover:bg-[#242424]"
            >
              <Download className="h-3.5 w-3.5" />
              Export PDF
            </a>
          </div>
        </div>

        <div className="flex gap-2.5">
          <input
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            className="flex-1 border border-[#E8E6E1] bg-[#F5F4F0] px-3 py-2 text-xs text-[#111111] focus:border-[#111111] focus:bg-white focus:outline-none"
          />
          <button
            type="button"
            onClick={load}
            className="border border-[#111111] bg-[#111111] px-4 py-2 text-xs font-medium text-white hover:bg-[#242424]"
          >
            Refresh Preview
          </button>
        </div>
      </div>

      {loading && <LoadingPanel label="Compiling audited executive report..." />}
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
                Generated {data.generated_at.slice(0, 19).replace('T', ' ')} UTC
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
