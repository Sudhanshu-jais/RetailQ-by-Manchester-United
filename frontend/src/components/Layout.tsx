import React from 'react';
import {
  Activity,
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

const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'command', label: 'Decision Center', icon: Sparkles },
  { id: 'overview', label: 'Executive Overview', icon: BarChart3 },
  { id: 'truth', label: 'Truth Engine', icon: ShieldCheck },
  { id: 'investigate', label: 'Root Cause', icon: GitCompare },
  { id: 'basket', label: 'Market Basket', icon: Layers },
  { id: 'simulator', label: 'Decision Simulator', icon: Sliders },
  { id: 'signals', label: 'Silent Signals', icon: Activity },
  { id: 'customers', label: 'Customer Intel', icon: Users },
  { id: 'forecast', label: 'Forecast Lab', icon: TrendingUp },
  { id: 'reports', label: 'Executive Reports', icon: FileText },
];

export const Layout: React.FC<LayoutProps> = ({ activeTab, onSelectTab, dqScore, children }) => {
  const [mobileOpen, setMobileOpen] = React.useState(false);

  const navContent = (
    <div className="flex h-full flex-col justify-between bg-[#111111] px-4 py-6 text-[#A69F92]">
      <div>
        {/* Brand Header */}
        <div className="mb-8 flex items-center justify-between border-b border-white/10 pb-5 px-1">
          <div className="flex flex-col">
            <img
              src="/retailiq-logo.png"
              alt="RetailiQ"
              className="h-9 w-auto object-contain object-left invert contrast-200 mix-blend-screen select-none"
            />
            <span className="mt-1.5 text-[10px] font-medium uppercase tracking-[0.2em] text-[#77746F]">
              Decision Intelligence
            </span>
          </div>
          <button
            type="button"
            className="p-1 text-[#A69F92] hover:text-white lg:hidden"
            onClick={() => setMobileOpen(false)}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mb-2.5 px-2 text-[10px] font-medium uppercase tracking-[0.18em] text-[#77746F]">
          Intelligence Suite
        </div>
        <nav className="space-y-0.5">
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
                className={`flex w-full items-center gap-3 border-l-2 px-3 py-2 text-left text-[13px] transition-colors ${
                  active
                    ? 'border-white bg-white/[0.04] font-medium text-white'
                    : 'border-transparent text-[#A69F92] hover:bg-white/[0.02] hover:text-white'
                }`}
              >
                <Icon className={`h-3.5 w-3.5 shrink-0 ${active ? 'text-white' : 'text-[#77746F]'}`} />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      {/* Scope & Integrity Footer */}
      <div className="mt-6 border-t border-white/10 pt-4 text-[11px] text-[#77746F]">
        <div className="flex items-center justify-between">
          <span className="uppercase tracking-[0.12em] text-[10px]">Data Quality</span>
          <span className="font-mono text-xs text-white tabular-nums">
            {dqScore !== undefined ? `${dqScore}/100` : '—'}
          </span>
        </div>
        <p className="mt-2 leading-relaxed text-[10px] text-[#77746F]">
          UCI Online Retail II (2009–2011). Excludes COGS, inventory, and cash-flow records.
        </p>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[#F5F4F0] text-[#242424]">
      {/* Desktop Sidebar */}
      <aside className="hidden w-60 shrink-0 lg:block">
        <div className="sticky top-0 h-screen">{navContent}</div>
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="w-60 shrink-0">{navContent}</div>
          <div className="flex-1 bg-black/50" onClick={() => setMobileOpen(false)} />
        </div>
      )}

      {/* Main Workspace */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex items-center justify-between border-b border-[#E8E6E1] bg-white px-5 py-3.5 sm:px-8">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="border border-[#E8E6E1] p-1.5 text-[#242424] hover:bg-[#F5F4F0] lg:hidden"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div>
              <h1 className="font-display text-sm font-semibold tracking-tight text-[#111111] sm:text-base">
                {NAV_ITEMS.find((i) => i.id === activeTab)?.label}
              </h1>
            </div>
          </div>
          <div className="flex items-center gap-4 text-[11px] text-[#77746F]">
            <span className="hidden sm:inline">UCI Online Retail II · 2009–2011</span>
            <span className="border-l border-[#E8E6E1] pl-4 font-mono font-medium text-[#111111]">
              GBP (£)
            </span>
          </div>
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 px-5 py-7 sm:px-8 sm:py-8">{children}</main>
      </div>
    </div>
  );
};
