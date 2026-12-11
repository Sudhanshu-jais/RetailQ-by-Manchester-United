import React from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  FileText,
  GitCompare,
  Layers,
  Menu,
  ShieldCheck,
  Sliders,
  Sparkles,
  TrendingUp,
  Users,
  X,
} from 'lucide-react';

export type NavTab =
  | 'command'
  | 'overview'
  | 'truth'
  | 'investigate'
  | 'basket'
  | 'simulator'
  | 'signals'
  | 'customers'
  | 'forecast'
  | 'reports';

interface LayoutProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  dqScore?: number;
  children: React.ReactNode;
}

const NAV_ITEMS: Array<{ id: NavTab; label: string; subtitle: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'command', label: 'Decision Center', subtitle: 'Guided workflow & Q&A', icon: Sparkles },
  { id: 'overview', label: 'Executive Overview', subtitle: 'KPIs & demand trends', icon: BarChart3 },
  { id: 'truth', label: 'Truth Engine', subtitle: 'Data quality & cleaning', icon: ShieldCheck },
  { id: 'investigate', label: 'Root Cause', subtitle: 'Period & driver attribution', icon: GitCompare },
  { id: 'basket', label: 'Market Basket', subtitle: 'Cross-sell & Lift rules', icon: Layers },
  { id: 'simulator', label: 'Decision Simulator', subtitle: 'What-if counterfactuals', icon: Sliders },
  { id: 'signals', label: 'Silent Signals', subtitle: 'Statistical anomalies', icon: Activity },
  { id: 'customers', label: 'Customer Intel', subtitle: 'RFM & cohort retention', icon: Users },
  { id: 'forecast', label: 'Forecast Lab', subtitle: 'Chronological validation', icon: TrendingUp },
  { id: 'reports', label: 'Executive Reports', subtitle: 'CSV & PDF exports', icon: FileText },
];

export const Layout: React.FC<LayoutProps> = ({ activeTab, onSelectTab, dqScore, children }) => {
  const [mobileOpen, setMobileOpen] = React.useState(false);

  const navContent = (
    <div className="flex h-full flex-col justify-between bg-[#0F172A] px-3 py-5 text-slate-200">
      <div>
        <div className="mb-6 flex items-center justify-between px-2.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-500 text-sm font-bold text-white shadow-sm">
              RQ
            </div>
            <div>
              <div className="text-sm font-bold tracking-tight text-white">RETAILIQ</div>
              <div className="text-[11px] text-slate-400">Decision Intelligence</div>
            </div>
          </div>
          <button
            type="button"
            className="rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-white lg:hidden"
            onClick={() => setMobileOpen(false)}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mb-2 px-2.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
          Workspace
        </div>
        <nav className="space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onSelectTab(item.id);
                  setMobileOpen(false);
                }}
                className={`flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left transition-colors ${
                  active
                    ? 'bg-indigo-600/20 text-white ring-1 ring-indigo-500/40'
                    : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
                }`}
              >
                <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-indigo-400' : 'text-slate-400'}`} />
                <div className="min-w-0">
                  <div className="truncate text-[13px] font-medium leading-tight">{item.label}</div>
                  <div className="truncate text-[10px] text-slate-400">{item.subtitle}</div>
                </div>
              </button>
            );
          })}
        </nav>
      </div>

      <div className="mt-6 space-y-2.5 rounded-lg border border-slate-800 bg-slate-900/80 p-3 text-[11px] text-slate-300">
        <div className="flex items-center justify-between">
          <span className="font-medium text-slate-400">Truth Engine Score</span>
          <span className="font-mono font-semibold text-emerald-400">
            {dqScore !== undefined ? `${dqScore}/100` : '—'}
          </span>
        </div>
        <div className="flex items-start gap-1.5 text-[10px] leading-relaxed text-slate-400">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
          <span>
            UCI Online Retail II (2009–2011). No COGS, inventory, or cash-flow data.
          </span>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[#F8FAFC] text-slate-900">
      {/* Desktop Sidebar */}
      <aside className="hidden w-60 shrink-0 lg:block">
        <div className="sticky top-0 h-screen">{navContent}</div>
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="w-64 shrink-0">{navContent}</div>
          <div className="flex-1 bg-slate-950/50" onClick={() => setMobileOpen(false)} />
        </div>
      )}

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex items-center justify-between border-b border-slate-200 bg-white/95 px-4 py-3 backdrop-blur sm:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="rounded-md border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50 lg:hidden"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div>
              <h1 className="text-sm font-semibold text-slate-900 sm:text-base">
                {NAV_ITEMS.find((i) => i.id === activeTab)?.label}
              </h1>
              <p className="hidden text-xs text-slate-500 sm:block">
                From Raw Transactions to Confident Business Decisions
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="hidden rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-600 sm:inline-flex">
              PS-08 · Online Retail II
            </span>
            <span className="rounded-full bg-indigo-50 px-2.5 py-1 text-[11px] font-semibold text-indigo-700">
              GBP (£)
            </span>
          </div>
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 p-4 sm:p-6">{children}</main>
      </div>
    </div>
  );
};
