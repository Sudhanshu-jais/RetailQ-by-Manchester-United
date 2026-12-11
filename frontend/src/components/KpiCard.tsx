import React from 'react';
import { HelpCircle } from 'lucide-react';

interface KpiCardProps {
  label: string;
  value: string;
  subtext?: string;
  unit?: string;
  definition?: string;
  tone?: 'default' | 'positive' | 'negative' | 'warning';
}

export const KpiCard: React.FC<KpiCardProps> = ({
  label,
  value,
  subtext,
  unit,
  definition,
  tone = 'default',
}) => {
  const toneClass =
    tone === 'positive'
      ? 'text-emerald-700'
      : tone === 'negative'
        ? 'text-rose-700'
        : tone === 'warning'
          ? 'text-amber-700'
          : 'text-slate-900';

  return (
    <div className="group relative rounded-xl border border-slate-200 bg-white p-4 shadow-xs transition-shadow hover:shadow-sm">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-slate-500">{label}</span>
        {definition && (
          <div className="relative flex items-center">
            <HelpCircle className="h-3.5 w-3.5 cursor-help text-slate-400 hover:text-indigo-600" />
            <div className="pointer-events-none absolute right-0 top-5 z-20 hidden w-64 rounded-lg border border-slate-200 bg-slate-900 p-2.5 text-[11px] leading-relaxed text-slate-100 shadow-lg group-hover:block">
              <div className="mb-0.5 font-semibold text-indigo-300">{unit || 'Metric'}</div>
              {definition}
            </div>
          </div>
        )}
      </div>
      <div className={`mt-2 text-2xl font-semibold tracking-tight tabular-nums ${toneClass}`}>
        {value}
      </div>
      {subtext && <div className="mt-1 text-[11px] text-slate-500">{subtext}</div>}
    </div>
  );
};
