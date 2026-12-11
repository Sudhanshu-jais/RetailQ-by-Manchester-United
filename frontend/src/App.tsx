import { useEffect, useState } from 'react';
import { Layout, type NavTab } from './components/Layout';
import { RetailChatbot } from './components/RetailChatbot';
import { apiGet, getAuthToken, integrationGet, setApiDataset, type DatasetMode } from './lib/api';
import { BasketPage } from './pages/BasketPage';
import { CommandCenterPage } from './pages/CommandCenterPage';
import { CustomersPage } from './pages/CustomersPage';
import { ForecastPage } from './pages/ForecastPage';
import { OverviewPage } from './pages/OverviewPage';
import { ReportsPage } from './pages/ReportsPage';
import { RootCausePage } from './pages/RootCausePage';
import { SignalsPage } from './pages/SignalsPage';
import { SimulatorPage } from './pages/SimulatorPage';
import { StoreConnectionsPage, type ConnectedStoreSummary } from './pages/StoreConnectionsPage';
import { TruthEnginePage } from './pages/TruthEnginePage';
import type { FilterOptions, TruthEngineResponse } from './types/api';

export function App() {
  const [dataset, setDataset] = useState<DatasetMode>('novamart');
  const [activeTab, setActiveTab] = useState<NavTab>('command');
  const [filters, setFilters] = useState<FilterOptions | null>(null);
  const [dqScore, setDqScore] = useState<number | undefined>(undefined);
  const [investigateSku, setInvestigateSku] = useState<string | undefined>(undefined);
  const [liveStores, setLiveStores] = useState<ConnectedStoreSummary[]>([]);
  const [liveRefreshTick, setLiveRefreshTick] = useState(0);

  useEffect(() => {
    if (!getAuthToken()) return;
    void integrationGet<{ stores: ConnectedStoreSummary[] }>('/api/integrations/stores')
      .then((res) => setLiveStores(res.stores))
      .catch(() => {});
  }, []);

  useEffect(() => {
    setApiDataset(dataset);
    setInvestigateSku(undefined);
    void apiGet<FilterOptions>('/api/filters').then(setFilters).catch(() => {});
    void apiGet<TruthEngineResponse>('/api/truth-engine')
      .then((res) => setDqScore(res.data_quality.overall_score))
      .catch(() => {});
  }, [dataset, liveRefreshTick]);

  // Auto-refresh live store views when new synchronized data arrives
  useEffect(() => {
    if (!dataset.startsWith('live:')) return;
    const id = setInterval(() => {
      setLiveRefreshTick((t) => t + 1);
    }, 30000);
    return () => clearInterval(id);
  }, [dataset]);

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
    <Layout
      activeTab={activeTab}
      onSelectTab={setActiveTab}
      dataset={dataset}
      onSelectDataset={setDataset}
      liveStores={liveStores}
      dqScore={dqScore}
    >
      <div key={`${dataset}-${liveRefreshTick}`}>
        {activeTab === 'command' && <CommandCenterPage dataset={dataset} onNavigate={setActiveTab} />}
        {activeTab === 'overview' && (
          <OverviewPage
            dataset={dataset}
            filters={filters}
            onNavigateTruth={() => setActiveTab('truth')}
            onInvestigateProduct={handleInvestigateProduct}
          />
        )}
        {activeTab === 'truth' && <TruthEnginePage />}
        {activeTab === 'investigate' && <RootCausePage dataset={dataset} filters={filters} initialStockCode={investigateSku} />}
        {activeTab === 'basket' && <BasketPage />}
        {activeTab === 'simulator' && <SimulatorPage filters={filters} />}
        {activeTab === 'signals' && <SignalsPage />}
        {activeTab === 'customers' && <CustomersPage filters={filters} />}
        {activeTab === 'forecast' && <ForecastPage dataset={dataset} />}
        {activeTab === 'reports' && <ReportsPage dataset={dataset} filters={filters} />}
        {activeTab === 'connections' && (
          <StoreConnectionsPage
            onSelectDataset={setDataset}
            onOpenOverview={() => setActiveTab('overview')}
            onStoresChanged={setLiveStores}
          />
        )}
      </div>
      <RetailChatbot onRedirect={handleChatRedirect} />
    </Layout>
  );
}

export default App;
