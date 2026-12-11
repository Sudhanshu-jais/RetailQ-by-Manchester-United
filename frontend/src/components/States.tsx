import React from 'react';
import { AlertCircle, Inbox } from 'lucide-react';

export const LoadingPanel: React.FC<{ label?: string }> = ({
  label = 'Reconciling analytical records...',
}) => (
  <div className="flex flex-col items-center justify-center border border-[#E8E6E1] bg-white p-14 text-center">
    <div className="h-5 w-5 animate-spin rounded-full border border-[#111111] border-t-transparent" />
    <p className="mt-3 text-xs font-medium tracking-wide text-[#77746F]">{label}</p>
  </div>
);

export const ErrorPanel: React.FC<{ message: string; onRetry?: () => void }> = ({
  message,
  onRetry,
}) => (
  <div className="flex items-start justify-between gap-4 border border-[#9E3B3B]/30 bg-white p-5 text-[#242424]">
    <div className="flex items-start gap-3">
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#9E3B3B]" />
      <div className="text-xs">
        <div className="font-semibold text-[#111111]">Unable to load analytical view</div>
        <div className="mt-0.5 text-[#77746F]">{message}</div>
      </div>
    </div>
    {onRetry && (
      <button
        type="button"
        onClick={onRetry}
        className="bg-[#111111] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#242424]"
      >
        Retry
      </button>
    )}
  </div>
);

export const EmptyPanel: React.FC<{ message?: string }> = ({
  message = 'No transactions match the selected scope. Adjust the date range or clear product and country filters.',
}) => (
  <div className="flex flex-col items-center justify-center border border-[#E8E6E1] bg-white p-14 text-center">
    <Inbox className="h-7 w-7 text-[#A69F92]" />
    <p className="mt-2.5 max-w-md text-xs text-[#77746F]">{message}</p>
  </div>
);
