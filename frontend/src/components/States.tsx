import React from 'react';
import { AlertCircle, Inbox } from 'lucide-react';

export const LoadingPanel: React.FC<{ label?: string }> = ({ label = 'Computing analytics from cleaned Parquet...' }) => (
  <div className="flex flex-col items-center justify-center rounded-xl border border-slate-200 bg-white p-12 text-center">
    <div className="h-7 w-7 animate-spin rounded-full border-2 border-indigo-600 border-t-transparent" />
    <p className="mt-3 text-sm font-medium text-slate-600">{label}</p>
  </div>
);

export const ErrorPanel: React.FC<{ message: string; onRetry?: () => void }> = ({ message, onRetry }) => (
  <div className="flex items-start justify-between gap-4 rounded-xl border border-rose-200 bg-rose-50 p-4 text-rose-900">
    <div className="flex items-start gap-2.5">
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
      <div className="text-sm">
        <div className="font-semibold">Unable to load analytical view</div>
        <div className="mt-0.5 text-xs text-rose-700">{message}</div>
      </div>
    </div>
    {onRetry && (
      <button
        type="button"
        onClick={onRetry}
        className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-700"
      >
        Retry
      </button>
    )}
  </div>
);

export const EmptyPanel: React.FC<{ message?: string }> = ({
  message = 'No transactions match the selected filters. Try widening the date range or resetting product/country filters.',
}) => (
  <div className="flex flex-col items-center justify-center rounded-xl border border-slate-200 bg-white p-12 text-center">
    <Inbox className="h-8 w-8 text-slate-300" />
    <p className="mt-2 max-w-md text-sm text-slate-500">{message}</p>
  </div>
);
