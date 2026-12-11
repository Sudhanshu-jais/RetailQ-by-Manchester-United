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
      ? 'text-[#2E6F5E]'
      : tone === 'negative'
        ? 'text-[#9E3B3B]'
        : tone === 'warning'
          ? 'text-[#8A6D3B]'
          : 'text-[#111111]';

  return (
    <div className="group relative border border-[#E8E6E1] bg-white p-5 transition-colors hover:border-[#A69F92]">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium uppercase tracking-[0.1em] text-[#77746F]">
          {label}
        </span>
        {definition && (
          <div className="relative flex items-center">
            <HelpCircle className="h-3.5 w-3.5 cursor-help text-[#A69F92] hover:text-[#111111]" />
            <div className="pointer-events-none absolute right-0 top-5 z-20 hidden w-64 border border-[#242424] bg-[#111111] p-3 text-[11px] leading-relaxed text-[#F5F4F0] group-hover:block">
              <div className="mb-1 font-mono text-[10px] uppercase tracking-wider text-[#A69F92]">
                {unit || 'Metric Definition'}
              </div>
              {definition}
            </div>
          </div>
        )}
      </div>
      <div className={`font-display mt-3 text-2xl font-semibold tracking-tight tabular-nums ${toneClass}`}>
        {value}
      </div>
      {subtext && <div className="mt-1.5 text-[11px] text-[#77746F]">{subtext}</div>}
    </div>
  );
};
