import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  LayoutDashboard,
  Moon,
  Package,
  RefreshCw,
  Settings,
  ShoppingBag,
  Sun,
  WifiOff,
} from 'lucide-react';
import type {
  CurrencyUnit,
  DateRangeKey,
  NavTab,
  Order,
  OrderStatus,
  Product,
  StoreConnection,
} from './types';
import { DEMO_PRODUCTS, STORE_OWNER_AVATAR, generateDemoOrders } from './data/demoData';
import {
  buildCategoryBreakdown,
  buildCityBreakdown,
  buildDailySalesSeries,
  buildHourlySales,
  buildPaymentBreakdown,
  buildStatusBreakdown,
  buildTopCustomers,
  buildTopProducts,
  computeKpiSummary,
  filterOrdersByPreviousRange,
  filterOrdersByRange,
  formatNumber,
  getRangeDays,
} from './utils/analytics';
import { OverviewView } from './components/OverviewView';
import { OrdersView } from './components/OrdersView';
import { ReportsView } from './components/ReportsView';
import { ProductsView } from './components/ProductsView';
import { SettingsView } from './components/SettingsView';
import { OrderDetailSheet } from './components/OrderDetailSheet';
import { useOnlineStatus } from './hooks/usePWAInstall';
import {
  getSavedFcmToken,
  initializeNativePushListeners,
  registerTokenWithZebiloPlugin,
} from './lib/pushNotifications';
import {
  fetchServerEnvStatus,
  wooSyncStore,
  wooTestConnection,
  wooUpdateOrder,
  wooUpdateProduct,
} from './lib/wooClient';
import {
  type BackgroundMonitorSettings,
  loadBackgroundMonitorSettings,
  playOrderAlertChime,
  saveBackgroundMonitorSettings,
} from './lib/backgroundMonitor';
import { showBrowserNotification } from './lib/pushNotifications';

const STORAGE_THEME_KEY = 'taraz_theme';
const STORAGE_CURRENCY_KEY = 'taraz_currency';
const STORAGE_CONN_KEY = 'taraz_woo_connection';

const NAV_ITEMS: { key: NavTab; label: string; icon: typeof LayoutDashboard }[] = [
  { key: 'overview', label: 'نمای کلی', icon: LayoutDashboard },
  { key: 'orders', label: 'سفارش‌ها', icon: ShoppingBag },
  { key: 'reports', label: 'گزارش‌ها', icon: BarChart3 },
  { key: 'products', label: 'محصولات', icon: Package },
  { key: 'settings', label: 'تنظیمات', icon: Settings },
];

const DEFAULT_CONNECTION: StoreConnection = {
  mode: 'demo',
  siteUrl: '',
  consumerKey: '',
  consumerSecret: '',
  storeName: 'فروشگاه نمونه تراز',
  pushSecret: '',
  rememberOnDevice: false,
  lastSyncedAt: null,
};

function loadSavedConnection(): StoreConnection {
  try {
    const raw = localStorage.getItem(STORAGE_CONN_KEY);
    if (!raw) return DEFAULT_CONNECTION;
    const parsed = JSON.parse(raw) as Partial<StoreConnection>;
    if (parsed && parsed.siteUrl && parsed.consumerKey && parsed.consumerSecret) {
      return {
        mode: parsed.mode === 'live' ? 'live' : 'demo',
        siteUrl: String(parsed.siteUrl),
        consumerKey: String(parsed.consumerKey),
        consumerSecret: String(parsed.consumerSecret),
        storeName: String(parsed.storeName || 'فروشگاه من'),
        pushSecret: String(parsed.pushSecret || ''),
        rememberOnDevice: true,
        lastSyncedAt: parsed.lastSyncedAt ?? null,
      };
    }
  } catch {
    // Ignore storage read errors
  }
  return DEFAULT_CONNECTION;
}

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [range, setRange] = useState<DateRangeKey>('30d');
  const [orderStatusFilter, setOrderStatusFilter] = useState<OrderStatus | 'all'>('all');
  const [orderSearchQuery, setOrderSearchQuery] = useState('');
  const [selectedOrderId, setSelectedOrderId] = useState<number | null>(null);

  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem(STORAGE_THEME_KEY) === 'dark';
    } catch {
      return false;
    }
  });

  const [currency, setCurrency] = useState<CurrencyUnit>(() => {
    try {
      return localStorage.getItem(STORAGE_CURRENCY_KEY) === 'rial' ? 'rial' : 'toman';
    } catch {
      return 'toman';
    }
  });

  const [connection, setConnection] = useState<StoreConnection>(loadSavedConnection);
  const [orders, setOrders] = useState<Order[]>(() => generateDemoOrders());
  const [products, setProducts] = useState<Product[]>(DEMO_PRODUCTS);
  const [syncing, setSyncing] = useState(false);
  const [savingOrder, setSavingOrder] = useState(false);
  const [savingProductId, setSavingProductId] = useState<number | null>(null);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [toast, setToast] = useState<{ message: string; tone: 'success' | 'error' } | null>(null);
  const [bgSettings, setBgSettings] = useState<BackgroundMonitorSettings>(
    loadBackgroundMonitorSettings,
  );
  const knownOrderIdsRef = useRef<Set<number> | null>(null);
  const bgSettingsRef = useRef<BackgroundMonitorSettings>(bgSettings);
  const connectionRef = useRef<StoreConnection>(connection);
  const syncingRef = useRef<boolean>(false);

  const isOnline = useOnlineStatus();

  useEffect(() => {
    bgSettingsRef.current = bgSettings;
    saveBackgroundMonitorSettings(bgSettings);
  }, [bgSettings]);

  useEffect(() => {
    connectionRef.current = connection;
  }, [connection]);

  useEffect(() => {
    syncingRef.current = syncing;
  }, [syncing]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    try {
      localStorage.setItem(STORAGE_THEME_KEY, darkMode ? 'dark' : 'light');
    } catch {
      // Ignore storage write errors
    }
  }, [darkMode]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_CURRENCY_KEY, currency);
    } catch {
      // Ignore storage write errors
    }
  }, [currency]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 3500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const notify = (message: string, tone: 'success' | 'error' = 'success') => {
    setToast({ message, tone });
  };

  // Handle ?order=ID deep links (e.g., from push notification tap)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const rawOrder = Number(params.get('order'));
    if (Number.isInteger(rawOrder) && rawOrder > 0) {
      setActiveTab('orders');
      setSelectedOrderId(rawOrder);
    }
  }, []);

  // Initialize Capacitor Android push notification listeners
  useEffect(() => {
    let cleanup: (() => void) | undefined;
    void initializeNativePushListeners({
      onToken: (token) => {
        if (connection.siteUrl) {
          void registerTokenWithZebiloPlugin({
            siteUrl: connection.siteUrl,
            fcmToken: token,
            appSecret: connection.pushSecret,
          });
        }
      },
      onOrderNotification: (orderId, title) => {
        notify(title, 'success');
        if (connection.mode === 'live') {
          void syncLiveStore(connection, true);
        }
        if (orderId) {
          setActiveTab('orders');
        }
      },
      onOrderTap: (orderId) => {
        setActiveTab('orders');
        if (orderId) {
          setSelectedOrderId(orderId);
        }
      },
    }).then((fn) => {
      cleanup = fn;
    });
    return () => {
      cleanup?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connection.mode, connection.siteUrl, connection.pushSecret]);

  // Sync automatically if saved live credentials exist or web server env Secrets are configured
  useEffect(() => {
    if (connection.mode === 'live' && connection.siteUrl && connection.consumerKey && connection.consumerSecret) {
      void syncLiveStore(connection, true);
      return;
    }
    void fetchServerEnvStatus().then((status) => {
      if (status.configured) {
        const envConn: StoreConnection = {
          mode: 'live',
          siteUrl: status.siteUrl || 'https://zebilo.ir',
          consumerKey: '',
          consumerSecret: '',
          storeName: status.storeName || 'فروشگاه زبیلو',
          pushSecret: '',
          rememberOnDevice: false,
          useServerEnv: true,
          lastSyncedAt: null,
        };
        void syncLiveStore(envConn, true);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Periodic live order polling + auto-sync on app resume / reconnect
  useEffect(() => {
    if (connection.mode !== 'live' || !bgSettings.enabled) {
      return;
    }

    const triggerSilentCheck = () => {
      if (syncingRef.current) return;
      const conn = connectionRef.current;
      if (conn.mode === 'live') {
        void syncLiveStore(conn, true);
      }
    };

    const intervalMs = bgSettings.intervalMinutes * 60 * 1000;
    const timer = window.setInterval(triggerSilentCheck, intervalMs);

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        triggerSilentCheck();
      }
    };
    const onOnline = () => triggerSilentCheck();
    const onFocus = () => triggerSilentCheck();

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', onOnline);
    window.addEventListener('focus', onFocus);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('focus', onFocus);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connection.mode, bgSettings.enabled, bgSettings.intervalMinutes]);

  const syncLiveStore = async (conn: StoreConnection, silent = false) => {
    setSyncing(true);
    try {
      const data = await wooSyncStore({
        siteUrl: conn.siteUrl,
        consumerKey: conn.consumerKey,
        consumerSecret: conn.consumerSecret,
        useServerEnv: conn.useServerEnv,
      });
      const incomingOrders = Array.isArray(data.orders) ? data.orders : [];

      // Detect genuinely new orders after the initial sync for this store
      const prevIds = knownOrderIdsRef.current;
      const nextIds = new Set(incomingOrders.map((o) => o.id));
      if (prevIds !== null && prevIds.size > 0 && bgSettingsRef.current.enabled) {
        const newOrders = incomingOrders.filter((o) => !prevIds.has(o.id));
        if (newOrders.length > 0) {
          const newest = newOrders[0];
          const title =
            newOrders.length === 1
              ? `سفارش جدید #${newest.number}`
              : `${formatNumber(newOrders.length)} سفارش جدید ثبت شد`;
          const body = `${newest.customerName} — ${newest.city}`;
          if (bgSettingsRef.current.soundAlert) {
            playOrderAlertChime();
          }
          void showBrowserNotification(title, body, newest.id);
          notify(title, 'success');
        }
      }
      knownOrderIdsRef.current = nextIds;

      setOrders(incomingOrders);
      setProducts(Array.isArray(data.products) ? data.products : []);
      const updatedConn: StoreConnection = {
        ...conn,
        mode: 'live',
        lastSyncedAt: data.syncedAt ?? new Date().toISOString(),
      };
      setConnection(updatedConn);
      if (updatedConn.rememberOnDevice && !updatedConn.useServerEnv) {
        try {
          localStorage.setItem(STORAGE_CONN_KEY, JSON.stringify(updatedConn));
        } catch {
          // Ignore storage error
        }
      } else {
        try {
          localStorage.removeItem(STORAGE_CONN_KEY);
        } catch {
          // Ignore
        }
      }
      if (!silent) {
        notify('اطلاعات فروشگاه ووکامرس با موفقیت همگام‌سازی شد.', 'success');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'خطا در ارتباط با فروشگاه.';
      if (!silent) {
        notify(msg, 'error');
      }
    } finally {
      setSyncing(false);
    }
  };

  const handleTestConnection = async (cfg: {
    siteUrl: string;
    consumerKey: string;
    consumerSecret: string;
  }) => {
    setSyncing(true);
    try {
      const data = await wooTestConnection(cfg);
      notify(data.message || 'اتصال به فروشگاه موفقیت‌آمیز بود.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خطا در تست اتصال.', 'error');
    } finally {
      setSyncing(false);
    }
  };

  const handleConnectAndSync = async (cfg: {
    siteUrl: string;
    consumerKey: string;
    consumerSecret: string;
    storeName: string;
    pushSecret: string;
    rememberOnDevice: boolean;
  }) => {
    const nextConn: StoreConnection = {
      mode: 'live',
      siteUrl: cfg.siteUrl,
      consumerKey: cfg.consumerKey,
      consumerSecret: cfg.consumerSecret,
      storeName: cfg.storeName,
      pushSecret: cfg.pushSecret,
      rememberOnDevice: cfg.rememberOnDevice,
      lastSyncedAt: null,
    };
    await syncLiveStore(nextConn, false);
    const fcmToken = getSavedFcmToken();
    if (fcmToken) {
      void registerTokenWithZebiloPlugin({
        siteUrl: cfg.siteUrl,
        fcmToken,
        appSecret: cfg.pushSecret,
      });
    }
  };

  const handleSwitchToDemo = () => {
    try {
      localStorage.removeItem(STORAGE_CONN_KEY);
    } catch {
      // Ignore
    }
    setConnection(DEFAULT_CONNECTION);
    setOrders(generateDemoOrders());
    setProducts(DEMO_PRODUCTS);
    setSelectedOrderId(null);
    notify('داده‌های نمونه فروشگاه فعال شد.', 'success');
  };

  const handleUpdateOrderStatus = async (orderId: number, status: OrderStatus) => {
    setSavingOrder(true);
    try {
      if (connection.mode === 'live') {
        await wooUpdateOrder(
          {
            siteUrl: connection.siteUrl,
            consumerKey: connection.consumerKey,
            consumerSecret: connection.consumerSecret,
            useServerEnv: connection.useServerEnv,
          },
          { orderId, status },
        );
      }
      setOrders((prev) =>
        prev.map((order) => (order.id === orderId ? { ...order, status } : order)),
      );
      notify('وضعیت سفارش با موفقیت به‌روزرسانی شد.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خطا در تغییر وضعیت سفارش.', 'error');
    } finally {
      setSavingOrder(false);
    }
  };

  const handleAddOrderNote = async (orderId: number, note: string, customerNote: boolean) => {
    setSavingOrder(true);
    try {
      if (connection.mode === 'live') {
        await wooUpdateOrder(
          {
            siteUrl: connection.siteUrl,
            consumerKey: connection.consumerKey,
            consumerSecret: connection.consumerSecret,
            useServerEnv: connection.useServerEnv,
          },
          { orderId, note, customerNote },
        );
      }
      setOrders((prev) =>
        prev.map((order) =>
          order.id === orderId
            ? {
                ...order,
                notes: [
                  {
                    id: `note-${Date.now()}`,
                    text: note,
                    createdAt: new Date().toISOString(),
                    customerNote,
                  },
                  ...order.notes,
                ],
              }
            : order,
        ),
      );
      notify(customerNote ? 'یادداشت ثبت و برای مشتری ارسال شد.' : 'یادداشت داخلی سفارش ثبت شد.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خطا در ثبت یادداشت.', 'error');
    } finally {
      setSavingOrder(false);
    }
  };

  const handleUpdateProduct = async (productId: number, newStock: number, newPrice: number) => {
    setSavingProductId(productId);
    try {
      if (connection.mode === 'live') {
        await wooUpdateProduct(
          {
            siteUrl: connection.siteUrl,
            consumerKey: connection.consumerKey,
            consumerSecret: connection.consumerSecret,
            useServerEnv: connection.useServerEnv,
          },
          {
            productId,
            stockQuantity: newStock,
            price: currency === 'rial' ? newPrice * 10 : newPrice,
          },
        );
      }
      setProducts((prev) =>
        prev.map((p) =>
          p.id === productId ? { ...p, stockQuantity: newStock, price: newPrice } : p,
        ),
      );
      notify('تغییرات قیمت و موجودی محصول ذخیره شد.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خطا در ذخیره محصول.', 'error');
    } finally {
      setSavingProductId(null);
    }
  };

  // Derived analytics
  const analytics = useMemo(() => {
    const currentOrders = filterOrdersByRange(orders, range);
    const previousOrders = filterOrdersByPreviousRange(orders, range);
    const todayOrders = filterOrdersByRange(orders, 'today');
    const reportDays = range === 'today' ? 7 : getRangeDays(range);

    const kpi = computeKpiSummary(currentOrders, previousOrders);
    const todayKpi = computeKpiSummary(todayOrders);
    const dailySeries = buildDailySalesSeries(orders, reportDays);
    const statusBreakdown = buildStatusBreakdown(currentOrders);
    const paymentBreakdown = buildPaymentBreakdown(currentOrders);
    const categoryBreakdown = buildCategoryBreakdown(currentOrders);
    const cityBreakdown = buildCityBreakdown(currentOrders);
    const hourlySales = buildHourlySales(currentOrders);
    const topProducts = buildTopProducts(currentOrders, products, 5);
    const { customers: topCustomers, repeatRatePct } = buildTopCustomers(currentOrders, 8);
    const lowStockCount = products.filter((p) => p.stockQuantity <= p.lowStockThreshold).length;
    const processingTotalCount = orders.filter((o) => o.status === 'processing').length;

    return {
      kpi,
      todayKpi,
      dailySeries,
      statusBreakdown,
      paymentBreakdown,
      categoryBreakdown,
      cityBreakdown,
      hourlySales,
      topProducts,
      topCustomers,
      repeatRatePct,
      lowStockCount,
      processingTotalCount,
      recentOrders: orders.slice(0, 6),
    };
  }, [orders, products, range]);

  const selectedOrder = useMemo(
    () => (selectedOrderId !== null ? orders.find((o) => o.id === selectedOrderId) ?? null : null),
    [orders, selectedOrderId],
  );

  const handleHeaderRefresh = () => {
    if (connection.mode === 'live') {
      void syncLiveStore(connection, false);
    } else {
      setOrders(generateDemoOrders());
      notify('گزارش‌های نمایشی به‌روزرسانی شدند.', 'success');
    }
  };

  return (
    <div className="min-h-dvh bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex">
      {/* Desktop Sidebar (RTL right side) */}
      <aside className="hidden lg:flex lg:w-64 lg:shrink-0 lg:flex-col border-e border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 sticky top-0 h-dvh">
        <div className="h-16 px-5 flex items-center gap-3 border-b border-slate-200 dark:border-slate-800">
          <div className="h-9 w-9 rounded-xl bg-teal-700 text-white flex items-center justify-center shrink-0">
            <BarChart3 className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <p className="text-base font-bold text-slate-900 dark:text-slate-100 truncate leading-tight">
              تراز
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              {connection.storeName}
            </p>
          </div>
        </div>

        <nav className="flex-1 p-3 space-y-1" aria-label="منوی اصلی">
          {NAV_ITEMS.map(({ key, label, icon: Icon }) => {
            const active = activeTab === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setActiveTab(key)}
                className={`w-full min-h-[44px] px-3.5 py-2.5 rounded-xl text-sm font-medium flex items-center justify-between transition-colors cursor-pointer ${
                  active
                    ? 'bg-teal-50 text-teal-800 dark:bg-teal-950/60 dark:text-teal-300'
                    : 'text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800/70'
                }`}
              >
                <span className="flex items-center gap-3">
                  <Icon className="h-4.5 w-4.5 shrink-0" aria-hidden="true" />
                  <span>{label}</span>
                </span>
                {key === 'orders' && analytics.processingTotalCount > 0 && (
                  <span className="text-xs font-semibold tabular-nums text-teal-700 dark:text-teal-400">
                    {formatNumber(analytics.processingTotalCount)}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 dark:border-slate-800 flex items-center gap-3">
          {avatarFailed ? (
            <div className="h-9 w-9 rounded-full bg-slate-200 dark:bg-slate-700 flex items-center justify-center text-xs font-bold text-slate-600 dark:text-slate-200 shrink-0">
              م
            </div>
          ) : (
            <img
              src={STORE_OWNER_AVATAR}
              alt="مدیر فروشگاه"
              referrerPolicy="no-referrer"
              onError={() => setAvatarFailed(true)}
              className="h-9 w-9 rounded-full object-cover border border-slate-200 dark:border-slate-700 shrink-0"
            />
          )}
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
              مدیر فروشگاه
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              {connection.mode === 'live' ? 'متصل به ووکامرس' : 'نسخه نمایشی'}
            </p>
          </div>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar (respects safe-area-inset-top on Android edge-to-edge & iOS notch) */}
        <header className="sticky top-0 z-30 pt-safe bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800">
          <div className="h-14 lg:h-16 px-4 sm:px-6 flex items-center justify-between gap-4">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="lg:hidden h-8 w-8 rounded-lg bg-teal-700 text-white flex items-center justify-center shrink-0">
                <BarChart3 className="h-4 w-4" aria-hidden="true" />
              </div>
              <h1 className="text-base font-bold text-slate-900 dark:text-slate-100 truncate whitespace-nowrap">
                {NAV_ITEMS.find((item) => item.key === activeTab)?.label ?? 'تراز'}
              </h1>
              <span className="hidden sm:inline text-xs text-slate-400 dark:text-slate-500 whitespace-nowrap">
                · {connection.mode === 'live' ? connection.storeName : 'داده‌های نمونه'}
              </span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setDarkMode((prev) => !prev)}
                aria-label={darkMode ? 'تغییر به حالت روشن' : 'تغییر به حالت تاریک'}
                className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                {darkMode ? <Sun className="h-4.5 w-4.5" /> : <Moon className="h-4.5 w-4.5" />}
              </button>
              <button
                type="button"
                onClick={handleHeaderRefresh}
                disabled={syncing}
                aria-label="به‌روزرسانی اطلاعات"
                className="min-h-[40px] px-3 rounded-xl flex items-center gap-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800 transition-colors disabled:opacity-60 whitespace-nowrap cursor-pointer"
              >
                <RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} aria-hidden="true" />
                <span className="hidden sm:inline">به‌روزرسانی</span>
              </button>
            </div>
          </div>
        </header>

        {/* Main Content Viewport */}
        <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-6 pb-24 lg:pb-10">
          {activeTab === 'overview' && (
            <OverviewView
              range={range}
              onRangeChange={setRange}
              currency={currency}
              darkMode={darkMode}
              kpi={analytics.kpi}
              todayKpi={analytics.todayKpi}
              dailySeries={analytics.dailySeries}
              statusBreakdown={analytics.statusBreakdown}
              recentOrders={analytics.recentOrders}
              topProducts={analytics.topProducts}
              lowStockCount={analytics.lowStockCount}
              onSelectOrder={(order) => setSelectedOrderId(order.id)}
              onNavigateOrders={(status) => {
                if (status) setOrderStatusFilter(status);
                setActiveTab('orders');
              }}
              onNavigateReports={() => setActiveTab('reports')}
              onNavigateProducts={() => setActiveTab('products')}
            />
          )}

          {activeTab === 'orders' && (
            <OrdersView
              orders={orders}
              currency={currency}
              statusFilter={orderStatusFilter}
              onStatusFilterChange={setOrderStatusFilter}
              searchQuery={orderSearchQuery}
              onSearchQueryChange={setOrderSearchQuery}
              onSelectOrder={(order) => setSelectedOrderId(order.id)}
              onNotify={notify}
            />
          )}

          {activeTab === 'reports' && (
            <ReportsView
              range={range === 'today' ? '7d' : range}
              onRangeChange={setRange}
              currency={currency}
              darkMode={darkMode}
              kpi={analytics.kpi}
              dailySeries={analytics.dailySeries}
              paymentBreakdown={analytics.paymentBreakdown}
              categoryBreakdown={analytics.categoryBreakdown}
              cityBreakdown={analytics.cityBreakdown}
              hourlySales={analytics.hourlySales}
              topCustomers={analytics.topCustomers}
              repeatRatePct={analytics.repeatRatePct}
              onNotify={notify}
            />
          )}

          {activeTab === 'products' && (
            <ProductsView
              products={products}
              currency={currency}
              savingId={savingProductId}
              onUpdateProduct={handleUpdateProduct}
            />
          )}

          {activeTab === 'settings' && (
            <SettingsView
              connection={connection}
              currency={currency}
              darkMode={darkMode}
              syncing={syncing}
              bgSettings={bgSettings}
              onBgSettingsChange={setBgSettings}
              onCurrencyChange={setCurrency}
              onToggleDarkMode={() => setDarkMode((prev) => !prev)}
              onTestConnection={handleTestConnection}
              onConnectAndSync={handleConnectAndSync}
              onSwitchToDemo={() => {
                knownOrderIdsRef.current = null;
                handleSwitchToDemo();
              }}
              onNotify={notify}
            />
          )}
        </main>
      </div>

      {/* Mobile Fixed Bottom Tab Bar (respects safe-area-inset-bottom) */}
      <nav
        className="lg:hidden fixed bottom-0 inset-x-0 z-40 min-h-16 pb-safe bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 grid grid-cols-5 items-center"
        aria-label="ناوبری موبایل"
      >
        {NAV_ITEMS.map(({ key, label, icon: Icon }) => {
          const active = activeTab === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => setActiveTab(key)}
              aria-current={active ? 'page' : undefined}
              className={`min-h-[44px] h-full flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors cursor-pointer ${
                active
                  ? 'text-teal-700 dark:text-teal-400 font-semibold'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <Icon className="h-5 w-5" aria-hidden="true" />
              <span className="truncate max-w-full px-1">{label}</span>
            </button>
          );
        })}
      </nav>

      {/* Order Detail Drawer / Bottom Sheet */}
      <OrderDetailSheet
        order={selectedOrder}
        currency={currency}
        saving={savingOrder}
        onClose={() => setSelectedOrderId(null)}
        onUpdateStatus={handleUpdateOrderStatus}
        onAddNote={handleAddOrderNote}
        onNotify={notify}
      />

      {/* Offline notice */}
      {!isOnline && (
        <div
          role="status"
          className="fixed bottom-20 lg:bottom-5 start-4 z-50 px-3.5 py-2 rounded-xl bg-amber-600 text-white text-xs font-medium flex items-center gap-2 shadow-lg"
        >
          <WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>حالت آفلاین — آخرین اطلاعات ذخیره‌شده نمایش داده می‌شود</span>
        </div>
      )}

      {/* Action toast */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-20 lg:bottom-5 end-4 z-50 px-4 py-2.5 rounded-xl text-xs font-medium shadow-lg ${
            toast.tone === 'error'
              ? 'bg-rose-700 text-white'
              : 'bg-slate-900 dark:bg-teal-700 text-white'
          }`}
        >
          {toast.message}
        </div>
      )}
    </div>
  );
}
