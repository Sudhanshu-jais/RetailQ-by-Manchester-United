import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  CheckCircle2,
  Link2,
  Lock,
  LogOut,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Store,
  Unplug,
} from 'lucide-react';
import {
  formatDateReadable,
  formatGBP,
  formatNum,
  getAuthToken,
  integrationGet,
  integrationPost,
  setAuthToken,
  type DatasetMode,
} from '../lib/api';

export interface ConnectedStoreSummary {
  id: string;
  store_name: string;
  platform: 'shopify' | 'woocommerce' | 'custom';
  store_url: string;
  status: 'connected' | 'syncing' | 'error' | 'disconnected';
  sync_mode: 'webhook' | 'polling' | 'hybrid';
  sync_interval_minutes: number;
  last_sync_at: string | null;
  last_sync_status: string | null;
  last_error: string | null;
  imported_orders_count: number;
  imported_products_count: number;
  imported_customers_count: number;
  webhook_url: string;
  created_at: string;
}

interface TenantInfo {
  tenant_id: string;
  business_name: string;
  email: string;
}

interface StoreDetailResponse {
  store: ConnectedStoreSummary;
  sync_jobs: Array<{
    id: string;
    job_type: string;
    status: string;
    processed_pages: number;
    total_pages: number;
    records_imported: number;
    error_message: string | null;
    created_at: string;
    completed_at: string | null;
  }>;
  webhook_events: Array<{
    id: string;
    event_id: string;
    topic: string;
    status: string;
    attempts: number;
    error_message: string | null;
    received_at: string;
  }>;
  ml_model: {
    model_version: number;
    trained_at: string;
    training_orders_count: number;
  } | null;
}

interface LiveOrderRow {
  source_order_id: string;
  order_number: string;
  customer_name: string;
  order_date: string;
  order_status: string;
  payment_method: string;
  gross_amount: number;
  discount_amount: number;
  refunded_amount: number;
  net_amount: number;
}

interface Props {
  onSelectDataset: (ds: DatasetMode) => void;
  onOpenOverview: () => void;
  onStoresChanged: (stores: ConnectedStoreSummary[]) => void;
}

export const StoreConnectionsPage: React.FC<Props> = ({
  onSelectDataset,
  onOpenOverview,
  onStoresChanged,
}) => {
  const [tenant, setTenant] = useState<TenantInfo | null>(null);
  const [authMode, setAuthMode] = useState<'login' | 'register'>('register');
  const [businessName, setBusinessName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(false);

  const [stores, setStores] = useState<ConnectedStoreSummary[]>([]);
  const [selectedStoreId, setSelectedStoreId] = useState<string | null>(null);
  const [detail, setDetail] = useState<StoreDetailResponse | null>(null);
  const [recentOrders, setRecentOrders] = useState<LiveOrderRow[]>([]);
  const [showConnectForm, setShowConnectForm] = useState(false);

  // Connect Store Form State
  const [platform, setPlatform] = useState<'shopify' | 'woocommerce' | 'custom'>('shopify');
  const [storeName, setStoreName] = useState('');
  const [storeUrl, setStoreUrl] = useState('');
  const [credPrimary, setCredPrimary] = useState('');
  const [credSecondary, setCredSecondary] = useState('');
  const [webhookSecret, setWebhookSecret] = useState('');
  const [syncMode, setSyncMode] = useState<'hybrid' | 'webhook' | 'polling'>('hybrid');
  const [dateFrom, setDateFrom] = useState('2025-01-01');
  const [dateTo, setDateTo] = useState('2025-12-31');
  const [verifyRemote, setVerifyRemote] = useState(false);
  const [autoImport, setAutoImport] = useState(true);
  const [connectResult, setConnectResult] = useState<{ webhookUrl: string; secretOnce: string } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadStores = useCallback(async () => {
    if (!getAuthToken()) return;
    try {
      const me = await integrationGet<{ tenant: TenantInfo }>('/api/auth/me');
      setTenant(me.tenant);
      const res = await integrationGet<{ stores: ConnectedStoreSummary[] }>('/api/integrations/stores');
      setStores(res.stores);
      onStoresChanged(res.stores);
      if (res.stores.length > 0 && !selectedStoreId) {
        setSelectedStoreId(res.stores[0].id);
      }
    } catch {
      setAuthToken(null);
      setTenant(null);
      setStores([]);
      onStoresChanged([]);
    }
  }, [onStoresChanged, selectedStoreId]);

  const loadStoreDetail = useCallback(async (sid: string) => {
    try {
      const [d, o] = await Promise.all([
        integrationGet<StoreDetailResponse>(`/api/integrations/stores/${sid}`),
        integrationGet<{ orders: LiveOrderRow[] }>(`/api/integrations/stores/${sid}/orders?limit=12`),
      ]);
      setDetail(d);
      setRecentOrders(o.orders);
    } catch {
      // ignore transient poll errors
    }
  }, []);

  useEffect(() => {
    void loadStores();
  }, [loadStores]);

  useEffect(() => {
    if (selectedStoreId && tenant) {
      void loadStoreDetail(selectedStoreId);
    }
  }, [selectedStoreId, tenant, loadStoreDetail]);

  // Auto-refresh while syncing
  useEffect(() => {
    if (!tenant || !selectedStoreId) return;
    const isSyncing =
      detail?.store.status === 'syncing' ||
      detail?.sync_jobs.some((j) => j.status === 'queued' || j.status === 'running');
    if (!isSyncing) return;
    const id = setInterval(() => {
      void loadStores();
      void loadStoreDetail(selectedStoreId);
    }, 4000);
    return () => clearInterval(id);
  }, [tenant, selectedStoreId, detail, loadStores, loadStoreDetail]);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthLoading(true);
    try {
      const endpoint = authMode === 'register' ? '/api/auth/register' : '/api/auth/login';
      const body =
        authMode === 'register'
          ? { business_name: businessName, email, password }
          : { email, password };
      const res = await integrationPost<{ token: string; tenant: TenantInfo }>(endpoint, body);
      setAuthToken(res.token);
      setTenant(res.tenant);
      await loadStores();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleLogout = () => {
    setAuthToken(null);
    setTenant(null);
    setStores([]);
    setDetail(null);
    onStoresChanged([]);
    onSelectDataset('novamart');
  };

  const handleConnectStore = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    setConnectResult(null);
    setBusy(true);
    try {
      const credentials =
        platform === 'shopify'
          ? { access_token: credPrimary }
          : platform === 'woocommerce'
          ? { consumer_key: credPrimary, consumer_secret: credSecondary }
          : { api_key: credPrimary };

      const res = await integrationPost<{
        store: ConnectedStoreSummary;
        webhook_secret_once: string;
      }>('/api/integrations/stores', {
        store_name: storeName,
        platform,
        store_url: storeUrl,
        credentials,
        webhook_secret: webhookSecret || undefined,
        sync_mode: syncMode,
        sync_interval_minutes: 15,
        date_from: dateFrom,
        date_to: dateTo,
        verify_remote: verifyRemote,
        auto_import: autoImport,
      });

      setConnectResult({
        webhookUrl: res.store.webhook_url,
        secretOnce: res.webhook_secret_once,
      });
      setShowConnectForm(false);
      setStoreName('');
      setStoreUrl('');
      setCredPrimary('');
      setCredSecondary('');
      setWebhookSecret('');
      await loadStores();
      setSelectedStoreId(res.store.id);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to connect store');
    } finally {
      setBusy(false);
    }
  };

  const handleTriggerSync = async (storeId: string, jobType: 'incremental_sync' | 'historical_import') => {
    setActionError(null);
    try {
      await integrationPost(`/api/integrations/stores/${storeId}/sync`, {
        job_type: jobType,
        date_from: jobType === 'historical_import' ? dateFrom : undefined,
        date_to: jobType === 'historical_import' ? dateTo : undefined,
      });
      await loadStores();
      await loadStoreDetail(storeId);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Sync failed to start');
    }
  };

  const handleDisconnect = async (storeId: string) => {
    setActionError(null);
    try {
      await integrationPost(`/api/integrations/stores/${storeId}/disconnect`, { purge_data: false });
      await loadStores();
      await loadStoreDetail(storeId);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Disconnect failed');
    }
  };

  const handleReplayEvent = async (storeId: string, eventId: string) => {
    setActionError(null);
    try {
      await integrationPost(`/api/integrations/stores/${storeId}/events/${eventId}/replay`, {});
      await loadStoreDetail(storeId);
      await loadStores();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Replay failed');
    }
  };

  if (!tenant) {
    return (
      <div className="mx-auto max-w-2xl space-y-6">
        <div className="border border-[#E8E6E1] bg-white p-8">
          <div className="flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.14em] text-[#77746F]">
            <Lock className="h-3.5 w-3.5 text-[#111111]" />
            Multi-Tenant Business Workspace
          </div>
          <h2 className="mt-2 font-display text-2xl font-semibold tracking-tight text-[#111111]">
            Connect Your Live Online Store
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-[#77746F]">
            Sign in or create a private business workspace to connect Shopify, WooCommerce, or a custom store. Each
            business workspace is strictly isolated — your orders, customer records, credentials, and ML models are
            never shared.
          </p>

          <div className="mt-6 flex border-b border-[#E8E6E1]">
            <button
              type="button"
              onClick={() => setAuthMode('register')}
              className={`border-b-2 px-4 py-2 text-xs font-medium ${
                authMode === 'register' ? 'border-[#111111] text-[#111111]' : 'border-transparent text-[#77746F]'
              }`}
            >
              Create Business Workspace
            </button>
            <button
              type="button"
              onClick={() => setAuthMode('login')}
              className={`border-b-2 px-4 py-2 text-xs font-medium ${
                authMode === 'login' ? 'border-[#111111] text-[#111111]' : 'border-transparent text-[#77746F]'
              }`}
            >
              Sign In
            </button>
          </div>

          <form onSubmit={handleAuthSubmit} className="mt-6 space-y-4">
            {authMode === 'register' && (
              <div>
                <label className="block text-xs font-medium text-[#242424]">Business / Store Owner Name</label>
                <input
                  type="text"
                  required
                  value={businessName}
                  onChange={(e) => setBusinessName(e.target.value)}
                  placeholder="e.g. Urban Craft Retail Pvt Ltd"
                  className="mt-1 w-full border border-[#E8E6E1] bg-[#F5F4F0] px-3 py-2 text-sm text-[#111111] focus:border-[#111111] focus:outline-none"
                />
              </div>
            )}
            <div>
              <label className="block text-xs font-medium text-[#242424]">Work Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="owner@yourstore.com"
                className="mt-1 w-full border border-[#E8E6E1] bg-[#F5F4F0] px-3 py-2 text-sm text-[#111111] focus:border-[#111111] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#242424]">Password</label>
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimum 6 characters"
                className="mt-1 w-full border border-[#E8E6E1] bg-[#F5F4F0] px-3 py-2 text-sm text-[#111111] focus:border-[#111111] focus:outline-none"
              />
            </div>

            {authError && (
              <div className="border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">{authError}</div>
            )}

            <button
              type="submit"
              disabled={authLoading}
              className="w-full bg-[#111111] px-4 py-2.5 text-xs font-medium uppercase tracking-[0.12em] text-white transition-colors hover:bg-[#242424] disabled:opacity-50"
            >
              {authLoading ? 'Authenticating...' : authMode === 'register' ? 'Create Workspace' : 'Sign In'}
            </button>
          </form>
        </div>

        <div className="border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
          <div className="font-semibold">Prototype Demo Notice (Temporary Storage)</div>
          <p className="mt-1 leading-relaxed">
            On zero-cost free hosting, Store Connections use temporary storage that resets when the server sleeps or
            restarts. Use sandbox or demo store connections only — do not enter real production merchant credentials.
          </p>
        </div>

        <div className="border border-[#E8E6E1] bg-white p-5 text-xs text-[#77746F]">
          <div className="flex items-center gap-2 font-medium text-[#111111]">
            <ShieldCheck className="h-4 w-4" />
            Read-Only Store Integration Policy
          </div>
          <p className="mt-1.5 leading-relaxed">
            RETAILIQ encrypts all API tokens at rest, verifies webhook signatures with HMAC-SHA256, and never modifies or
            deletes your live orders, products, or website content. NovaMart Demo remains available anytime from the top
            dataset selector.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
        <strong>Prototype Demo Mode (Temporary Storage):</strong> Synchronized store records are stored in temporary
        storage on free hosting and will reset after server sleep or restart. Use sandbox/demo credentials only — never
        store real production merchant secrets on a free prototype instance.
      </div>
      {/* Workspace Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border border-[#E8E6E1] bg-white px-6 py-5">
        <div>
          <div className="text-[11px] font-medium uppercase tracking-[0.14em] text-[#77746F]">
            Workspace: {tenant.business_name}
          </div>
          <h2 className="mt-1 font-display text-xl font-semibold text-[#111111]">
            Store Connections & Live Synchronization
          </h2>
          <p className="mt-1 text-xs text-[#77746F]">
            Connect Shopify, WooCommerce, or custom websites with encrypted credentials, read-only access, and verified
            webhooks.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setShowConnectForm((v) => !v)}
            className="inline-flex items-center gap-2 bg-[#111111] px-4 py-2.5 text-xs font-medium text-white hover:bg-[#242424]"
          >
            <Plus className="h-3.5 w-3.5" />
            Connect Your Store
          </button>
          <button
            type="button"
            onClick={handleLogout}
            className="inline-flex items-center gap-1.5 border border-[#E8E6E1] bg-white px-3 py-2 text-xs text-[#242424] hover:bg-[#F5F4F0]"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign Out
          </button>
        </div>
      </div>

      {actionError && (
        <div className="flex items-center gap-2 border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{actionError}</span>
        </div>
      )}

      {connectResult && (
        <div className="border border-[#111111] bg-white p-5">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#111111]">
            <CheckCircle2 className="h-4 w-4 text-emerald-700" />
            Store Connected — Save Your Webhook Endpoint & Secret
          </div>
          <p className="mt-1.5 text-xs text-[#77746F]">
            Configure your store platform to send signed order/product/customer webhooks to this endpoint. The secret is
            shown once for security and stored encrypted on the backend.
          </p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <div className="border border-[#E8E6E1] bg-[#F5F4F0] p-3">
              <div className="text-[10px] uppercase tracking-wider text-[#77746F]">Webhook Endpoint</div>
              <code className="mt-1 block break-all font-mono text-xs text-[#111111]">{connectResult.webhookUrl}</code>
            </div>
            <div className="border border-[#E8E6E1] bg-[#F5F4F0] p-3">
              <div className="text-[10px] uppercase tracking-wider text-[#77746F]">Signing Secret (Shown Once)</div>
              <code className="mt-1 block break-all font-mono text-xs text-[#111111]">{connectResult.secretOnce}</code>
            </div>
          </div>
        </div>
      )}

      {/* Connect Store Form */}
      {showConnectForm && (
        <form onSubmit={handleConnectStore} className="border border-[#E8E6E1] bg-white p-6">
          <div className="flex items-center justify-between border-b border-[#E8E6E1] pb-4">
            <div>
              <h3 className="text-sm font-semibold text-[#111111]">Connect a Live E-Commerce Store</h3>
              <p className="mt-0.5 text-xs text-[#77746F]">
                RETAILIQ requests read-only permissions and never edits orders, prices, or store content.
              </p>
            </div>
            <span className="border border-[#E8E6E1] bg-[#F5F4F0] px-2.5 py-1 text-[10px] font-medium uppercase tracking-wider text-[#242424]">
              Read-Only Access
            </span>
          </div>

          <div className="mt-5 grid gap-4 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-medium text-[#242424]">Platform</label>
              <select
                value={platform}
                onChange={(e) => setPlatform(e.target.value as 'shopify' | 'woocommerce' | 'custom')}
                className="mt-1 w-full border border-[#E8E6E1] bg-[#F5F4F0] px-3 py-2 text-xs text-[#111111]"
              >
                <option value="shopify">Shopify (Admin API + Webhooks)</option>
                <option value="woocommerce">WooCommerce (REST v3 + Webhooks)</option>
                <option value="custom">Custom Website (REST API + Webhooks)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#242424]">Store Display Name</label>
              <input
                type="text"
                required
                value={storeName}
                onChange={(e) => setStoreName(e.target.value)}
                placeholder="e.g. Jaipur Artisans Shop"
                className="mt-1 w-full border border-[#E8E6E1] bg-[#F5F4F0] px-3 py-2 text-xs text-[#111111]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#242424]">Store URL</label>
              <input
                type="text"
                required
                value={storeUrl}
                onChange={(e) => setStoreUrl(e.target.value)}
                placeholder={platform === 'shopify' ? 'https://your-shop.myshopify.com' : 'https://yourstore.com'}
                className="mt-1 w-full border border-[#E8E6E1] bg-[#F5F4F0] px-3 py-2 text-xs text-[#111111]"
              />
            </div>
          </div>

          <div className="mt-4 grid gap-4 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-medium text-[#242424]">
                {platform === 'shopify'
                  ? 'Admin API Read-Only Token'
                  : platform === 'woocommerce'
                  ? 'WooCommerce Consumer Key (ck_...)'
                  : 'Read-Only API Key'}
              </label>
              <input
                type="password"
                required
                value={credPrimary}
                onChange={(e) => setCredPrimary(e.target.value)}
                placeholder="Encrypted at rest on backend"
                className="mt-1 w-full border border-[#E8E6E1] bg-[#F5F4F0] px-3 py-2 text-xs text-[#111111]"
              />
            </div>

            {platform === 'woocommerce' ? (
              <div>
                <label className="block text-xs font-medium text-[#242424]">WooCommerce Consumer Secret (cs_...)</label>
                <input
                  type="password"
                  required
                  value={credSecondary}
                  onChange={(e) => setCredSecondary(e.target.value)}
                  placeholder="Encrypted at rest on backend"
                  className="mt-1 w-full border border-[#E8E6E1] bg-[#F5F4F0] px-3 py-2 text-xs text-[#111111]"
                />
              </div>
            ) : (
              <div>
                <label className="block text-xs font-medium text-[#242424]">Webhook Secret (Optional)</label>
                <input
                  type="password"
                  value={webhookSecret}
                  onChange={(e) => setWebhookSecret(e.target.value)}
                  placeholder="Auto-generated if left blank"
                  className="mt-1 w-full border border-[#E8E6E1] bg-[#F5F4F0] px-3 py-2 text-xs text-[#111111]"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-[#242424]">Synchronization Mode</label>
              <select
                value={syncMode}
                onChange={(e) => setSyncMode(e.target.value as 'hybrid' | 'webhook' | 'polling')}
                className="mt-1 w-full border border-[#E8E6E1] bg-[#F5F4F0] px-3 py-2 text-xs text-[#111111]"
              >
                <option value="hybrid">Webhooks + Periodic Reconciliation (Recommended)</option>
                <option value="webhook">Webhooks Only (Live Events)</option>
                <option value="polling">Periodic Polling Only (Every 15 min)</option>
              </select>
            </div>
          </div>

          <div className="mt-4 grid gap-4 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-medium text-[#242424]">Historical Import From</label>
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                className="mt-1 w-full border border-[#E8E6E1] bg-[#F5F4F0] px-3 py-2 text-xs text-[#111111]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#242424]">Historical Import To</label>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                className="mt-1 w-full border border-[#E8E6E1] bg-[#F5F4F0] px-3 py-2 text-xs text-[#111111]"
              />
            </div>
            <div className="flex flex-col justify-end gap-2 text-xs text-[#242424]">
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={verifyRemote} onChange={(e) => setVerifyRemote(e.target.checked)} />
                Test live store API before saving
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={autoImport} onChange={(e) => setAutoImport(e.target.checked)} />
                Start historical import immediately
              </label>
            </div>
          </div>

          <div className="mt-5 flex justify-end gap-3 border-t border-[#E8E6E1] pt-4">
            <button
              type="button"
              onClick={() => setShowConnectForm(false)}
              className="border border-[#E8E6E1] bg-white px-4 py-2 text-xs text-[#242424] hover:bg-[#F5F4F0]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="bg-[#111111] px-5 py-2 text-xs font-medium text-white hover:bg-[#242424] disabled:opacity-50"
            >
              {busy ? 'Connecting...' : 'Save & Connect Store'}
            </button>
          </div>
        </form>
      )}

      {/* Connected Stores Grid */}
      {stores.length === 0 ? (
        <div className="border border-dashed border-[#A69F92] bg-white p-10 text-center">
          <Store className="mx-auto h-8 w-8 text-[#77746F]" />
          <h3 className="mt-3 text-sm font-semibold text-[#111111]">No Live Stores Connected Yet</h3>
          <p className="mx-auto mt-1 max-w-md text-xs text-[#77746F]">
            Click &ldquo;Connect Your Store&rdquo; above to link a Shopify, WooCommerce, or Custom e-commerce store and
            run RETAILIQ analytics &amp; ML on your real sales records.
          </p>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {stores.map((s) => {
            const selected = s.id === selectedStoreId;
            return (
              <div
                key={s.id}
                onClick={() => setSelectedStoreId(s.id)}
                className={`cursor-pointer border bg-white p-5 transition-colors ${
                  selected ? 'border-[#111111]' : 'border-[#E8E6E1] hover:border-[#A69F92]'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-[#111111]">{s.store_name}</span>
                      <span className="border border-[#E8E6E1] bg-[#F5F4F0] px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider text-[#242424]">
                        {s.platform}
                      </span>
                    </div>
                    <div className="mt-0.5 text-xs text-[#77746F]">{s.store_url}</div>
                  </div>
                  <span
                    className={`px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider ${
                      s.status === 'connected'
                        ? 'bg-emerald-50 text-emerald-800'
                        : s.status === 'syncing'
                        ? 'bg-amber-50 text-amber-800'
                        : 'bg-red-50 text-red-800'
                    }`}
                  >
                    {s.status}
                  </span>
                </div>

                <div className="mt-4 grid grid-cols-3 gap-3 border-y border-[#E8E6E1] py-3 text-center">
                  <div>
                    <div className="text-[10px] uppercase tracking-wider text-[#77746F]">Orders</div>
                    <div className="mt-0.5 font-mono text-sm font-semibold text-[#111111] tabular-nums">
                      {formatNum(s.imported_orders_count)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase tracking-wider text-[#77746F]">Products</div>
                    <div className="mt-0.5 font-mono text-sm font-semibold text-[#111111] tabular-nums">
                      {formatNum(s.imported_products_count)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase tracking-wider text-[#77746F]">Customers</div>
                    <div className="mt-0.5 font-mono text-sm font-semibold text-[#111111] tabular-nums">
                      {formatNum(s.imported_customers_count)}
                    </div>
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#77746F]">
                  <span>
                    Sync Mode: <strong className="text-[#242424]">{s.sync_mode}</strong> ({s.sync_interval_minutes}m)
                  </span>
                  <span>
                    Last Synced: {s.last_sync_at ? formatDateReadable(s.last_sync_at.slice(0, 10)) : 'Not synced yet'}
                  </span>
                </div>

                {s.last_error && (
                  <div className="mt-2 border border-red-200 bg-red-50 px-2.5 py-1.5 text-[11px] text-red-800">
                    {s.last_error}
                  </div>
                )}

                <div className="mt-4 flex flex-wrap gap-2" onClick={(e) => e.stopPropagation()}>
                  <button
                    type="button"
                    disabled={s.status === 'disconnected'}
                    onClick={() => {
                      onSelectDataset(`live:${s.id}`);
                      onOpenOverview();
                    }}
                    className="inline-flex items-center gap-1.5 bg-[#111111] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#242424] disabled:opacity-40"
                  >
                    Open in Analytics
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={s.status === 'disconnected'}
                    onClick={() => void handleTriggerSync(s.id, 'incremental_sync')}
                    className="inline-flex items-center gap-1.5 border border-[#E8E6E1] bg-white px-3 py-1.5 text-xs text-[#242424] hover:bg-[#F5F4F0] disabled:opacity-40"
                  >
                    <RefreshCw className="h-3 w-3" />
                    Sync Now
                  </button>
                  {s.status !== 'disconnected' && (
                    <button
                      type="button"
                      onClick={() => void handleDisconnect(s.id)}
                      className="inline-flex items-center gap-1.5 border border-[#E8E6E1] bg-white px-3 py-1.5 text-xs text-red-700 hover:bg-red-50"
                    >
                      <Unplug className="h-3 w-3" />
                      Disconnect
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Selected Store Activity, Webhook Log & Normalized Orders */}
      {detail && (
        <div className="space-y-6">
          <div className="grid gap-6 lg:grid-cols-2">
            {/* Sync Jobs */}
            <div className="border border-[#E8E6E1] bg-white p-5">
              <div className="flex items-center justify-between border-b border-[#E8E6E1] pb-3">
                <h3 className="text-sm font-semibold text-[#111111]">Synchronization Jobs</h3>
                <button
                  type="button"
                  onClick={() => void handleTriggerSync(detail.store.id, 'historical_import')}
                  className="text-xs font-medium text-[#111111] underline"
                >
                  Run Historical Import
                </button>
              </div>
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#E8E6E1] text-[10px] uppercase tracking-wider text-[#77746F]">
                      <th className="py-2">Job</th>
                      <th className="py-2">Status</th>
                      <th className="py-2 text-right">Pages</th>
                      <th className="py-2 text-right">Records</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E8E6E1]">
                    {detail.sync_jobs.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="py-4 text-center text-[#77746F]">
                          No sync jobs recorded yet.
                        </td>
                      </tr>
                    ) : (
                      detail.sync_jobs.map((j) => (
                        <tr key={j.id}>
                          <td className="py-2 font-medium text-[#242424]">{j.job_type.replace('_', ' ')}</td>
                          <td className="py-2 text-[#77746F]">{j.status}</td>
                          <td className="py-2 text-right font-mono tabular-nums">
                            {j.processed_pages}
                            {j.total_pages ? `/${j.total_pages}` : ''}
                          </td>
                          <td className="py-2 text-right font-mono tabular-nums">{formatNum(j.records_imported)}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Webhook Events */}
            <div className="border border-[#E8E6E1] bg-white p-5">
              <div className="flex items-center justify-between border-b border-[#E8E6E1] pb-3">
                <h3 className="text-sm font-semibold text-[#111111]">Webhook Activity & Replay</h3>
                <span className="inline-flex items-center gap-1 text-[11px] text-[#77746F]">
                  <Link2 className="h-3 w-3" />
                  <code className="font-mono">{detail.store.webhook_url}</code>
                </span>
              </div>
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#E8E6E1] text-[10px] uppercase tracking-wider text-[#77746F]">
                      <th className="py-2">Event Topic</th>
                      <th className="py-2">Status</th>
                      <th className="py-2 text-right">Attempts</th>
                      <th className="py-2 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E8E6E1]">
                    {detail.webhook_events.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="py-4 text-center text-[#77746F]">
                          No webhook events received yet.
                        </td>
                      </tr>
                    ) : (
                      detail.webhook_events.map((ev) => (
                        <tr key={ev.id}>
                          <td className="py-2 font-medium text-[#242424]">{ev.topic}</td>
                          <td className="py-2 text-[#77746F]">{ev.status}</td>
                          <td className="py-2 text-right font-mono tabular-nums">{ev.attempts}</td>
                          <td className="py-2 text-right">
                            {ev.status === 'failed' && (
                              <button
                                type="button"
                                onClick={() => void handleReplayEvent(detail.store.id, ev.id)}
                                className="inline-flex items-center gap-1 text-[11px] font-medium text-[#111111] underline"
                              >
                                <RotateCcw className="h-3 w-3" />
                                Replay
                              </button>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* Normalized Orders Preview */}
          <div className="border border-[#E8E6E1] bg-white p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E8E6E1] pb-3">
              <div>
                <h3 className="text-sm font-semibold text-[#111111]">Recent Synchronized Orders</h3>
                <p className="text-xs text-[#77746F]">
                  Normalized into RETAILIQ&rsquo;s plain-English format. Cancelled and refunded orders count as ₹0 in
                  Amount Paid.
                </p>
              </div>
              {detail.ml_model && (
                <div className="text-[11px] text-[#77746F]">
                  Store ML Model: <strong className="text-[#111111]">v{detail.ml_model.model_version}</strong> (
                  {formatNum(detail.ml_model.training_orders_count)} orders)
                </div>
              )}
            </div>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#E8E6E1] text-[10px] uppercase tracking-wider text-[#77746F]">
                    <th className="py-2">Order Number</th>
                    <th className="py-2">Customer</th>
                    <th className="py-2">Order Date</th>
                    <th className="py-2">Order Status</th>
                    <th className="py-2">Payment Method</th>
                    <th className="py-2 text-right">Total Before Discount</th>
                    <th className="py-2 text-right">Money Saved</th>
                    <th className="py-2 text-right">Amount Paid</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E8E6E1]">
                  {recentOrders.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-5 text-center text-[#77746F]">
                        No orders synchronized yet.
                      </td>
                    </tr>
                  ) : (
                    recentOrders.map((o) => (
                      <tr key={o.source_order_id}>
                        <td className="py-2 font-mono font-medium text-[#111111]">{o.order_number}</td>
                        <td className="py-2 text-[#242424]">{o.customer_name}</td>
                        <td className="py-2 text-[#77746F]">{formatDateReadable(o.order_date.slice(0, 10))}</td>
                        <td className="py-2 text-[#242424]">{o.order_status}</td>
                        <td className="py-2 text-[#77746F]">{o.payment_method}</td>
                        <td className="py-2 text-right font-mono tabular-nums">{formatGBP(o.gross_amount)}</td>
                        <td className="py-2 text-right font-mono tabular-nums">{formatGBP(o.discount_amount)}</td>
                        <td className="py-2 text-right font-mono font-medium text-[#111111] tabular-nums">
                          {formatGBP(o.net_amount)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
