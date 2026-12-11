import { useEffect, useState } from 'react';
import { Layout, type NavTab } from './components/Layout';
import { RetailChatbot } from './components/RetailChatbot';
import { apiGet } from './lib/api';
import { BasketPage } from './pages/BasketPage';
import { CommandCenterPage } from './pages/CommandCenterPage';
import { CustomersPage } from './pages/CustomersPage';
import { ForecastPage } from './pages/ForecastPage';
import { OverviewPage } from './pages/OverviewPage';
import { ReportsPage } from './pages/ReportsPage';
import { RootCausePage } from './pages/RootCausePage';
import { SignalsPage } from './pages/SignalsPage';
import { SimulatorPage } from './pages/SimulatorPage';
import { TruthEnginePage } from './pages/TruthEnginePage';
import type { FilterOptions, TruthEngineResponse } from './types/api';

export function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('command');
  const [filters, setFilters] = useState<FilterOptions | null>(null);
  const [dqScore, setDqScore] = useState<number | undefined>(undefined);
  const [investigateSku, setInvestigateSku] = useState<string | undefined>(undefined);

  useEffect(() => {
    void apiGet<FilterOptions>('/api/filters').then(setFilters).catch(() => {});
    void apiGet<TruthEngineResponse>('/api/truth-engine')
      .then((res) => setDqScore(res.data_quality.overall_score))
      .catch(() => {});
  }, []);

  const handleInvestigateProduct = (stockCode: string) => {
    setInvestigateSku(stockCode);
    setActiveTab('investigate');
  };

  const handleChatRedirect = (tab: NavTab, stockCode?: string) => {
    if (stockCode) {
      setInvestigateSku(stockCode);
    }
    setActiveTab(tab);
  };

  return (
    <Layout activeTab={activeTab} onSelectTab={setActiveTab} dqScore={dqScore}>
      {activeTab === 'command' && <CommandCenterPage onNavigate={setActiveTab} />}
      {activeTab === 'overview' && (
        <OverviewPage
          filters={filters}
          onNavigateTruth={() => setActiveTab('truth')}
          onInvestigateProduct={handleInvestigateProduct}
        />
      )}
      {activeTab === 'truth' && <TruthEnginePage />}
      {activeTab === 'investigate' && <RootCausePage filters={filters} initialStockCode={investigateSku} />}
      {activeTab === 'basket' && <BasketPage />}
      {activeTab === 'simulator' && <SimulatorPage filters={filters} />}
      {activeTab === 'signals' && <SignalsPage />}
      {activeTab === 'customers' && <CustomersPage filters={filters} />}
      {activeTab === 'forecast' && <ForecastPage />}
      {activeTab === 'reports' && <ReportsPage filters={filters} />}
      <RetailChatbot onRedirect={handleChatRedirect} />
    </Layout>
  );
}

export default App;
