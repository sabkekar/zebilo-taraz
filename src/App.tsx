import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  CheckSquare,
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
  ExpenseCategory,
  FinanceExpense,
  FinanceHistoryEntry,
  FinanceMiscIncome,
  InventoryIssue,
  InventoryIssueStatus,
  InventoryIssueType,
  InventoryMovement,
  InventoryMovementType,
  MiscIncomeCategory,
  NavTab,
  OkalaSyncRun,
  Order,
  OrderExtraCosts,
  OrderFulfillmentType,
  OrderIssue,
  OrderIssueSeverity,
  OrderIssueStatus,
  OrderIssueType,
  OrderItemCostRecord,
  OrderOpStatus,
  OrderOps,
  OrderOpsBoardItem,
  OrderOpsHistoryEntry,
  OrderStatus,
  Product,
  PurchaseInvoice,
  PurchaseItemInput,
  PurchaseStatus,
  StoreConnection,
  StorePagination,
  Supplier,
  SupplierPayment,
  SupplierPaymentMethod,
  TaskItem,
  TaskPriority,
  TaskStaffMember,
} from './types';
import { DEMO_PRODUCTS, STORE_OWNER_AVATAR, generateDemoOrders } from './data/demoData';
import { buildDemoFinanceDataset } from './data/demoFinance';
import { buildDemoProcurementDataset } from './data/demoProcurement';
import { buildDemoInventoryDataset } from './data/demoInventory';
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
import {
  isProductLowStock,
  normalizeStoreCurrencyCode,
} from './utils/currency';
import { OverviewView } from './components/OverviewView';
import { TasksView } from './components/TasksView';
import { OrdersView, type OrderViewMode } from './components/OrdersView';
import {
  DEFAULT_ORDER_OPS_BOARD_FILTERS,
  type OrderOpsBoardFilters,
} from './components/OrderOpsBoard';
import { ReportsView } from './components/ReportsView';
import { FinanceWorkspace } from './components/FinanceWorkspace';
import { ProductsView } from './components/ProductsView';
import { ProcurementWorkspace } from './components/ProcurementWorkspace';
import { InventoryWorkspace } from './components/InventoryWorkspace';
import { SettingsView } from './components/SettingsView';
import {
  OrderDetailSheet,
  type IssueConflictState,
  type OpsConflictState,
  type OrderDetailTab,
} from './components/OrderDetailSheet';
import {
  ORDER_FULFILLMENT_LABELS,
  ORDER_ISSUE_STATUS_LABELS,
  ORDER_ISSUE_TYPE_LABELS,
  ORDER_OP_STATUS_LABELS,
  buildDemoOrderOpsDataset,
  canChangeFulfillmentType,
  computeOrderOpsSla,
  validateIssueUpdate,
  validateOrderOpTransition,
} from './utils/orderOps';
import { computeOrderProfit } from './utils/finance';
import {
  applyLatestPurchaseCostsToOrderCosts,
  calculatePurchaseInvoiceTotals,
  enrichSuppliersWithStats,
  recalculatePurchasePaymentState,
  syncPurchaseLinkedExpense,
} from './utils/procurement';
import {
  buildOrderDispatchMovements,
  buildPurchaseReceiptMovements,
  buildPurchaseReversalMovements,
  buildSingleMovementReversal,
  directionForMovementType,
  isPurchaseReceived,
} from './utils/inventory';
import {
  applyPurchaseCostsToOrders,
  canUseTarazBackend,
  changePurchaseStatus,
  createFinanceExpense,
  createFinanceMiscIncome,
  createInventoryIssue,
  createInventoryMovement,
  createOrderIssue,
  createPurchase,
  createSupplier,
  createSupplierPayment,
  createTask,
  deleteFinanceExpense,
  deleteFinanceMiscIncome,
  deleteSupplierPayment,
  dispatchOrderFromWarehouse,
  fetchFinanceExpenseHistory,
  fetchFinanceExpenses,
  fetchFinanceItemCosts,
  fetchFinanceMiscIncome,
  fetchFinanceMiscIncomeHistory,
  fetchInventoryIssueHistory,
  fetchInventoryIssues,
  fetchInventoryMovementHistory,
  fetchInventoryMovements,
  fetchInventoryReconciliation,
  fetchOrderDetail,
  fetchOrderIssues,
  fetchOrderOpsBoard,
  fetchOrderOpsHistory,
  fetchPurchaseHistory,
  fetchPurchases,
  fetchSupplierHistory,
  fetchSupplierPayments,
  fetchSuppliers,
  fetchTasksList,
  fetchTasksMeta,
  isTarazApiError,
  isVersionConflictError,
  receivePurchaseToWarehouse,
  restoreFinanceExpense,
  restoreFinanceMiscIncome,
  returnOrderItemToWarehouse,
  reverseInventoryMovement,
  reversePurchaseReceiptInWarehouse,
  saveOrderCosts,
  updateFinanceExpense,
  updateFinanceMiscIncome,
  updateInventoryIssue,
  updateOrderIssue,
  updateOrderOps,
  updatePurchase,
  updateSupplier,
  uploadInventoryIssueImage,
} from './lib/tarazClient';
import { useOnlineStatus } from './hooks/usePWAInstall';
import {
  consumePendingNativeOrderId,
  getSavedFcmToken,
  initializeNativePushListeners,
  registerTokenWithZebiloPlugin,
  showBrowserNotification,
} from './lib/pushNotifications';
import {
  fetchServerEnvStatus,
  getWpPluginConfig,
  isWpPluginMode,
  wooFetchOrderNotes,
  wooLoadOrdersPage,
  wooLoadProductsPage,
  wooSyncStore,
  wooTestConnection,
  wooUpdateOrder,
  wooUpdateProduct,
  wpLoginWithAppPassword,
  wpLogoutSession,
} from './lib/wooClient';
import {
  type BackgroundMonitorSettings,
  loadBackgroundMonitorSettings,
  playOrderAlertChime,
  saveBackgroundMonitorSettings,
} from './lib/backgroundMonitor';

const STORAGE_THEME_KEY = 'taraz_theme';
const STORAGE_CURRENCY_KEY = 'taraz_currency';
const STORAGE_CONN_KEY = 'taraz_woo_connection';

const NAV_ITEMS: { key: NavTab; label: string; mobileLabel?: string; icon: typeof LayoutDashboard }[] = [
  { key: 'overview', label: 'نمای کلی', icon: LayoutDashboard },
  { key: 'tasks', label: 'وظایف', icon: CheckSquare },
  { key: 'orders', label: 'سفارش‌ها', icon: ShoppingBag },
  { key: 'reports', label: 'مالی و گزارش‌ها', mobileLabel: 'مالی', icon: BarChart3 },
  { key: 'products', label: 'محصولات', icon: Package },
  { key: 'settings', label: 'تنظیمات', icon: Settings },
];

const DEFAULT_CONNECTION: StoreConnection = {
  mode: 'demo',
  authMode: 'none',
  siteUrl: '',
  consumerKey: '',
  consumerSecret: '',
  storeName: 'فروشگاه نمونه تراز',
  storeCurrencyCode: 'IRT',
  pushSecret: '',
  rememberOnDevice: false,
  lastSyncedAt: null,
};

function purgeLegacyStoredKeys(): void {
  try {
    // Raw WooCommerce API keys are no longer stored on devices.
    localStorage.removeItem(STORAGE_CONN_KEY);
  } catch {
    // Ignore storage errors
  }
}

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [range, setRange] = useState<DateRangeKey>('30d');
  const [orderStatusFilter, setOrderStatusFilter] = useState<OrderStatus | 'all'>('all');
  const [orderSearchQuery, setOrderSearchQuery] = useState('');
  const [orderViewMode, setOrderViewMode] = useState<OrderViewMode>('list');
  const [selectedOrderId, setSelectedOrderId] = useState<number | null>(null);
  const [selectedOrderInitialTab, setSelectedOrderInitialTab] = useState<OrderDetailTab>('summary');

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

  const [connection, setConnection] = useState<StoreConnection>(DEFAULT_CONNECTION);
  const [envStatus, setEnvStatus] = useState<{ configured: boolean; siteUrl?: string; storeName?: string }>({
    configured: false,
  });
  const [orders, setOrders] = useState<Order[]>(() => generateDemoOrders());
  const [products, setProducts] = useState<Product[]>(DEMO_PRODUCTS);
  const [pagination, setPagination] = useState<StorePagination | null>(null);
  const [loadingMoreOrders, setLoadingMoreOrders] = useState(false);
  const [loadingMoreProducts, setLoadingMoreProducts] = useState(false);
  const [loadingOrderNotes, setLoadingOrderNotes] = useState(false);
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

  // Stage 2.2.ت: Order Operations Board & Detail state (single initial demo build)
  const initialDemoOpsRef = useRef<ReturnType<typeof buildDemoOrderOpsDataset> | null>(null);
  if (initialDemoOpsRef.current === null) {
    initialDemoOpsRef.current = buildDemoOrderOpsDataset(orders);
  }
  const [opsWindowDays, setOpsWindowDays] = useState<number>(14);
  const [opsBoardFilters, setOpsBoardFilters] = useState<OrderOpsBoardFilters>(
    DEFAULT_ORDER_OPS_BOARD_FILTERS,
  );
  const [opsBoardItems, setOpsBoardItems] = useState<OrderOpsBoardItem[]>(
    () => initialDemoOpsRef.current!.items,
  );
  const [opsStaff, setOpsStaff] = useState<TaskStaffMember[]>(
    () => initialDemoOpsRef.current!.staff,
  );
  const [opsIssuesByOrder, setOpsIssuesByOrder] = useState<Record<number, OrderIssue[]>>(
    () => initialDemoOpsRef.current!.issuesByOrder,
  );
  const [opsHistoryByOrder, setOpsHistoryByOrder] = useState<Record<number, OrderOpsHistoryEntry[]>>(
    () => initialDemoOpsRef.current!.historyByOrder,
  );
  const [opsTasksByOrder, setOpsTasksByOrder] = useState<Record<number, TaskItem[]>>(
    () => initialDemoOpsRef.current!.tasksByOrder,
  );
  const [opsBoardLoading, setOpsBoardLoading] = useState(false);
  const [opsBoardError, setOpsBoardError] = useState<string | null>(null);
  const [opsDetailLoading, setOpsDetailLoading] = useState(false);
  const [opsDetailError, setOpsDetailError] = useState<string | null>(null);
  const [opsBusyOrderIds, setOpsBusyOrderIds] = useState<Set<number>>(() => new Set());
  const [savingIssueId, setSavingIssueId] = useState<number | null>(null);
  const [creatingIssue, setCreatingIssue] = useState(false);
  const [creatingTaskForIssueId, setCreatingTaskForIssueId] = useState<number | null>(null);
  const [opsConflict, setOpsConflict] = useState<OpsConflictState | null>(null);
  const [issueConflict, setIssueConflict] = useState<IssueConflictState | null>(null);
  const demoIssueSeqRef = useRef<number>(500);
  const demoHistorySeqRef = useRef<number>(5000);
  const demoTaskSeqRef = useRef<number>(-1000);

  // Stage 3: Financial Management & Profit Calculation state
  const initialDemoFinanceRef = useRef<ReturnType<typeof buildDemoFinanceDataset> | null>(null);
  if (initialDemoFinanceRef.current === null) {
    initialDemoFinanceRef.current = buildDemoFinanceDataset(orders);
  }
  const [financeExpenses, setFinanceExpenses] = useState<FinanceExpense[]>(
    () => initialDemoFinanceRef.current!.expenses,
  );
  const [financeMiscIncome, setFinanceMiscIncome] = useState<FinanceMiscIncome[]>(
    () => initialDemoFinanceRef.current!.miscIncome,
  );
  const [financeItemCosts, setFinanceItemCosts] = useState<OrderItemCostRecord[]>(
    () => initialDemoFinanceRef.current!.itemCosts,
  );
  const [financeExtraCosts, setFinanceExtraCosts] = useState<Record<number, OrderExtraCosts>>(
    () => initialDemoFinanceRef.current!.extraCostsMap,
  );
  const [financeExpHistory, setFinanceExpHistory] = useState<Record<number, FinanceHistoryEntry[]>>(
    () => initialDemoFinanceRef.current!.historyByExpense,
  );
  const [financeIncHistory, setFinanceIncHistory] = useState<Record<number, FinanceHistoryEntry[]>>(
    () => initialDemoFinanceRef.current!.historyByIncome,
  );
  const [financeLoading, setFinanceLoading] = useState(false);
  const [financeSaving, setFinanceSaving] = useState(false);
  const demoExpenseSeqRef = useRef<number>(900);
  const demoIncomeSeqRef = useRef<number>(900);
  const demoFinanceHistSeqRef = useRef<number>(9000);

  // Stage 4: Procurement, Suppliers, Purchase Invoices & Supplier Payments state
  const [productsViewMode, setProductsViewMode] = useState<'inventory' | 'procurement' | 'warehouse'>('inventory');
  const initialDemoProcRef = useRef<ReturnType<typeof buildDemoProcurementDataset> | null>(null);
  if (initialDemoProcRef.current === null) {
    initialDemoProcRef.current = buildDemoProcurementDataset();
  }
  const [procSuppliers, setProcSuppliers] = useState<Supplier[]>(
    () => initialDemoProcRef.current!.suppliers,
  );
  const [procPurchases, setProcPurchases] = useState<PurchaseInvoice[]>(
    () => initialDemoProcRef.current!.purchases,
  );
  const [procPayments, setProcPayments] = useState<SupplierPayment[]>(
    () => initialDemoProcRef.current!.payments,
  );
  const [procPurchaseHistory, setProcPurchaseHistory] = useState<
    Record<number, FinanceHistoryEntry[]>
  >(() => initialDemoProcRef.current!.historyByPurchase);
  const [procSupplierHistory, setProcSupplierHistory] = useState<
    Record<number, FinanceHistoryEntry[]>
  >(() => initialDemoProcRef.current!.historyBySupplier);
  const [procLoading, setProcLoading] = useState(false);
  const [procSaving, setProcSaving] = useState(false);
  const demoSupplierSeqRef = useRef<number>(50);
  const demoPurchaseSeqRef = useRef<number>(1100);
  const demoPaymentSeqRef = useRef<number>(3100);
  const demoProcHistSeqRef = useRef<number>(15000);

  // Stage 5: Internal Warehouse Ledger, Waste/Discrepancies & Read-Only Reconciliation state
  const initialDemoInvRef = useRef<ReturnType<typeof buildDemoInventoryDataset> | null>(null);
  if (initialDemoInvRef.current === null) {
    initialDemoInvRef.current = buildDemoInventoryDataset();
  }
  const [invMovements, setInvMovements] = useState<InventoryMovement[]>(
    () => initialDemoInvRef.current!.movements,
  );
  const [invIssues, setInvIssues] = useState<InventoryIssue[]>(
    () => initialDemoInvRef.current!.issues,
  );
  const [invMovHistory, setInvMovHistory] = useState<Record<number, FinanceHistoryEntry[]>>(
    () => initialDemoInvRef.current!.historyByMovement,
  );
  const [invIssueHistory, setInvIssueHistory] = useState<Record<number, FinanceHistoryEntry[]>>(
    () => initialDemoInvRef.current!.historyByIssue,
  );
  const [invLastOkalaRun, setInvLastOkalaRun] = useState<OkalaSyncRun | null>(
    () => initialDemoInvRef.current!.lastOkalaRun,
  );
  const [invLoading, setInvLoading] = useState(false);
  const [invSaving, setInvSaving] = useState(false);
  const demoInvMovSeqRef = useRef<number>(200);
  const demoInvIssueSeqRef = useRef<number>(100);
  const demoInvHistSeqRef = useRef<number>(25000);

  const isLiveOpsBackend = canUseTarazBackend(connection);
  const isFinanceOwner = connection.mode !== 'live' || connection.wpUser?.role !== 'manager';
  const currentUserId = connection.wpUser?.id ?? 1;
  const currentUserName = connection.wpUser?.displayName ?? 'احمد پوررستمی';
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

  // Handle ?order=ID deep links and cold-start native notification taps
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const rawOrder = Number(params.get('order'));
    const nativeOrder = consumePendingNativeOrderId();
    const targetOrder = Number.isInteger(rawOrder) && rawOrder > 0 ? rawOrder : nativeOrder;
    if (targetOrder) {
      setActiveTab('orders');
      setSelectedOrderId(targetOrder);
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

  // Purge any legacy stored API keys; auto-sync inside wp-admin plugin; discover server env on web.
  useEffect(() => {
    purgeLegacyStoredKeys();

    const wpCfg = getWpPluginConfig();
    if (wpCfg) {
      const wpConn: StoreConnection = {
        mode: 'live',
        authMode: 'wp-plugin',
        siteUrl: wpCfg.siteUrl,
        consumerKey: '',
        consumerSecret: '',
        storeName: wpCfg.storeName || 'فروشگاه زبیلو',
        storeCurrencyCode: normalizeStoreCurrencyCode(wpCfg.currency),
        storeTimezone: wpCfg.storeTimezone,
        storeToday: wpCfg.storeToday,
        usesWpPlugin: true,
        pushSecret: '',
        rememberOnDevice: false,
        useServerEnv: false,
        wpUser: wpCfg.currentUser ?? null,
        lastSyncedAt: null,
      };
      void syncLiveStore(wpConn, true);
      return;
    }

    void fetchServerEnvStatus().then((status) => {
      setEnvStatus({
        configured: Boolean(status.configured),
        siteUrl: status.siteUrl,
        storeName: status.storeName,
      });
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
      setPagination(data.pagination ?? null);
      const detectedCurrency = data.storeCurrency
        ? normalizeStoreCurrencyCode(data.storeCurrency)
        : conn.storeCurrencyCode;
      const updatedConn: StoreConnection = {
        ...conn,
        mode: 'live',
        storeCurrencyCode: detectedCurrency,
        lastSyncedAt: data.syncedAt ?? new Date().toISOString(),
      };
      if (connectionRef.current.mode !== 'live' || connectionRef.current.siteUrl !== updatedConn.siteUrl) {
        setFinanceExpenses([]);
        setFinanceMiscIncome([]);
        setFinanceItemCosts([]);
        setFinanceExtraCosts({});
        setFinanceExpHistory({});
        setFinanceIncHistory({});
        setProcSuppliers([]);
        setProcPurchases([]);
        setProcPayments([]);
        setProcPurchaseHistory({});
        setProcSupplierHistory({});
        setInvMovements([]);
        setInvIssues([]);
        setInvMovHistory({});
        setInvIssueHistory({});
        setInvLastOkalaRun(null);
      }
      setConnection(updatedConn);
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

  // Lazy-load order notes only when opening an order sheet (eliminates N+1 DB queries).
  useEffect(() => {
    if (selectedOrderId === null || connection.mode !== 'live') return;
    const target =
      orders.find((o) => o.id === selectedOrderId) ??
      opsBoardItems.find((i) => i.order.id === selectedOrderId)?.order;
    if (!target || target.notesLoaded) return;

    let cancelled = false;
    setLoadingOrderNotes(true);
    void wooFetchOrderNotes(
      {
        siteUrl: connection.siteUrl,
        consumerKey: connection.consumerKey,
        consumerSecret: connection.consumerSecret,
        useServerEnv: connection.useServerEnv,
      },
      selectedOrderId,
    )
      .then((notes) => {
        if (cancelled) return;
        setOrders((prev) =>
          prev.map((o) => (o.id === selectedOrderId ? { ...o, notes, notesLoaded: true } : o)),
        );
        setOpsBoardItems((prev) =>
          prev.map((i) =>
            i.order.id === selectedOrderId
              ? { ...i, order: { ...i.order, notes, notesLoaded: true } }
              : i,
          ),
        );
      })
      .catch(() => {
        // Ignore silent note fetch errors (e.g. restricted key)
      })
      .finally(() => {
        if (!cancelled) setLoadingOrderNotes(false);
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedOrderId, connection.mode]);

  const handleLoadMoreOrders = async () => {
    if (!pagination?.orders.hasMore || loadingMoreOrders || connection.mode !== 'live') return;
    setLoadingMoreOrders(true);
    try {
      const nextPage = pagination.orders.page + 1;
      const res = await wooLoadOrdersPage(
        {
          siteUrl: connection.siteUrl,
          consumerKey: connection.consumerKey,
          consumerSecret: connection.consumerSecret,
          useServerEnv: connection.useServerEnv,
        },
        nextPage,
        pagination.orders.perPage,
      );
      setOrders((prev) => {
        const seen = new Set(prev.map((o) => o.id));
        const extra = res.orders.filter((o) => !seen.has(o.id));
        return [...prev, ...extra];
      });
      setPagination((prev) => (prev ? { ...prev, orders: res.pagination } : null));
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خطا در دریافت صفحه بعدی سفارش‌ها.', 'error');
    } finally {
      setLoadingMoreOrders(false);
    }
  };

  const handleLoadMoreProducts = async () => {
    if (!pagination?.products.hasMore || loadingMoreProducts || connection.mode !== 'live') return;
    setLoadingMoreProducts(true);
    try {
      const nextPage = pagination.products.page + 1;
      const res = await wooLoadProductsPage(
        {
          siteUrl: connection.siteUrl,
          consumerKey: connection.consumerKey,
          consumerSecret: connection.consumerSecret,
          useServerEnv: connection.useServerEnv,
        },
        nextPage,
        pagination.products.perPage,
      );
      setProducts((prev) => {
        const seen = new Set(prev.map((p) => p.id));
        const extra = res.products.filter((p) => !seen.has(p.id));
        return [...prev, ...extra];
      });
      setPagination((prev) => (prev ? { ...prev, products: res.pagination } : null));
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خطا در دریافت صفحه بعدی محصولات.', 'error');
    } finally {
      setLoadingMoreProducts(false);
    }
  };

  const handleWpLogin = async (cfg: {
    siteUrl: string;
    username: string;
    applicationPassword: string;
  }) => {
    setSyncing(true);
    try {
      const login = await wpLoginWithAppPassword(cfg);
      const nextConn: StoreConnection = {
        mode: 'live',
        authMode: 'wp-session',
        siteUrl: login.siteUrl,
        consumerKey: '',
        consumerSecret: '',
        storeName: login.storeName || envStatus.storeName || 'فروشگاه زبیلو',
        storeCurrencyCode: normalizeStoreCurrencyCode(login.storeCurrency),
        storeTimezone: login.storeTimezone,
        storeToday: login.storeToday,
        usesWpPlugin: login.usesWpPlugin,
        pushSecret: '',
        rememberOnDevice: false,
        useServerEnv: login.hasServerWooEnv,
        wpUser: login.user,
        lastSyncedAt: null,
      };
      await syncLiveStore(nextConn, false);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خطا در ورود با حساب وردپرس.', 'error');
      setSyncing(false);
    }
  };

  const handleWpLogout = async () => {
    await wpLogoutSession(connection.siteUrl);
    knownOrderIdsRef.current = null;
    const freshOrders = generateDemoOrders();
    setPagination(null);
    setConnection(DEFAULT_CONNECTION);
    setOrders(freshOrders);
    setProducts(DEMO_PRODUCTS);
    setSelectedOrderId(null);
    setOpsBoardFilters(DEFAULT_ORDER_OPS_BOARD_FILTERS);
    initDemoOpsState(freshOrders);
    initDemoFinanceState(freshOrders);
    initDemoProcurementState();
    initDemoInventoryState();
    notify('خروج امن انجام شد و نشست شما باطل گردید.', 'success');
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
      authMode: 'api-key-session',
      siteUrl: cfg.siteUrl,
      consumerKey: cfg.consumerKey,
      consumerSecret: cfg.consumerSecret,
      storeName: cfg.storeName,
      storeCurrencyCode: 'IRT',
      pushSecret: cfg.pushSecret,
      rememberOnDevice: false,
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
    purgeLegacyStoredKeys();
    if (connection.mode === 'live' && !isWpPluginMode()) {
      void wpLogoutSession(connection.siteUrl);
    }
    const freshOrders = generateDemoOrders();
    setPagination(null);
    setConnection(DEFAULT_CONNECTION);
    setOrders(freshOrders);
    setProducts(DEMO_PRODUCTS);
    setSelectedOrderId(null);
    setOpsBoardFilters(DEFAULT_ORDER_OPS_BOARD_FILTERS);
    initDemoOpsState(freshOrders);
    initDemoFinanceState(freshOrders);
    initDemoProcurementState();
    initDemoInventoryState();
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
      setOpsBoardItems((prev) =>
        prev.map((item) =>
          item.order.id === orderId ? { ...item, order: { ...item.order, status } } : item,
        ),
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
      const newNote = {
        id: `note-${Date.now()}`,
        text: note,
        createdAt: new Date().toISOString(),
        customerNote,
      };
      setOrders((prev) =>
        prev.map((order) =>
          order.id === orderId
            ? {
                ...order,
                notes: [newNote, ...order.notes],
              }
            : order,
        ),
      );
      setOpsBoardItems((prev) =>
        prev.map((item) =>
          item.order.id === orderId
            ? {
                ...item,
                order: {
                  ...item.order,
                  notes: [newNote, ...item.order.notes],
                },
              }
            : item,
        ),
      );
      notify(customerNote ? 'یادداشت ثبت و برای مشتری ارسال شد.' : 'یادداشت داخلی سفارش ثبت شد.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خطا در ثبت یادداشت.', 'error');
    } finally {
      setSavingOrder(false);
    }
  };

  // --- Stage 2.2.ت: Order Operations Board & Issues Helpers ---
  const initDemoOpsState = (sourceOrders: Order[]) => {
    const demo = buildDemoOrderOpsDataset(sourceOrders);
    setOpsBoardItems(demo.items);
    setOpsStaff(demo.staff);
    setOpsIssuesByOrder(demo.issuesByOrder);
    setOpsHistoryByOrder(demo.historyByOrder);
    setOpsTasksByOrder(demo.tasksByOrder);
    setOpsBoardError(null);
    setOpsDetailError(null);
    setOpsConflict(null);
    setIssueConflict(null);
  };

  const loadLiveOpsBoard = async (
    conn: StoreConnection,
    days = opsWindowDays,
    issueType: OrderOpsBoardFilters['issueType'] = opsBoardFilters.issueType,
  ) => {
    setOpsBoardLoading(true);
    setOpsBoardError(null);
    try {
      const [boardRes, metaRes] = await Promise.all([
        fetchOrderOpsBoard(conn, {
          days,
          issueType: issueType !== 'all' ? issueType : undefined,
        }),
        fetchTasksMeta(conn).catch(() => null),
      ]);
      setOpsBoardItems(Array.isArray(boardRes.items) ? boardRes.items : []);
      if (metaRes?.staff) {
        setOpsStaff(metaRes.staff);
      }
    } catch (err) {
      const message =
        isTarazApiError(err) && err.status === 404
          ? 'مسیرهای عملیات سفارش‌ها روی سرور یافت نشد. از نصب و فعال بودن افزونه تراز نسخه ۱.۳ روی وردپرس مطمئن شوید.'
          : err instanceof Error
            ? err.message
            : 'خطا در دریافت برد عملیات سفارش‌ها.';
      setOpsBoardError(message);
    } finally {
      setOpsBoardLoading(false);
    }
  };

  const loadLiveOrderOpsDetails = async (conn: StoreConnection, orderId: number) => {
    setOpsDetailLoading(true);
    setOpsDetailError(null);
    try {
      const [detailSettled, issuesSettled, historySettled, tasksSettled] = await Promise.allSettled([
        fetchOrderDetail(conn, orderId),
        fetchOrderIssues(conn, orderId),
        fetchOrderOpsHistory(conn, orderId),
        fetchTasksList(conn, { linkedOrderId: orderId, perPage: 50 }),
      ]);

      if (detailSettled.status === 'fulfilled' && detailSettled.value?.ops) {
        const detailRes = detailSettled.value;
        setOpsBoardItems((prev) => {
          const exists = prev.some((i) => i.order.id === orderId);
          if (exists) {
            return prev.map((i) =>
              i.order.id === orderId
                ? { order: detailRes.order ?? i.order, ops: detailRes.ops }
                : i,
            );
          }
          return [{ order: detailRes.order, ops: detailRes.ops }, ...prev];
        });
      }
      if (issuesSettled.status === 'fulfilled' && issuesSettled.value?.issues) {
        setOpsIssuesByOrder((prev) => ({ ...prev, [orderId]: issuesSettled.value.issues }));
      }
      if (historySettled.status === 'fulfilled' && historySettled.value?.history) {
        setOpsHistoryByOrder((prev) => ({ ...prev, [orderId]: historySettled.value.history }));
      }
      if (tasksSettled.status === 'fulfilled' && tasksSettled.value?.tasks) {
        setOpsTasksByOrder((prev) => ({ ...prev, [orderId]: tasksSettled.value.tasks }));
      }

      const firstError =
        detailSettled.status === 'rejected'
          ? detailSettled.reason
          : issuesSettled.status === 'rejected'
            ? issuesSettled.reason
            : historySettled.status === 'rejected'
              ? historySettled.reason
              : null;

      if (firstError) {
        const message =
          isTarazApiError(firstError) && firstError.status === 404
            ? 'اطلاعات عملیات این سفارش روی سرور یافت نشد (نسخه افزونه وردپرس را بررسی کنید).'
            : firstError instanceof Error
              ? firstError.message
              : 'خطا در دریافت جزئیات عملیات سفارش.';
        setOpsDetailError(message);
      }
    } finally {
      setOpsDetailLoading(false);
    }
  };

  // Load board when switching to Operations Board or changing window / server issueType filter
  useEffect(() => {
    if (isLiveOpsBackend) {
      if (orderViewMode === 'board' || selectedOrderId !== null) {
        void loadLiveOpsBoard(connection, opsWindowDays, opsBoardFilters.issueType);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLiveOpsBackend, orderViewMode, opsWindowDays, opsBoardFilters.issueType]);

  // Keep demo ops dataset initialized if orders list resets in demo mode
  useEffect(() => {
    if (!isLiveOpsBackend && connection.mode === 'demo' && opsBoardItems.length === 0 && orders.length > 0) {
      initDemoOpsState(orders);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLiveOpsBackend, connection.mode, orders.length]);

  // Load live order ops detail/issues/history/linkedTasks whenever OrderDetailSheet opens
  useEffect(() => {
    if (selectedOrderId === null || !isLiveOpsBackend) return;
    void loadLiveOrderOpsDetails(connection, selectedOrderId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedOrderId, isLiveOpsBackend]);

  const setOrderBusy = (orderId: number, busy: boolean) => {
    setOpsBusyOrderIds((prev) => {
      const next = new Set(prev);
      if (busy) next.add(orderId);
      else next.delete(orderId);
      return next;
    });
  };

  const applyServerOps = (orderId: number, serverOps: OrderOps) => {
    setOpsBoardItems((prev) =>
      prev.map((item) => (item.order.id === orderId ? { ...item, ops: serverOps } : item)),
    );
    setOpsConflict((prev) => (prev && prev.orderId === orderId ? null : prev));
  };

  const appendDemoHistory = (
    orderId: number,
    eventType: string,
    message: string,
    severity: 'info' | 'warning' | 'error' = 'info',
  ) => {
    const entry: OrderOpsHistoryEntry = {
      id: demoHistorySeqRef.current++,
      eventType,
      severity,
      actorId: connection.wpUser?.id ?? 1,
      actorName: connection.wpUser?.displayName ?? 'احمد پوررستمی',
      message,
      context: null,
      createdAt: new Date().toISOString(),
    };
    setOpsHistoryByOrder((prev) => ({
      ...prev,
      [orderId]: [entry, ...(prev[orderId] ?? [])],
    }));
  };

  const handleUpdateOrderOps = async (
    orderId: number,
    patch: {
      opStatus?: OrderOpStatus;
      fulfillmentType?: OrderFulfillmentType;
      assigneeUserId?: number | null;
      notes?: string;
      reason?: string;
      cancelReason?: string;
    },
  ): Promise<boolean> => {
    const currentItem = opsBoardItems.find((i) => i.order.id === orderId);
    const currentOps = currentItem?.ops ?? null;
    if (!currentOps) return false;

    // Client-side validation mirroring server rules
    if (patch.opStatus && patch.opStatus !== currentOps.opStatus) {
      const check = validateOrderOpTransition(
        currentOps.opStatus,
        patch.opStatus,
        patch.fulfillmentType ?? currentOps.fulfillmentType,
        patch.reason ?? '',
      );
      if (!check.ok) {
        notify(check.error, 'error');
        return false;
      }
    }
    if (patch.fulfillmentType && patch.fulfillmentType !== currentOps.fulfillmentType) {
      const check = canChangeFulfillmentType(currentOps.opStatus, patch.fulfillmentType);
      if (!check.ok) {
        notify(check.error, 'error');
        return false;
      }
    }

    setOrderBusy(orderId, true);
    try {
      if (isLiveOpsBackend) {
        const res = await updateOrderOps(connection, orderId, {
          expectedVersion: currentOps.version,
          ...patch,
        });
        applyServerOps(orderId, res.ops);
        void fetchOrderOpsHistory(connection, orderId)
          .then((h) => setOpsHistoryByOrder((prev) => ({ ...prev, [orderId]: h.history })))
          .catch(() => undefined);
        notify('اطلاعات عملیات سفارش با موفقیت ذخیره شد.', 'success');
        return true;
      }

      // Demo mode local mutation preserving write-once milestone timestamps
      const nowIso = new Date().toISOString();
      const nextStatus = patch.opStatus ?? currentOps.opStatus;
      const nextFulfillment = patch.fulfillmentType ?? currentOps.fulfillmentType;
      const nextAssigneeId =
        patch.assigneeUserId !== undefined ? patch.assigneeUserId : currentOps.assigneeUserId;
      const nextAssigneeName =
        nextAssigneeId === null
          ? null
          : opsStaff.find((s) => s.id === nextAssigneeId)?.displayName ?? currentOps.assigneeName;
      const stageChanged = nextStatus !== currentOps.opStatus;
      const stageEnteredAt = stageChanged ? nowIso : currentOps.stageEnteredAt;
      const sla = computeOrderOpsSla(nextStatus, nextFulfillment, stageEnteredAt, Date.now());

      const updatedOps: OrderOps = {
        ...currentOps,
        opStatus: nextStatus,
        fulfillmentType: nextFulfillment,
        assigneeUserId: nextAssigneeId,
        assigneeName: nextAssigneeName,
        notes: patch.notes !== undefined ? patch.notes : currentOps.notes,
        cancelReason:
          nextStatus === 'cancelled' && patch.cancelReason !== undefined
            ? patch.cancelReason
            : currentOps.cancelReason,
        opStartedAt:
          currentOps.opStartedAt ?? (nextStatus !== 'new' ? nowIso : null),
        opReadyAt:
          currentOps.opReadyAt ?? (nextStatus === 'ready' ? nowIso : null),
        opOutForDeliveryAt:
          currentOps.opOutForDeliveryAt ??
          (nextFulfillment === 'delivery' && nextStatus === 'out_for_delivery' ? nowIso : null),
        opDeliveredAt:
          currentOps.opDeliveredAt ?? (nextStatus === 'delivered' ? nowIso : null),
        opCancelledAt:
          currentOps.opCancelledAt ?? (nextStatus === 'cancelled' ? nowIso : null),
        statusChangedAt: stageChanged ? nowIso : currentOps.statusChangedAt,
        stageEnteredAt,
        stageElapsedMinutes: sla.stageElapsedMinutes,
        alertLevel: sla.alertLevel,
        alertThresholds: sla.alertThresholds,
        version: currentOps.version + 1,
        updatedAt: nowIso,
      };

      setOpsBoardItems((prev) =>
        prev.map((item) => (item.order.id === orderId ? { ...item, ops: updatedOps } : item)),
      );

      if (stageChanged) {
        const reasonSuffix = patch.reason ? ` — دلیل: ${patch.reason}` : '';
        appendDemoHistory(
          orderId,
          'order_op_status_changed',
          `مرحله داخلی از «${ORDER_OP_STATUS_LABELS[currentOps.opStatus]}» به «${ORDER_OP_STATUS_LABELS[nextStatus]}» تغییر یافت.${reasonSuffix}`,
          nextStatus === 'cancelled' ? 'warning' : 'info',
        );
      } else if (patch.assigneeUserId !== undefined) {
        appendDemoHistory(
          orderId,
          'order_assignee_changed',
          `مسئول سفارش به «${nextAssigneeName || 'بدون مسئول'}» تغییر یافت.`,
        );
      } else if (patch.fulfillmentType !== undefined) {
        appendDemoHistory(
          orderId,
          'order_fulfillment_changed',
          `روش تحویل به «${ORDER_FULFILLMENT_LABELS[nextFulfillment]}» تغییر یافت.`,
        );
      } else if (patch.notes !== undefined) {
        appendDemoHistory(orderId, 'order_ops_notes_updated', 'یادداشت داخلی عملیات به‌روزرسانی شد.');
      }

      notify('اطلاعات عملیات سفارش با موفقیت ذخیره شد.', 'success');
      return true;
    } catch (err) {
      if (isVersionConflictError(err)) {
        if (err.currentOps) {
          setOpsConflict({
            orderId,
            message: err.message,
            currentOps: err.currentOps,
          });
        } else if (isLiveOpsBackend) {
          void loadLiveOrderOpsDetails(connection, orderId);
          if (orderViewMode === 'board') {
            void loadLiveOpsBoard(connection, opsWindowDays, opsBoardFilters.issueType);
          }
        }
      }
      notify(err instanceof Error ? err.message : 'خطا در به‌روزرسانی عملیات سفارش.', 'error');
      return false;
    } finally {
      setOrderBusy(orderId, false);
    }
  };

  const handleTransitionOrder = async (
    orderId: number,
    nextStatus: OrderOpStatus,
    options?: { reason?: string; cancelReason?: string },
  ): Promise<boolean> => {
    return handleUpdateOrderOps(orderId, {
      opStatus: nextStatus,
      reason: options?.reason,
      cancelReason: options?.cancelReason,
    });
  };

  const handleCreateOrderIssue = async (
    orderId: number,
    payload: { issueType: OrderIssueType; severity: OrderIssueSeverity; description: string },
  ): Promise<boolean> => {
    setCreatingIssue(true);
    try {
      if (isLiveOpsBackend) {
        const res = await createOrderIssue(connection, orderId, payload);
        const existingIssues = opsIssuesByOrder[orderId];
        const nextList = [res.issue, ...(existingIssues ?? [])];
        const nextOpenCount = existingIssues
          ? nextList.filter((i) => i.status === 'open' || i.status === 'investigating').length
          : null;
        setOpsIssuesByOrder((prev) => ({
          ...prev,
          [orderId]: [res.issue, ...(prev[orderId] ?? [])],
        }));
        setOpsBoardItems((prev) =>
          prev.map((item) =>
            item.order.id === orderId
              ? {
                  ...item,
                  ops: {
                    ...item.ops,
                    openIssueCount:
                      nextOpenCount !== null ? nextOpenCount : item.ops.openIssueCount + 1,
                    stockShortage: res.flags.stockShortage,
                    priceChanged: res.flags.priceChanged,
                  },
                }
              : item,
          ),
        );
        void fetchOrderOpsHistory(connection, orderId)
          .then((h) => setOpsHistoryByOrder((prev) => ({ ...prev, [orderId]: h.history })))
          .catch(() => undefined);
        notify('مشکل جدید روی سفارش ثبت شد.', 'success');
        return true;
      }

      const nowIso = new Date().toISOString();
      const newIssue: OrderIssue = {
        id: demoIssueSeqRef.current++,
        orderId,
        issueType: payload.issueType,
        severity: payload.severity,
        description: payload.description,
        status: 'open',
        resolutionNote: '',
        createdBy: connection.wpUser?.id ?? 1,
        createdByName: connection.wpUser?.displayName ?? 'احمد پوررستمی',
        resolvedBy: null,
        resolvedByName: null,
        resolvedAt: null,
        version: 1,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      const nextList = [newIssue, ...(opsIssuesByOrder[orderId] ?? [])];
      const openList = nextList.filter((i) => i.status === 'open' || i.status === 'investigating');
      setOpsIssuesByOrder((prev) => ({ ...prev, [orderId]: nextList }));
      setOpsBoardItems((prev) =>
        prev.map((item) =>
          item.order.id === orderId
            ? {
                ...item,
                ops: {
                  ...item.ops,
                  openIssueCount: openList.length,
                  stockShortage: openList.some((i) => i.issueType === 'stock_shortage'),
                  priceChanged: openList.some((i) => i.issueType === 'price_change'),
                },
              }
            : item,
        ),
      );
      appendDemoHistory(
        orderId,
        'order_issue_created',
        `مشکل «${ORDER_ISSUE_TYPE_LABELS[payload.issueType]}» ثبت شد.`,
        'warning',
      );
      notify('مشکل جدید روی سفارش ثبت شد.', 'success');
      return true;
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خطا در ثبت مشکل سفارش.', 'error');
      return false;
    } finally {
      setCreatingIssue(false);
    }
  };

  const applyServerIssue = (
    orderId: number,
    serverIssue: OrderIssue,
    serverFlags?: { stockShortage: boolean; priceChanged: boolean },
  ) => {
    const existingList = opsIssuesByOrder[orderId] ?? [];
    const exists = existingList.some((i) => i.id === serverIssue.id);
    const nextList = exists
      ? existingList.map((i) => (i.id === serverIssue.id ? serverIssue : i))
      : [serverIssue, ...existingList];
    const openList = nextList.filter((i) => i.status === 'open' || i.status === 'investigating');

    setOpsIssuesByOrder((prev) => ({ ...prev, [orderId]: nextList }));
    setOpsBoardItems((boardPrev) =>
      boardPrev.map((item) =>
        item.order.id === orderId
          ? {
              ...item,
              ops: {
                ...item.ops,
                openIssueCount: openList.length,
                stockShortage: serverFlags
                  ? serverFlags.stockShortage
                  : openList.some((i) => i.issueType === 'stock_shortage'),
                priceChanged: serverFlags
                  ? serverFlags.priceChanged
                  : openList.some((i) => i.issueType === 'price_change'),
              },
            }
          : item,
      ),
    );
    setIssueConflict((prev) => (prev && prev.issueId === serverIssue.id ? null : prev));
  };

  const handleUpdateOrderIssue = async (
    orderId: number,
    issueId: number,
    patch: { status?: OrderIssueStatus; resolutionNote?: string; reason?: string },
  ): Promise<boolean> => {
    const existing = (opsIssuesByOrder[orderId] ?? []).find((i) => i.id === issueId);
    if (!existing) return false;
    if (patch.status) {
      const check = validateIssueUpdate(
        existing.status,
        patch.status,
        patch.resolutionNote ?? '',
        patch.reason ?? '',
      );
      if (!check.ok) {
        notify(check.error, 'error');
        return false;
      }
    }

    setSavingIssueId(issueId);
    try {
      if (isLiveOpsBackend) {
        const res = await updateOrderIssue(connection, issueId, {
          expectedVersion: existing.version,
          ...patch,
        });
        applyServerIssue(orderId, res.issue, res.flags);
        void fetchOrderOpsHistory(connection, orderId)
          .then((h) => setOpsHistoryByOrder((prev) => ({ ...prev, [orderId]: h.history })))
          .catch(() => undefined);
        notify('وضعیت مشکل سفارش به‌روزرسانی شد.', 'success');
        return true;
      }

      const nowIso = new Date().toISOString();
      const nextStatus = patch.status ?? existing.status;
      const isClosed = nextStatus === 'resolved' || nextStatus === 'dismissed';
      const updatedIssue: OrderIssue = {
        ...existing,
        status: nextStatus,
        resolutionNote: isClosed ? patch.resolutionNote ?? existing.resolutionNote : '',
        resolvedBy: isClosed ? connection.wpUser?.id ?? 1 : null,
        resolvedByName: isClosed ? connection.wpUser?.displayName ?? 'احمد پوررستمی' : null,
        resolvedAt: isClosed ? nowIso : null,
        version: existing.version + 1,
        updatedAt: nowIso,
      };
      applyServerIssue(orderId, updatedIssue);
      appendDemoHistory(
        orderId,
        'order_issue_updated',
        `وضعیت مشکل «${ORDER_ISSUE_TYPE_LABELS[existing.issueType]}» به «${ORDER_ISSUE_STATUS_LABELS[nextStatus]}» تغییر کرد.`,
        isClosed ? 'info' : 'warning',
      );
      notify('وضعیت مشکل سفارش به‌روزرسانی شد.', 'success');
      return true;
    } catch (err) {
      if (isVersionConflictError(err)) {
        if (err.currentIssue) {
          setIssueConflict({
            issueId,
            message: err.message,
            currentIssue: err.currentIssue,
          });
        } else if (isLiveOpsBackend) {
          void loadLiveOrderOpsDetails(connection, orderId);
          if (orderViewMode === 'board') {
            void loadLiveOpsBoard(connection, opsWindowDays, opsBoardFilters.issueType);
          }
        }
      }
      notify(err instanceof Error ? err.message : 'خطا در به‌روزرسانی مشکل سفارش.', 'error');
      return false;
    } finally {
      setSavingIssueId(null);
    }
  };

  const handleCreateFollowUpTask = async (
    orderId: number,
    payload: {
      issueId: number;
      title: string;
      notes: string;
      taskDate: string;
      priority: TaskPriority;
      assigneeUserId: number | null;
    },
  ): Promise<boolean> => {
    setCreatingTaskForIssueId(payload.issueId);
    try {
      if (isLiveOpsBackend) {
        await createTask(connection, {
          title: payload.title,
          notes: payload.notes,
          taskDate: payload.taskDate,
          priority: payload.priority,
          category: 'order_followup',
          assigneeUserId: payload.assigneeUserId,
          linkedOrderId: orderId,
        });
        const refreshed = await fetchTasksList(connection, { linkedOrderId: orderId, perPage: 50 });
        setOpsTasksByOrder((prev) => ({ ...prev, [orderId]: refreshed.tasks }));
        setOpsBoardItems((prev) =>
          prev.map((item) =>
            item.order.id === orderId
              ? {
                  ...item,
                  ops: {
                    ...item.ops,
                    linkedTaskCount: refreshed.tasks.length,
                    linkedOpenTaskCount: refreshed.tasks.filter(
                      (t) => t.status === 'todo' || t.status === 'in_progress',
                    ).length,
                  },
                }
              : item,
          ),
        );
        notify('وظیفه پیگیری با موفقیت ایجاد و به سفارش متصل شد.', 'success');
        return true;
      }

      const nowIso = new Date().toISOString();
      const assigneeName =
        payload.assigneeUserId === null
          ? null
          : opsStaff.find((s) => s.id === payload.assigneeUserId)?.displayName ?? null;
      const newTask: TaskItem = {
        id: demoTaskSeqRef.current--,
        title: payload.title,
        notes: payload.notes,
        taskDate: payload.taskDate,
        dueTime: null,
        priority: payload.priority,
        category: 'order_followup',
        status: 'todo',
        assigneeUserId: payload.assigneeUserId,
        assigneeName,
        completionNote: '',
        linkedOrderId: orderId,
        recurrenceRule: 'none',
        parentTaskId: null,
        postponeCount: 0,
        source: 'manual',
        completedAt: null,
        deletedAt: null,
        createdBy: 1,
        createdByName: 'احمد پوررستمی',
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      const nextTasks = [newTask, ...(opsTasksByOrder[orderId] ?? [])];
      setOpsTasksByOrder((prev) => ({ ...prev, [orderId]: nextTasks }));
      setOpsBoardItems((prev) =>
        prev.map((item) =>
          item.order.id === orderId
            ? {
                ...item,
                ops: {
                  ...item.ops,
                  linkedTaskCount: nextTasks.length,
                  linkedOpenTaskCount: nextTasks.filter(
                    (t) => t.status === 'todo' || t.status === 'in_progress',
                  ).length,
                },
              }
            : item,
        ),
      );
      appendDemoHistory(orderId, 'task_linked', `وظیفه پیگیری «${payload.title}» ثبت شد.`);
      notify('وظیفه پیگیری با موفقیت ایجاد و به سفارش متصل شد.', 'success');
      return true;
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خطا در ایجاد وظیفه پیگیری.', 'error');
      return false;
    } finally {
      setCreatingTaskForIssueId(null);
    }
  };

  const handleUpdateProduct = async (
    productId: number,
    newStock: number | null,
    newPriceInBaseCurrency: number,
    manageStock = true,
  ) => {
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
            manageStock,
            price: newPriceInBaseCurrency,
          },
        );
      }
      setProducts((prev) =>
        prev.map((p) =>
          p.id === productId
            ? {
                ...p,
                stockQuantity: newStock,
                manageStock: newStock !== null ? true : manageStock,
                stockStatus: newStock === 0 ? 'outofstock' : 'instock',
                price: newPriceInBaseCurrency,
              }
            : p,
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
    const lowStockCount = products.filter(isProductLowStock).length;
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
    () =>
      selectedOrderId !== null
        ? orders.find((o) => o.id === selectedOrderId) ??
          opsBoardItems.find((i) => i.order.id === selectedOrderId)?.order ??
          null
        : null,
    [orders, opsBoardItems, selectedOrderId],
  );

  const selectedOrderOps = useMemo(
    () =>
      selectedOrderId !== null
        ? opsBoardItems.find((i) => i.order.id === selectedOrderId)?.ops ?? null
        : null,
    [opsBoardItems, selectedOrderId],
  );

  const selectedOrderProfitBreakdown = useMemo(
    () =>
      selectedOrder
        ? computeOrderProfit(selectedOrder, financeItemCosts, financeExpenses, financeExtraCosts)
        : null,
    [selectedOrder, financeItemCosts, financeExpenses, financeExtraCosts],
  );

  const initDemoFinanceState = (sourceOrders: Order[]) => {
    const built = buildDemoFinanceDataset(sourceOrders);
    setFinanceExpenses(built.expenses);
    setFinanceMiscIncome(built.miscIncome);
    setFinanceItemCosts(built.itemCosts);
    setFinanceExtraCosts(built.extraCostsMap);
    setFinanceExpHistory(built.historyByExpense);
    setFinanceIncHistory(built.historyByIncome);
  };

  const loadLiveFinanceState = async (conn: StoreConnection, sourceOrders: Order[]) => {
    setFinanceLoading(true);
    try {
      const orderIds = sourceOrders.slice(0, 250).map((o) => o.id);
      const [expRes, incRes, costRes] = await Promise.all([
        fetchFinanceExpenses(conn, { includeDeleted: isFinanceOwner }),
        fetchFinanceMiscIncome(conn, { includeDeleted: isFinanceOwner }),
        fetchFinanceItemCosts(conn, orderIds),
      ]);
      if (expRes.ok && Array.isArray(expRes.expenses)) setFinanceExpenses(expRes.expenses);
      if (incRes.ok && Array.isArray(incRes.items)) setFinanceMiscIncome(incRes.items);
      if (costRes.ok) {
        if (Array.isArray(costRes.itemCosts)) setFinanceItemCosts(costRes.itemCosts);
        if (costRes.orderExtraCosts && typeof costRes.orderExtraCosts === 'object') {
          const normalized: Record<number, OrderExtraCosts> = {};
          for (const [k, v] of Object.entries(costRes.orderExtraCosts)) {
            normalized[Number(k)] = v;
          }
          setFinanceExtraCosts(normalized);
        }
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خطا در دریافت اطلاعات مالی.', 'error');
    } finally {
      setFinanceLoading(false);
    }
  };

  useEffect(() => {
    if (!isLiveOpsBackend) return;
    if (activeTab === 'reports' || selectedOrderId !== null) {
      void loadLiveFinanceState(connection, orders);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, isLiveOpsBackend, connection.siteUrl]);

  // --- Stage 4 Procurement Handlers ---
  const initDemoProcurementState = () => {
    const built = buildDemoProcurementDataset();
    setProcSuppliers(built.suppliers);
    setProcPurchases(built.purchases);
    setProcPayments(built.payments);
    setProcPurchaseHistory(built.historyByPurchase);
    setProcSupplierHistory(built.historyBySupplier);
  };

  const loadLiveProcurementState = async (conn: StoreConnection) => {
    setProcLoading(true);
    try {
      const [sups, purs, pays] = await Promise.all([
        fetchSuppliers(conn),
        fetchPurchases(conn),
        fetchSupplierPayments(conn),
      ]);
      setProcSuppliers(sups);
      setProcPurchases(purs);
      setProcPayments(pays);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خطا در دریافت اطلاعات خرید و تأمین کالا.', 'error');
    } finally {
      setProcLoading(false);
    }
  };

  useEffect(() => {
    if (!isLiveOpsBackend) return;
    if (activeTab === 'products' && productsViewMode === 'procurement') {
      void loadLiveProcurementState(connection);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, productsViewMode, isLiveOpsBackend, connection.siteUrl]);

  // --- Stage 5 Internal Warehouse Handlers ---
  const initDemoInventoryState = () => {
    const built = buildDemoInventoryDataset();
    setInvMovements(built.movements);
    setInvIssues(built.issues);
    setInvMovHistory(built.historyByMovement);
    setInvIssueHistory(built.historyByIssue);
    setInvLastOkalaRun(built.lastOkalaRun);
  };

  const loadLiveInventoryState = async (conn: StoreConnection) => {
    setInvLoading(true);
    try {
      const [movs, iss, recon] = await Promise.all([
        fetchInventoryMovements(conn, { limit: 300 }),
        fetchInventoryIssues(conn),
        fetchInventoryReconciliation(conn),
      ]);
      setInvMovements(movs);
      setInvIssues(iss);
      setInvLastOkalaRun(recon.lastOkalaRun ?? null);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خطا در دریافت اطلاعات انبار.', 'error');
    } finally {
      setInvLoading(false);
    }
  };

  useEffect(() => {
    if (!isLiveOpsBackend) return;
    if ((activeTab === 'products' && productsViewMode === 'warehouse') || selectedOrderId !== null) {
      void loadLiveInventoryState(connection);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, productsViewMode, selectedOrderId, isLiveOpsBackend, connection.siteUrl]);

  const opsByOrderId = useMemo(() => {
    const map: Record<number, OrderOps> = {};
    for (const item of opsBoardItems) {
      map[item.order.id] = item.ops;
    }
    return map;
  }, [opsBoardItems]);

  const receivedPurchaseIds = useMemo(() => {
    const set = new Set<number>();
    for (const p of procPurchases) {
      if (isPurchaseReceived(p.id, invMovements)) set.add(p.id);
    }
    return set;
  }, [procPurchases, invMovements]);

  const handleCreateInvMovement = async (payload: {
    wcProductId: number | null;
    productName: string;
    sku: string;
    movementType: Exclude<InventoryMovementType, 'purchase_reversal'>;
    quantity: number;
    movementDate: string;
    referenceCode: string;
    notes: string;
  }): Promise<boolean> => {
    setInvSaving(true);
    try {
      if (isLiveOpsBackend) {
        const res = await createInventoryMovement(connection, {
          ...payload,
          referenceType: 'manual',
        });
        setInvMovements((prev) => [res.movement, ...prev]);
        notify('گردش انبار داخلی با موفقیت ثبت شد.', 'success');
        return true;
      }
      const nowIso = new Date().toISOString();
      const newId = ++demoInvMovSeqRef.current;
      const dayKey = (payload.movementDate || nowIso).slice(0, 10);
      const row: InventoryMovement = {
        id: newId,
        wcProductId: payload.wcProductId,
        productName: payload.productName,
        sku: payload.sku,
        movementType: payload.movementType,
        direction: directionForMovementType(payload.movementType),
        quantity: payload.quantity,
        movementDate: payload.movementDate || nowIso,
        movementDay: dayKey,
        referenceType: 'manual',
        referenceId: null,
        referenceCode: payload.referenceCode || `MAN-${newId}`,
        reversesMovementId: null,
        status: 'posted',
        notes: payload.notes,
        version: 1,
        createdBy: currentUserId,
        createdByName: currentUserName,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      setInvMovements((prev) => [row, ...prev]);
      const hId = ++demoInvHistSeqRef.current;
      setInvMovHistory((prev) => ({
        ...prev,
        [newId]: [
          {
            id: hId,
            eventType: 'inventory_movement_created',
            severity: 'info',
            actorId: currentUserId,
            actorName: currentUserName,
            entityType: 'inventory_movement',
            entityId: String(newId),
            message: `ثبت دستی گردش «${payload.productName}» (${payload.quantity} عدد).`,
            context: { movementType: payload.movementType },
            createdAt: nowIso,
          },
        ],
      }));
      notify('گردش انبار داخلی ثبت شد (بدون تغییر موجودی ووکامرس).', 'success');
      return true;
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خطا در ثبت گردش انبار.', 'error');
      return false;
    } finally {
      setInvSaving(false);
    }
  };

  const handleReverseInvMovement = async (
    movement: InventoryMovement,
    reason: string,
  ): Promise<boolean> => {
    setInvSaving(true);
    try {
      if (isLiveOpsBackend) {
        const res = await reverseInventoryMovement(connection, movement.id, reason, movement.version);
        setInvMovements((prev) => [
          res.reversal,
          ...prev.map((m) => (m.id === res.original.id ? res.original : m)),
        ]);
        notify('ردیف اصلاحی/برگشتی ثبت شد و سابقه اصلی حفظ گردید.', 'success');
        return true;
      }
      const nextId = ++demoInvMovSeqRef.current;
      const { updatedOriginal, reversal } = buildSingleMovementReversal({
        original: movement,
        nextId,
        actorId: currentUserId,
        actorName: currentUserName,
        reason,
      });
      setInvMovements((prev) => [
        reversal,
        ...prev.map((m) => (m.id === updatedOriginal.id ? updatedOriginal : m)),
      ]);
      const nowIso = new Date().toISOString();
      const hId = ++demoInvHistSeqRef.current;
      setInvMovHistory((prev) => ({
        ...prev,
        [movement.id]: [
          {
            id: hId,
            eventType: 'inventory_movement_reversed',
            severity: 'warning',
            actorId: currentUserId,
            actorName: currentUserName,
            entityType: 'inventory_movement',
            entityId: String(movement.id),
            message: `اصلاح/برگشت با ردیف #${nextId} — دلیل: ${reason}`,
            context: { reversalId: nextId },
            createdAt: nowIso,
          },
          ...(prev[movement.id] ?? []),
        ],
      }));
      notify('ردیف برگشتی ثبت شد و موجودی داخلی اصلاح گردید.', 'success');
      return true;
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خطا در ثبت برگشت گردش.', 'error');
      return false;
    } finally {
      setInvSaving(false);
    }
  };

  const handleReceivePurchaseToWarehouse = async (purchase: PurchaseInvoice): Promise<void> => {
    setInvSaving(true);
    try {
      if (isLiveOpsBackend) {
        const res = await receivePurchaseToWarehouse(connection, purchase.id);
        await loadLiveInventoryState(connection);
        if (res.createdCount > 0) {
          notify(`${formatNumber(res.createdCount)} ردیف رسید ورود انبار ثبت شد.`, 'success');
        } else {
          notify('اقلام این فاکتور خرید قبلاً رسید شده‌اند.', 'success');
        }
        return;
      }
      const { created, skippedCount } = buildPurchaseReceiptMovements({
        purchase,
        existingMovements: invMovements,
        nextIdStart: demoInvMovSeqRef.current + 1,
        actorId: currentUserId,
        actorName: currentUserName,
      });
      if (created.length === 0) {
        notify(
          purchase.status !== 'confirmed' && purchase.status !== 'paid'
            ? 'فقط فاکتورهای تأییدشده یا تسویه‌شده قابل رسید انبار هستند.'
            : 'رسید ورود این فاکتور قبلاً ثبت شده است.',
          'error',
        );
        return;
      }
      demoInvMovSeqRef.current += created.length;
      setInvMovements((prev) => [...created, ...prev]);
      notify(
        `رسید ورود انبار برای ${formatNumber(created.length)} قلم ثبت شد${skippedCount > 0 ? ` (${formatNumber(skippedCount)} تکراری رد شد)` : ''}.`,
        'success',
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خطا در ثبت رسید ورود انبار.', 'error');
    } finally {
      setInvSaving(false);
    }
  };

  const handleReversePurchaseReceipt = async (
    purchase: PurchaseInvoice,
    reason: string,
  ): Promise<void> => {
    setInvSaving(true);
    try {
      if (isLiveOpsBackend) {
        const res = await reversePurchaseReceiptInWarehouse(connection, purchase.id, reason);
        await loadLiveInventoryState(connection);
        notify(`برگشت رسید خرید انجام شد (${formatNumber(res.reversedCount)} ردیف).`, 'success');
        return;
      }
      if (!isFinanceOwner) {
        notify('برگشت رسید خرید فقط برای مالک فروشگاه مجاز است.', 'error');
        return;
      }
      const { updatedOriginals, reversals } = buildPurchaseReversalMovements({
        purchaseId: purchase.id,
        existingMovements: invMovements,
        nextIdStart: demoInvMovSeqRef.current + 1,
        actorId: currentUserId,
        actorName: currentUserName,
        reason,
      });
      if (reversals.length === 0) {
        notify('رسید فعالی برای برگشت وجود ندارد.', 'error');
        return;
      }
      demoInvMovSeqRef.current += reversals.length;
      const origById = new Map(updatedOriginals.map((o) => [o.id, o]));
      setInvMovements((prev) => [
        ...reversals,
        ...prev.map((m) => origById.get(m.id) ?? m),
      ]);
      notify(`برگشت رسید خرید (${formatNumber(reversals.length)} قلم) ثبت شد.`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خطا در برگشت رسید خرید.', 'error');
    } finally {
      setInvSaving(false);
    }
  };

  const handleDispatchOrderFromWarehouse = async (order: Order): Promise<void> => {
    setInvSaving(true);
    try {
      if (isLiveOpsBackend) {
        const res = await dispatchOrderFromWarehouse(connection, order.id);
        await loadLiveInventoryState(connection);
        if (res.createdCount > 0) {
          notify(`خروج انبار برای سفارش #${order.number} (${formatNumber(res.createdCount)} قلم) ثبت شد.`, 'success');
        } else {
          notify('اقلام این سفارش قبلاً از انبار داخلی خارج شده‌اند.', 'success');
        }
        return;
      }
      const opStatus = opsByOrderId[order.id]?.opStatus ?? 'new';
      const { created, blockedReason } = buildOrderDispatchMovements({
        order,
        opStatus,
        existingMovements: invMovements,
        products,
        nextIdStart: demoInvMovSeqRef.current + 1,
        actorId: currentUserId,
        actorName: currentUserName,
      });
      if (blockedReason) {
        notify(blockedReason, 'error');
        return;
      }
      if (created.length === 0) {
        notify('خروج اقلام این سفارش قبلاً ثبت شده است.', 'error');
        return;
      }
      demoInvMovSeqRef.current += created.length;
      setInvMovements((prev) => [...created, ...prev]);
      notify(`خروج داخلی ${formatNumber(created.length)} قلم از سفارش #${order.number} ثبت شد.`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خطا در ثبت خروج کالا برای سفارش.', 'error');
    } finally {
      setInvSaving(false);
    }
  };

  const handleReturnOrderItemToWarehouse = async (payload: {
    order: Order;
    wcProductId: number;
    productName: string;
    sku: string;
    quantity: number;
    notes: string;
  }): Promise<boolean> => {
    setInvSaving(true);
    try {
      if (isLiveOpsBackend) {
        const res = await returnOrderItemToWarehouse(connection, payload.order.id, {
          wcProductId: payload.wcProductId,
          productName: payload.productName,
          sku: payload.sku,
          quantity: payload.quantity,
          notes: payload.notes,
        });
        setInvMovements((prev) => [res.movement, ...prev]);
        notify('برگشت کالا به انبار داخلی ثبت شد.', 'success');
        return true;
      }
      const nowIso = new Date().toISOString();
      const newId = ++demoInvMovSeqRef.current;
      const row: InventoryMovement = {
        id: newId,
        wcProductId: payload.wcProductId,
        productName: payload.productName,
        sku: payload.sku,
        movementType: 'return_in',
        direction: 'in',
        quantity: payload.quantity,
        movementDate: nowIso,
        movementDay: nowIso.slice(0, 10),
        referenceType: 'order',
        referenceId: payload.order.id,
        referenceCode: `#${payload.order.number}`,
        reversesMovementId: null,
        status: 'posted',
        notes: payload.notes,
        version: 1,
        createdBy: currentUserId,
        createdByName: currentUserName,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      setInvMovements((prev) => [row, ...prev]);
      notify('برگشت کالا به انبار داخلی ثبت شد.', 'success');
      return true;
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خطا در ثبت برگشت کالا.', 'error');
      return false;
    } finally {
      setInvSaving(false);
    }
  };

  const handleUploadInventoryIssueImage = async (
    dataUrl: string,
  ): Promise<{ attachmentId: number | null; attachmentUrl: string } | null> => {
    if (isLiveOpsBackend) {
      try {
        const res = await uploadInventoryIssueImage(connection, dataUrl);
        return { attachmentId: res.attachmentId, attachmentUrl: res.attachmentUrl };
      } catch (err) {
        notify(err instanceof Error ? err.message : 'خطا در آپلود تصویر.', 'error');
        return null;
      }
    }
    return { attachmentId: null, attachmentUrl: dataUrl };
  };

  const handleCreateInvIssue = async (payload: {
    wcProductId: number | null;
    productName: string;
    sku: string;
    issueType: InventoryIssueType;
    quantity: number;
    description: string;
    attachmentId: number | null;
    attachmentUrl: string;
    adjustmentMovementType: 'waste_out' | 'adjustment_out' | 'adjustment_in' | '';
  }): Promise<boolean> => {
    setInvSaving(true);
    try {
      if (isLiveOpsBackend) {
        await createInventoryIssue(connection, payload);
        await loadLiveInventoryState(connection);
        notify('گزارش ضایعات/مغایرت انبار ثبت شد.', 'success');
        return true;
      }
      const nowIso = new Date().toISOString();
      const issueId = ++demoInvIssueSeqRef.current;
      let linkedMovId: number | null = null;
      if (payload.adjustmentMovementType) {
        linkedMovId = ++demoInvMovSeqRef.current;
        const movRow: InventoryMovement = {
          id: linkedMovId,
          wcProductId: payload.wcProductId,
          productName: payload.productName,
          sku: payload.sku,
          movementType: payload.adjustmentMovementType,
          direction: directionForMovementType(payload.adjustmentMovementType),
          quantity: payload.quantity,
          movementDate: nowIso,
          movementDay: nowIso.slice(0, 10),
          referenceType: 'issue',
          referenceId: issueId,
          referenceCode: `ISS-${issueId}`,
          reversesMovementId: null,
          status: 'posted',
          notes: `گردش مستقل بابت گزارش #${issueId}: ${payload.description}`,
          version: 1,
          createdBy: currentUserId,
          createdByName: currentUserName,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        setInvMovements((prev) => [movRow, ...prev]);
      }
      const issueRow: InventoryIssue = {
        id: issueId,
        wcProductId: payload.wcProductId,
        productName: payload.productName,
        sku: payload.sku,
        issueType: payload.issueType,
        quantity: payload.quantity,
        description: payload.description,
        attachmentId: payload.attachmentId,
        attachmentUrl: payload.attachmentUrl,
        status: 'open',
        resolutionNote: '',
        linkedMovementId: linkedMovId,
        reportedAt: nowIso,
        resolvedBy: null,
        resolvedByName: null,
        resolvedAt: null,
        version: 1,
        createdBy: currentUserId,
        createdByName: currentUserName,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      setInvIssues((prev) => [issueRow, ...prev]);
      const hId = ++demoInvHistSeqRef.current;
      setInvIssueHistory((prev) => ({
        ...prev,
        [issueId]: [
          {
            id: hId,
            eventType: 'inventory_issue_created',
            severity: 'warning',
            actorId: currentUserId,
            actorName: currentUserName,
            entityType: 'inventory_issue',
            entityId: String(issueId),
            message: `گزارش ضایعات/مغایرت «${payload.productName}» ثبت شد.`,
            context: { issueType: payload.issueType, quantity: payload.quantity, linkedMovementId: linkedMovId },
            createdAt: nowIso,
          },
        ],
      }));
      notify('گزارش ضایعات/مغایرت انبار ثبت شد.', 'success');
      return true;
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خطا در ثبت گزارش انبار.', 'error');
      return false;
    } finally {
      setInvSaving(false);
    }
  };

  const handleUpdateInvIssue = async (
    issue: InventoryIssue,
    patch: {
      status: InventoryIssueStatus;
      resolutionNote: string;
      adjustmentMovementType: 'waste_out' | 'adjustment_out' | 'adjustment_in' | '';
    },
  ): Promise<boolean> => {
    setInvSaving(true);
    try {
      if (isLiveOpsBackend) {
        await updateInventoryIssue(connection, issue.id, {
          expectedVersion: issue.version,
          status: patch.status,
          resolutionNote: patch.resolutionNote,
          adjustmentMovementType: patch.adjustmentMovementType,
        });
        await loadLiveInventoryState(connection);
        notify('وضعیت گزارش انبار به‌روزرسانی شد.', 'success');
        return true;
      }
      const nowIso = new Date().toISOString();
      let linkedMovId = issue.linkedMovementId;
      if (!linkedMovId && patch.adjustmentMovementType) {
        linkedMovId = ++demoInvMovSeqRef.current;
        const movRow: InventoryMovement = {
          id: linkedMovId,
          wcProductId: issue.wcProductId,
          productName: issue.productName,
          sku: issue.sku,
          movementType: patch.adjustmentMovementType,
          direction: directionForMovementType(patch.adjustmentMovementType),
          quantity: issue.quantity,
          movementDate: nowIso,
          movementDay: nowIso.slice(0, 10),
          referenceType: 'issue',
          referenceId: issue.id,
          referenceCode: `ISS-${issue.id}`,
          reversesMovementId: null,
          status: 'posted',
          notes: `اصلاح متصل به گزارش #${issue.id}: ${patch.resolutionNote || issue.description}`,
          version: 1,
          createdBy: currentUserId,
          createdByName: currentUserName,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        setInvMovements((prev) => [movRow, ...prev]);
      }
      const isClosed = patch.status === 'resolved' || patch.status === 'dismissed';
      const updated: InventoryIssue = {
        ...issue,
        status: patch.status,
        resolutionNote: patch.resolutionNote,
        linkedMovementId: linkedMovId,
        resolvedBy: isClosed ? currentUserId : null,
        resolvedByName: isClosed ? currentUserName : null,
        resolvedAt: isClosed ? nowIso : null,
        version: issue.version + 1,
        updatedAt: nowIso,
      };
      setInvIssues((prev) => prev.map((it) => (it.id === issue.id ? updated : it)));
      const hId = ++demoInvHistSeqRef.current;
      setInvIssueHistory((prev) => ({
        ...prev,
        [issue.id]: [
          {
            id: hId,
            eventType: 'inventory_issue_updated',
            severity: 'info',
            actorId: currentUserId,
            actorName: currentUserName,
            entityType: 'inventory_issue',
            entityId: String(issue.id),
            message: `وضعیت گزارش به «${patch.status}» تغییر کرد.`,
            context: { status: patch.status },
            createdAt: nowIso,
          },
          ...(prev[issue.id] ?? []),
        ],
      }));
      notify('وضعیت گزارش انبار به‌روزرسانی شد.', 'success');
      return true;
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خطا در به‌روزرسانی گزارش انبار.', 'error');
      return false;
    } finally {
      setInvSaving(false);
    }
  };

  const handleLoadMovementHistory = async (movementId: number): Promise<FinanceHistoryEntry[]> => {
    if (isLiveOpsBackend) {
      try {
        return await fetchInventoryMovementHistory(connection, movementId);
      } catch (err) {
        notify(err instanceof Error ? err.message : 'خطا در دریافت تاریخچه گردش.', 'error');
        return [];
      }
    }
    return invMovHistory[movementId] ?? [];
  };

  const handleLoadIssueHistory = async (issueId: number): Promise<FinanceHistoryEntry[]> => {
    if (isLiveOpsBackend) {
      try {
        return await fetchInventoryIssueHistory(connection, issueId);
      } catch (err) {
        notify(err instanceof Error ? err.message : 'خطا در دریافت تاریخچه گزارش.', 'error');
        return [];
      }
    }
    return invIssueHistory[issueId] ?? [];
  };

  const handleSaveSupplier = async (payload: {
    id?: number;
    expectedVersion?: number;
    name: string;
    contactName: string;
    phone: string;
    address: string;
    notes: string;
    isActive: boolean;
  }): Promise<boolean> => {
    setProcSaving(true);
    try {
      if (isLiveOpsBackend) {
        if (payload.id) {
          const res = await updateSupplier(connection, payload.id, payload);
          setProcSuppliers((prev) => prev.map((s) => (s.id === res.supplier.id ? res.supplier : s)));
          notify('اطلاعات تأمین‌کننده به‌روزرسانی شد.', 'success');
        } else {
          const res = await createSupplier(connection, payload);
          setProcSuppliers((prev) => [res.supplier, ...prev]);
          notify('تأمین‌کننده جدید با موفقیت ثبت شد.', 'success');
        }
        return true;
      }
      const nowIso = new Date().toISOString();
      if (payload.id) {
        setProcSuppliers((prev) =>
          enrichSuppliersWithStats(
            prev.map((s) =>
              s.id === payload.id
                ? {
                    ...s,
                    name: payload.name,
                    contactName: payload.contactName,
                    phone: payload.phone,
                    address: payload.address,
                    notes: payload.notes,
                    isActive: payload.isActive,
                    version: s.version + 1,
                    updatedAt: nowIso,
                  }
                : s,
            ),
            procPurchases,
          ),
        );
        const hId = ++demoProcHistSeqRef.current;
        setProcSupplierHistory((prev) => ({
          ...prev,
          [payload.id!]: [
            {
              id: hId,
              eventType: 'procurement_supplier_updated',
              severity: 'info',
              actorId: currentUserId,
              actorName: currentUserName,
              entityType: 'supplier',
              entityId: String(payload.id),
              message: `اطلاعات تأمین‌کننده «${payload.name}» ویرایش شد.`,
              context: null,
              createdAt: nowIso,
            },
            ...(prev[payload.id!] ?? []),
          ],
        }));
        notify('تأمین‌کننده ویرایش شد.', 'success');
      } else {
        const newId = ++demoSupplierSeqRef.current;
        const created: Supplier = {
          id: newId,
          name: payload.name,
          contactName: payload.contactName,
          phone: payload.phone,
          address: payload.address,
          notes: payload.notes,
          isActive: payload.isActive,
          version: 1,
          invoiceCount: 0,
          totalPurchased: 0,
          totalPaid: 0,
          totalBalanceDue: 0,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        setProcSuppliers((prev) => [created, ...prev]);
        const hId = ++demoProcHistSeqRef.current;
        setProcSupplierHistory((prev) => ({
          ...prev,
          [newId]: [
            {
              id: hId,
              eventType: 'procurement_supplier_created',
              severity: 'info',
              actorId: currentUserId,
              actorName: currentUserName,
              entityType: 'supplier',
              entityId: String(newId),
              message: `تأمین‌کننده جدید «${payload.name}» ثبت شد.`,
              context: null,
              createdAt: nowIso,
            },
          ],
        }));
        notify('تأمین‌کننده جدید با موفقیت ثبت شد.', 'success');
      }
      return true;
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خطا در ذخیره تأمین‌کننده.', 'error');
      return false;
    } finally {
      setProcSaving(false);
    }
  };

  const handleLoadSupplierHistory = async (supplierId: number): Promise<FinanceHistoryEntry[]> => {
    if (isLiveOpsBackend) {
      try {
        return await fetchSupplierHistory(connection, supplierId);
      } catch (err) {
        notify(err instanceof Error ? err.message : 'خطا در دریافت تاریخچه تأمین‌کننده.', 'error');
        return [];
      }
    }
    return procSupplierHistory[supplierId] ?? [];
  };

  const handleSavePurchase = async (payload: {
    id?: number;
    expectedVersion?: number;
    supplierId: number;
    invoiceNumber: string;
    purchaseDate: string;
    status: 'draft' | 'confirmed' | 'paid';
    discountTotal: number;
    shippingCost: number;
    otherCosts: number;
    paidAmount: number;
    paymentMethod: SupplierPaymentMethod;
    paymentReference: string;
    notes: string;
    items: PurchaseItemInput[];
  }): Promise<PurchaseInvoice | null> => {
    setProcSaving(true);
    try {
      if (isLiveOpsBackend) {
        let saved: PurchaseInvoice;
        if (payload.id) {
          const res = await updatePurchase(connection, payload.id, payload);
          saved = res.purchase;
          notify('فاکتور خرید با موفقیت اصلاح شد.', 'success');
        } else {
          const res = await createPurchase(connection, payload);
          saved = res.purchase;
          notify('فاکتور خرید جدید با موفقیت ثبت شد.', 'success');
        }
        await Promise.all([
          loadLiveProcurementState(connection),
          loadLiveFinanceState(connection, orders),
        ]);
        return saved;
      }

      const nowIso = new Date().toISOString();
      const supName = procSuppliers.find((s) => s.id === payload.supplierId)?.name ?? '';

      if (payload.id) {
        const existing = procPurchases.find((p) => p.id === payload.id);
        if (!existing) return null;
        const calc = calculatePurchaseInvoiceTotals(
          payload.items,
          payload.discountTotal,
          payload.shippingCost,
          payload.otherCosts,
          existing.id,
        );
        const draftInv: PurchaseInvoice = {
          ...existing,
          supplierId: payload.supplierId,
          supplierName: supName || existing.supplierName,
          invoiceNumber: payload.invoiceNumber,
          purchaseDate: payload.purchaseDate,
          subtotal: calc.subtotal,
          discountTotal: calc.discountTotal,
          shippingCost: calc.shippingCost,
          otherCosts: calc.otherCosts,
          grandTotal: calc.grandTotal,
          notes: payload.notes,
          items: calc.items,
          version: existing.version + 1,
          updatedAt: nowIso,
        };
        const reconciled = recalculatePurchasePaymentState(draftInv, procPayments);
        const expSync = syncPurchaseLinkedExpense(
          financeExpenses,
          reconciled,
          currentUserName,
          currentUserId,
          nowIso,
        );
        const finalInv: PurchaseInvoice = {
          ...reconciled,
          linkedExpenseId: expSync.linkedExpenseId,
        };
        setFinanceExpenses(expSync.expenses);
        const nextPurchases = procPurchases.map((p) => (p.id === finalInv.id ? finalInv : p));
        setProcPurchases(nextPurchases);
        setProcSuppliers((prev) => enrichSuppliersWithStats(prev, nextPurchases));
        const hId = ++demoProcHistSeqRef.current;
        setProcPurchaseHistory((prev) => ({
          ...prev,
          [finalInv.id]: [
            {
              id: hId,
              eventType: 'procurement_purchase_updated',
              severity: 'info',
              actorId: currentUserId,
              actorName: currentUserName,
              entityType: 'purchase',
              entityId: String(finalInv.id),
              message: `فاکتور خرید ${finalInv.invoiceNumber || `#${finalInv.id}`} اصلاح و بهای تمام‌شده اقلام بازمحاسبه شد.`,
              context: { previousGrandTotal: existing.grandTotal, newGrandTotal: finalInv.grandTotal },
              createdAt: nowIso,
            },
            ...(prev[finalInv.id] ?? []),
          ],
        }));
        notify('فاکتور خرید اصلاح شد و محاسبات مالی به‌روزرسانی گردید.', 'success');
        return finalInv;
      }

      const newId = ++demoPurchaseSeqRef.current;
      const calc = calculatePurchaseInvoiceTotals(
        payload.items,
        payload.discountTotal,
        payload.shippingCost,
        payload.otherCosts,
        newId,
      );
      let status: PurchaseStatus = payload.status;
      const initialPaid = Math.min(
        calc.grandTotal,
        status === 'paid' ? calc.grandTotal : Math.max(0, payload.paidAmount),
      );
      const balanceDue = Math.max(0, calc.grandTotal - initialPaid);
      if (status === 'confirmed' && calc.grandTotal > 0 && balanceDue <= 0.01) {
        status = 'paid';
      }

      const newInv: PurchaseInvoice = {
        id: newId,
        supplierId: payload.supplierId,
        supplierName: supName,
        invoiceNumber: payload.invoiceNumber || `PO-${newId}`,
        purchaseDate: payload.purchaseDate,
        status,
        subtotal: calc.subtotal,
        discountTotal: calc.discountTotal,
        shippingCost: calc.shippingCost,
        otherCosts: calc.otherCosts,
        grandTotal: calc.grandTotal,
        paidAmount: status === 'draft' ? 0 : initialPaid,
        balanceDue: status === 'draft' ? calc.grandTotal : balanceDue,
        currency: connection.storeCurrencyCode,
        notes: payload.notes,
        linkedExpenseId: null,
        deletedAt: null,
        version: 1,
        createdBy: currentUserId,
        createdByName: currentUserName,
        items: calc.items,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      // Sync single linked `inventory_purchase` expense (isolated from operating expenses!)
      const expSync = syncPurchaseLinkedExpense(
        financeExpenses,
        newInv,
        currentUserName,
        currentUserId,
        nowIso,
      );
      const finalInv: PurchaseInvoice = { ...newInv, linkedExpenseId: expSync.linkedExpenseId };
      setFinanceExpenses(expSync.expenses);

      if (initialPaid > 0 && (status === 'confirmed' || status === 'paid')) {
        const payId = ++demoPaymentSeqRef.current;
        const payRow: SupplierPayment = {
          id: payId,
          purchaseId: newId,
          supplierId: payload.supplierId,
          supplierName: supName,
          invoiceNumber: finalInv.invoiceNumber,
          amount: initialPaid,
          paymentDate: payload.purchaseDate,
          paymentMethod: payload.paymentMethod,
          referenceCode: payload.paymentReference,
          notes: 'پرداخت اولیه هم‌زمان با ثبت فاکتور',
          deletedAt: null,
          version: 1,
          createdBy: currentUserId,
          createdByName: currentUserName,
          createdAt: nowIso,
        };
        setProcPayments((prev) => [payRow, ...prev]);
      }

      const nextPurchases = [finalInv, ...procPurchases];
      setProcPurchases(nextPurchases);
      setProcSuppliers((prev) => enrichSuppliersWithStats(prev, nextPurchases));
      const hId = ++demoProcHistSeqRef.current;
      setProcPurchaseHistory((prev) => ({
        ...prev,
        [newId]: [
          {
            id: hId,
            eventType: 'procurement_purchase_created',
            severity: 'info',
            actorId: currentUserId,
            actorName: currentUserName,
            entityType: 'purchase',
            entityId: String(newId),
            message: `فاکتور خرید ${finalInv.invoiceNumber} برای «${supName}» ثبت شد.`,
            context: { grandTotal: finalInv.grandTotal, status: finalInv.status },
            createdAt: nowIso,
          },
        ],
      }));
      notify('فاکتور خرید جدید ثبت شد.', 'success');
      return finalInv;
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خطا در ثبت فاکتور خرید.', 'error');
      return null;
    } finally {
      setProcSaving(false);
    }
  };

  const handleChangePurchaseStatus = async (
    purchase: PurchaseInvoice,
    nextStatus: PurchaseStatus,
  ): Promise<boolean> => {
    setProcSaving(true);
    try {
      if (isLiveOpsBackend) {
        await changePurchaseStatus(connection, purchase.id, nextStatus, purchase.version);
        await Promise.all([
          loadLiveProcurementState(connection),
          loadLiveFinanceState(connection, orders),
        ]);
        notify('وضعیت فاکتور خرید تغییر کرد.', 'success');
        return true;
      }
      if (nextStatus === 'cancelled' && !isFinanceOwner) {
        notify('لغو فاکتور ثبت‌شده فقط برای مالک فروشگاه مجاز است.', 'error');
        return false;
      }
      const nowIso = new Date().toISOString();
      const updatedBase: PurchaseInvoice = {
        ...purchase,
        status: nextStatus,
        version: purchase.version + 1,
        updatedAt: nowIso,
      };
      const reconciled =
        nextStatus !== 'cancelled'
          ? recalculatePurchasePaymentState(updatedBase, procPayments)
          : updatedBase;
      const expSync = syncPurchaseLinkedExpense(
        financeExpenses,
        reconciled,
        currentUserName,
        currentUserId,
        nowIso,
      );
      setFinanceExpenses(expSync.expenses);
      const finalInv: PurchaseInvoice = { ...reconciled, linkedExpenseId: expSync.linkedExpenseId };
      const nextPurchases = procPurchases.map((p) => (p.id === finalInv.id ? finalInv : p));
      setProcPurchases(nextPurchases);
      setProcSuppliers((prev) => enrichSuppliersWithStats(prev, nextPurchases));
      const hId = ++demoProcHistSeqRef.current;
      setProcPurchaseHistory((prev) => ({
        ...prev,
        [purchase.id]: [
          {
            id: hId,
            eventType: 'procurement_purchase_status_changed',
            severity: 'info',
            actorId: currentUserId,
            actorName: currentUserName,
            entityType: 'purchase',
            entityId: String(purchase.id),
            message: `وضعیت فاکتور ${purchase.invoiceNumber || `#${purchase.id}`} تغییر کرد.`,
            context: { from: purchase.status, to: nextStatus },
            createdAt: nowIso,
          },
          ...(prev[purchase.id] ?? []),
        ],
      }));
      notify('وضعیت فاکتور خرید به‌روزرسانی شد.', 'success');
      return true;
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خطا در تغییر وضعیت فاکتور.', 'error');
      return false;
    } finally {
      setProcSaving(false);
    }
  };

  const handleLoadPurchaseHistory = async (purchaseId: number): Promise<FinanceHistoryEntry[]> => {
    if (isLiveOpsBackend) {
      try {
        return await fetchPurchaseHistory(connection, purchaseId);
      } catch (err) {
        notify(err instanceof Error ? err.message : 'خطا در دریافت تاریخچه فاکتور.', 'error');
        return [];
      }
    }
    return procPurchaseHistory[purchaseId] ?? [];
  };

  const handleCreateSupplierPayment = async (
    purchaseId: number,
    payload: {
      amount: number;
      paymentDate: string;
      paymentMethod: SupplierPaymentMethod;
      referenceCode: string;
      notes: string;
    },
  ): Promise<boolean> => {
    setProcSaving(true);
    try {
      if (isLiveOpsBackend) {
        await createSupplierPayment(connection, purchaseId, payload);
        await loadLiveProcurementState(connection);
        notify('پرداخت تأمین‌کننده ثبت شد (بدون ثبت هزینه عملیاتی مضاعف).', 'success');
        return true;
      }
      const purchase = procPurchases.find((p) => p.id === purchaseId);
      if (!purchase) return false;
      const nowIso = new Date().toISOString();
      const payId = ++demoPaymentSeqRef.current;
      const newPayment: SupplierPayment = {
        id: payId,
        purchaseId,
        supplierId: purchase.supplierId,
        supplierName: purchase.supplierName,
        invoiceNumber: purchase.invoiceNumber,
        amount: payload.amount,
        paymentDate: payload.paymentDate,
        paymentMethod: payload.paymentMethod,
        referenceCode: payload.referenceCode,
        notes: payload.notes,
        deletedAt: null,
        version: 1,
        createdBy: currentUserId,
        createdByName: currentUserName,
        createdAt: nowIso,
      };
      // IMPORTANT: NEVER write supplier payments into `financeExpenses`.
      const nextPayments = [newPayment, ...procPayments];
      setProcPayments(nextPayments);
      const updatedPurchase = recalculatePurchasePaymentState(purchase, nextPayments);
      const nextPurchases = procPurchases.map((p) =>
        p.id === updatedPurchase.id ? updatedPurchase : p,
      );
      setProcPurchases(nextPurchases);
      setProcSuppliers((prev) => enrichSuppliersWithStats(prev, nextPurchases));
      notify('پرداخت ثبت و مانده بدهی فاکتور به‌روزرسانی شد.', 'success');
      return true;
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خطا در ثبت پرداخت.', 'error');
      return false;
    } finally {
      setProcSaving(false);
    }
  };

  const handleDeleteSupplierPayment = async (payment: SupplierPayment): Promise<void> => {
    setProcSaving(true);
    try {
      if (isLiveOpsBackend) {
        await deleteSupplierPayment(connection, payment.id);
        await loadLiveProcurementState(connection);
        notify('پرداخت حذف نرم شد و مانده فاکتور بازمحاسبه گردید.', 'success');
        return;
      }
      if (!isFinanceOwner) {
        notify('حذف پرداخت فقط برای مالک فروشگاه مجاز است.', 'error');
        return;
      }
      const nowIso = new Date().toISOString();
      const nextPayments = procPayments.map((p) =>
        p.id === payment.id ? { ...p, deletedAt: nowIso, version: p.version + 1 } : p,
      );
      setProcPayments(nextPayments);
      const nextPurchases = procPurchases.map((inv) =>
        inv.id === payment.purchaseId ? recalculatePurchasePaymentState(inv, nextPayments) : inv,
      );
      setProcPurchases(nextPurchases);
      setProcSuppliers((prev) => enrichSuppliersWithStats(prev, nextPurchases));
      notify('پرداخت حذف و مانده بدهی فاکتور اصلاح شد.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خطا در حذف پرداخت.', 'error');
    } finally {
      setProcSaving(false);
    }
  };

  const handleApplyPurchaseCostsToOrders = async (): Promise<number> => {
    try {
      if (isLiveOpsBackend) {
        const res = await applyPurchaseCostsToOrders(connection);
        await loadLiveFinanceState(connection, orders);
        notify(
          res.updatedCount > 0
            ? `آخرین بهای تمام‌شده روی ${formatNumber(res.updatedCount)} قلم فاقد قیمت خرید اعمال شد.`
            : 'قلم سفارش فاقد قیمت خرید یافت نشد.',
          'success',
        );
        return res.updatedCount;
      }
      const res = applyLatestPurchaseCostsToOrderCosts(
        orders,
        financeItemCosts,
        procPurchases,
        connection.storeCurrencyCode,
      );
      if (res.updatedCount > 0) {
        setFinanceItemCosts(res.nextCosts);
        notify(
          `آخرین بهای تمام‌شده خرید روی ${formatNumber(res.updatedCount)} قلم سفارش ناقص اعمال شد (قیمت‌های دستی دست‌نخورده ماندند).`,
          'success',
        );
      } else {
        notify('قلم جدیدی برای تکمیل بهای خرید یافت نشد.', 'success');
      }
      return res.updatedCount;
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خطا در اعمال بهای تمام‌شده روی سفارش‌ها.', 'error');
      return 0;
    }
  };

  const handleSaveFinanceExpense = async (payload: {
    id?: number;
    expectedVersion?: number;
    title: string;
    amount: number;
    expenseDate: string;
    category: ExpenseCategory;
    orderId: number | null;
    referenceCode: string;
    notes: string;
  }): Promise<boolean> => {
    setFinanceSaving(true);
    try {
      if (isLiveOpsBackend) {
        if (payload.id) {
          const res = await updateFinanceExpense(connection, payload.id, payload);
          setFinanceExpenses((prev) => prev.map((e) => (e.id === res.expense.id ? res.expense : e)));
          notify('هزینه با موفقیت ویرایش شد.', 'success');
        } else {
          const res = await createFinanceExpense(connection, payload);
          setFinanceExpenses((prev) => [res.expense, ...prev]);
          notify('هزینه جدید با موفقیت ثبت شد.', 'success');
        }
        return true;
      }
      const nowIso = new Date().toISOString();
      if (payload.id) {
        setFinanceExpenses((prev) =>
          prev.map((e) =>
            e.id === payload.id
              ? {
                  ...e,
                  title: payload.title,
                  amount: payload.amount,
                  expenseDate: payload.expenseDate,
                  category: payload.category,
                  orderId: payload.orderId,
                  referenceCode: payload.referenceCode,
                  notes: payload.notes,
                  version: e.version + 1,
                  updatedBy: currentUserId,
                  updatedAt: nowIso,
                }
              : e,
          ),
        );
        const hId = (demoFinanceHistSeqRef.current += 1);
        setFinanceExpHistory((prev) => ({
          ...prev,
          [payload.id!]: [
            {
              id: hId,
              eventType: 'finance_expense_updated',
              severity: 'info',
              actorId: currentUserId,
              actorName: currentUserName,
              entityType: 'expense',
              entityId: String(payload.id),
              message: `ویرایش هزینه «${payload.title}»`,
              context: null,
              createdAt: nowIso,
            },
            ...(prev[payload.id!] ?? []),
          ],
        }));
        notify('هزینه ویرایش شد (حالت دمو).', 'success');
      } else {
        const newId = (demoExpenseSeqRef.current += 1);
        const item: FinanceExpense = {
          id: newId,
          title: payload.title,
          amount: payload.amount,
          currency: connection.storeCurrencyCode,
          expenseDate: payload.expenseDate,
          category: payload.category,
          orderId: payload.orderId,
          referenceCode: payload.referenceCode,
          notes: payload.notes,
          version: 1,
          createdBy: currentUserId,
          createdByName: currentUserName,
          updatedBy: null,
          deletedAt: null,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        setFinanceExpenses((prev) => [item, ...prev]);
        const hId = (demoFinanceHistSeqRef.current += 1);
        setFinanceExpHistory((prev) => ({
          ...prev,
          [newId]: [
            {
              id: hId,
              eventType: 'finance_expense_created',
              severity: 'info',
              actorId: currentUserId,
              actorName: currentUserName,
              entityType: 'expense',
              entityId: String(newId),
              message: `ثبت هزینه «${payload.title}»`,
              context: null,
              createdAt: nowIso,
            },
          ],
        }));
        notify('هزینه جدید ثبت شد (حالت دمو).', 'success');
      }
      return true;
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خطا در ذخیره هزینه.', 'error');
      return false;
    } finally {
      setFinanceSaving(false);
    }
  };

  const handleDeleteFinanceExpense = async (expense: FinanceExpense) => {
    try {
      if (isLiveOpsBackend) {
        const res = await deleteFinanceExpense(connection, expense.id, expense.version);
        if (res.expense) {
          setFinanceExpenses((prev) => prev.map((e) => (e.id === expense.id ? res.expense : e)));
        } else {
          await loadLiveFinanceState(connection, orders);
        }
      } else {
        const nowIso = new Date().toISOString();
        setFinanceExpenses((prev) =>
          prev.map((e) => (e.id === expense.id ? { ...e, deletedAt: nowIso, version: e.version + 1 } : e)),
        );
      }
      notify('هزینه حذف نرم شد و قابل بازیابی است.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خطا در حذف هزینه.', 'error');
    }
  };

  const handleRestoreFinanceExpense = async (expense: FinanceExpense) => {
    try {
      if (isLiveOpsBackend) {
        const res = await restoreFinanceExpense(connection, expense.id, expense.version);
        if (res.expense) {
          setFinanceExpenses((prev) => prev.map((e) => (e.id === expense.id ? res.expense : e)));
        } else {
          await loadLiveFinanceState(connection, orders);
        }
      } else {
        setFinanceExpenses((prev) =>
          prev.map((e) => (e.id === expense.id ? { ...e, deletedAt: null, version: e.version + 1 } : e)),
        );
      }
      notify('هزینه با موفقیت بازیابی شد.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خطا در بازیابی هزینه.', 'error');
    }
  };

  const handleLoadFinanceExpenseHistory = async (expenseId: number): Promise<FinanceHistoryEntry[]> => {
    if (isLiveOpsBackend) {
      return fetchFinanceExpenseHistory(connection, expenseId);
    }
    return financeExpHistory[expenseId] ?? [];
  };

  const handleSaveFinanceMiscIncome = async (payload: {
    id?: number;
    expectedVersion?: number;
    title: string;
    amount: number;
    incomeDate: string;
    category: MiscIncomeCategory;
    referenceCode: string;
    notes: string;
  }): Promise<boolean> => {
    setFinanceSaving(true);
    try {
      if (isLiveOpsBackend) {
        if (payload.id) {
          const res = await updateFinanceMiscIncome(connection, payload.id, payload);
          if (res.item) {
            setFinanceMiscIncome((prev) => prev.map((i) => (i.id === res.item.id ? res.item : i)));
          } else {
            await loadLiveFinanceState(connection, orders);
          }
          notify('درآمد متفرقه ویرایش شد.', 'success');
        } else {
          const res = await createFinanceMiscIncome(connection, payload);
          if (res.item) {
            setFinanceMiscIncome((prev) => [res.item, ...prev]);
          } else {
            await loadLiveFinanceState(connection, orders);
          }
          notify('درآمد متفرقه جدید ثبت شد.', 'success');
        }
        return true;
      }
      const nowIso = new Date().toISOString();
      if (payload.id) {
        setFinanceMiscIncome((prev) =>
          prev.map((i) =>
            i.id === payload.id
              ? {
                  ...i,
                  title: payload.title,
                  amount: payload.amount,
                  incomeDate: payload.incomeDate,
                  category: payload.category,
                  referenceCode: payload.referenceCode,
                  notes: payload.notes,
                  version: i.version + 1,
                  updatedBy: currentUserId,
                  updatedAt: nowIso,
                }
              : i,
          ),
        );
        notify('درآمد متفرقه ویرایش شد (حالت دمو).', 'success');
      } else {
        const newId = (demoIncomeSeqRef.current += 1);
        const item: FinanceMiscIncome = {
          id: newId,
          title: payload.title,
          amount: payload.amount,
          currency: connection.storeCurrencyCode,
          incomeDate: payload.incomeDate,
          category: payload.category,
          referenceCode: payload.referenceCode,
          notes: payload.notes,
          version: 1,
          createdBy: currentUserId,
          createdByName: currentUserName,
          updatedBy: null,
          deletedAt: null,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        setFinanceMiscIncome((prev) => [item, ...prev]);
        notify('درآمد متفرقه جدید ثبت شد (حالت دمو).', 'success');
      }
      return true;
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خطا در ذخیره درآمد متفرقه.', 'error');
      return false;
    } finally {
      setFinanceSaving(false);
    }
  };

  const handleDeleteFinanceMiscIncome = async (item: FinanceMiscIncome) => {
    try {
      if (isLiveOpsBackend) {
        const res = await deleteFinanceMiscIncome(connection, item.id, item.version);
        if (res.item) {
          setFinanceMiscIncome((prev) => prev.map((i) => (i.id === item.id ? res.item : i)));
        } else {
          await loadLiveFinanceState(connection, orders);
        }
      } else {
        const nowIso = new Date().toISOString();
        setFinanceMiscIncome((prev) =>
          prev.map((i) => (i.id === item.id ? { ...i, deletedAt: nowIso, version: i.version + 1 } : i)),
        );
      }
      notify('درآمد متفرقه حذف نرم شد.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خطا در حذف درآمد.', 'error');
    }
  };

  const handleRestoreFinanceMiscIncome = async (item: FinanceMiscIncome) => {
    try {
      if (isLiveOpsBackend) {
        const res = await restoreFinanceMiscIncome(connection, item.id, item.version);
        if (res.item) {
          setFinanceMiscIncome((prev) => prev.map((i) => (i.id === item.id ? res.item : i)));
        } else {
          await loadLiveFinanceState(connection, orders);
        }
      } else {
        setFinanceMiscIncome((prev) =>
          prev.map((i) => (i.id === item.id ? { ...i, deletedAt: null, version: i.version + 1 } : i)),
        );
      }
      notify('درآمد متفرقه بازیابی شد.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خطا در بازیابی درآمد.', 'error');
    }
  };

  const handleLoadFinanceMiscIncomeHistory = async (incomeId: number): Promise<FinanceHistoryEntry[]> => {
    if (isLiveOpsBackend) {
      return fetchFinanceMiscIncomeHistory(connection, incomeId);
    }
    return financeIncHistory[incomeId] ?? [];
  };

  const handleSaveOrderCosts = async (
    orderId: number,
    payload: {
      items: Array<{ productId: number; quantity: number; unitPurchaseCost: number | null }>;
      packagingCost: number | null;
      shippingCost: number | null;
      extraCost: number | null;
    },
  ): Promise<boolean> => {
    setFinanceSaving(true);
    try {
      if (isLiveOpsBackend) {
        const res = await saveOrderCosts(connection, orderId, payload);
        setFinanceItemCosts((prev) => [
          ...prev.filter((c) => c.orderId !== orderId),
          ...res.itemCosts,
        ]);
        setFinanceExtraCosts((prev) => ({
          ...prev,
          [orderId]: res.extraCosts,
        }));
      } else {
        const nowIso = new Date().toISOString();
        const updatedRecords: OrderItemCostRecord[] = payload.items.map((it) => ({
          orderId,
          productId: it.productId,
          orderItemId: null,
          unitPurchaseCost: it.unitPurchaseCost,
          quantity: it.quantity,
          currency: connection.storeCurrencyCode,
          source: 'manual',
          updatedAt: nowIso,
        }));
        setFinanceItemCosts((prev) => [
          ...prev.filter((c) => c.orderId !== orderId),
          ...updatedRecords,
        ]);
        setFinanceExtraCosts((prev) => ({
          ...prev,
          [orderId]: {
            packagingCost: payload.packagingCost,
            shippingCost: payload.shippingCost,
            extraCost: payload.extraCost,
          },
        }));
      }
      notify('بهای تمام‌شده سفارش با موفقیت ذخیره شد.', 'success');
      return true;
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خطا در ذخیره بهای تمام‌شده سفارش.', 'error');
      return false;
    } finally {
      setFinanceSaving(false);
    }
  };

  const openIssueTypesByOrder = useMemo(() => {
    const map: Record<number, OrderIssueType[]> = {};
    for (const [rawOrderId, list] of Object.entries(opsIssuesByOrder)) {
      const types = list
        .filter((i) => i.status === 'open' || i.status === 'investigating')
        .map((i) => i.issueType);
      if (types.length > 0) {
        map[Number(rawOrderId)] = types;
      }
    }
    return map;
  }, [opsIssuesByOrder]);

  const handleOpenOrderDetail = (order: Order, initialTab: OrderDetailTab = 'summary') => {
    setSelectedOrderInitialTab(initialTab);
    setSelectedOrderId(order.id);
  };

  const handleHeaderRefresh = () => {
    if (connection.mode === 'live') {
      void syncLiveStore(connection, false);
      if (isLiveOpsBackend && orderViewMode === 'board') {
        void loadLiveOpsBoard(connection, opsWindowDays);
      }
    } else {
      const fresh = generateDemoOrders();
      setOrders(fresh);
      initDemoOpsState(fresh);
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
        <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-6 pb-24 lg:pb-10 space-y-5">
          {!isWpPluginMode() && connection.mode === 'demo' && envStatus.configured && activeTab !== 'settings' && (
            <div className="p-3.5 sm:px-4 rounded-2xl bg-teal-50 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
              <p className="text-xs text-teal-900 dark:text-teal-200">
                برای مشاهده سفارش‌ها و اطلاعات زنده <strong>{envStatus.storeName || 'فروشگاه'}</strong>، با حساب مدیر وردپرس وارد شوید.
              </p>
              <button
                type="button"
                onClick={() => setActiveTab('settings')}
                className="min-h-[36px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 text-white text-xs font-medium self-start sm:self-auto whitespace-nowrap cursor-pointer"
              >
                ورود با حساب وردپرس
              </button>
            </div>
          )}

          {activeTab === 'overview' && (
            <OverviewView
              range={range}
              onRangeChange={setRange}
              currency={currency}
              baseCurrency={connection.storeCurrencyCode}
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

          {activeTab === 'tasks' && (
            <TasksView
              connection={connection}
              orders={orders}
              onGoToSettings={() => setActiveTab('settings')}
              onNotify={notify}
            />
          )}

          {activeTab === 'orders' && (
            <OrdersView
              orders={orders}
              currency={currency}
              baseCurrency={connection.storeCurrencyCode}
              pagination={pagination?.orders ?? null}
              loadingMore={loadingMoreOrders}
              onLoadMore={handleLoadMoreOrders}
              statusFilter={orderStatusFilter}
              onStatusFilterChange={setOrderStatusFilter}
              searchQuery={orderSearchQuery}
              onSearchQueryChange={setOrderSearchQuery}
              onSelectOrder={handleOpenOrderDetail}
              onNotify={notify}
              viewMode={orderViewMode}
              onViewModeChange={setOrderViewMode}
              boardItems={opsBoardItems}
              openIssueTypesByOrder={openIssueTypesByOrder}
              staff={opsStaff}
              isLiveBackend={isLiveOpsBackend}
              boardLoading={opsBoardLoading}
              boardError={opsBoardError}
              boardWindowDays={opsWindowDays}
              busyOrderIds={opsBusyOrderIds}
              conflictBanner={opsConflict}
              onBoardWindowDaysChange={setOpsWindowDays}
              boardFilters={opsBoardFilters}
              onBoardFiltersChange={setOpsBoardFilters}
              onRetryBoard={() => {
                if (isLiveOpsBackend) {
                  void loadLiveOpsBoard(connection, opsWindowDays, opsBoardFilters.issueType);
                } else {
                  initDemoOpsState(orders);
                }
              }}
              onTransitionOrder={handleTransitionOrder}
              onApplyConflictOps={applyServerOps}
              onDismissConflict={() => setOpsConflict(null)}
            />
          )}

          {activeTab === 'reports' && (
            <FinanceWorkspace
              orders={orders}
              expenses={financeExpenses}
              miscIncome={financeMiscIncome}
              itemCosts={financeItemCosts}
              extraCostsMap={financeExtraCosts}
              currency={currency}
              baseCurrency={connection.storeCurrencyCode}
              darkMode={darkMode}
              isOwner={isFinanceOwner}
              currentUserId={currentUserId}
              loading={financeLoading}
              saving={financeSaving}
              onSaveExpense={handleSaveFinanceExpense}
              onDeleteExpense={handleDeleteFinanceExpense}
              onRestoreExpense={handleRestoreFinanceExpense}
              onLoadExpenseHistory={handleLoadFinanceExpenseHistory}
              onSaveMiscIncome={handleSaveFinanceMiscIncome}
              onDeleteMiscIncome={handleDeleteFinanceMiscIncome}
              onRestoreMiscIncome={handleRestoreFinanceMiscIncome}
              onLoadMiscIncomeHistory={handleLoadFinanceMiscIncomeHistory}
              onSaveOrderCosts={handleSaveOrderCosts}
              onOpenOrderDetail={(orderId) => {
                setSelectedOrderInitialTab('summary');
                setSelectedOrderId(orderId);
              }}
              onNotify={notify}
              salesReportsContent={
                <ReportsView
                  range={range === 'today' ? '7d' : range}
                  onRangeChange={setRange}
                  currency={currency}
                  baseCurrency={connection.storeCurrencyCode}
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
              }
            />
          )}

          {activeTab === 'products' && (
            <div className="space-y-5">
              {/* Top 3-way Mode Switcher (keeps mobile bottom nav strictly at 6 tabs) */}
              <div
                className="inline-flex max-w-full overflow-x-auto p-1 rounded-2xl bg-slate-200/70 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/80"
                role="tablist"
                aria-label="حالت بخش محصولات، خرید و انبار"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={productsViewMode === 'inventory'}
                  onClick={() => setProductsViewMode('inventory')}
                  className={`h-9 px-3.5 sm:px-4 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    productsViewMode === 'inventory'
                      ? 'bg-white dark:bg-slate-900 text-teal-800 dark:text-teal-300 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  موجودی و محصولات
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={productsViewMode === 'procurement'}
                  onClick={() => setProductsViewMode('procurement')}
                  className={`h-9 px-3.5 sm:px-4 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    productsViewMode === 'procurement'
                      ? 'bg-white dark:bg-slate-900 text-teal-800 dark:text-teal-300 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  خرید و تأمین کالا
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={productsViewMode === 'warehouse'}
                  onClick={() => setProductsViewMode('warehouse')}
                  className={`h-9 px-3.5 sm:px-4 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    productsViewMode === 'warehouse'
                      ? 'bg-white dark:bg-slate-900 text-teal-800 dark:text-teal-300 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  مدیریت انبار
                </button>
              </div>

              {productsViewMode === 'inventory' && (
                <ProductsView
                  products={products}
                  currency={currency}
                  baseCurrency={connection.storeCurrencyCode}
                  pagination={pagination?.products ?? null}
                  loadingMore={loadingMoreProducts}
                  onLoadMore={handleLoadMoreProducts}
                  savingId={savingProductId}
                  onUpdateProduct={handleUpdateProduct}
                />
              )}
              {productsViewMode === 'procurement' && (
                <ProcurementWorkspace
                  suppliers={procSuppliers}
                  purchases={procPurchases}
                  payments={procPayments}
                  products={products}
                  orders={orders}
                  orderItemCosts={financeItemCosts}
                  currency={currency}
                  baseCurrency={connection.storeCurrencyCode}
                  isOwner={isFinanceOwner}
                  loading={procLoading}
                  saving={procSaving}
                  onSaveSupplier={handleSaveSupplier}
                  onLoadSupplierHistory={handleLoadSupplierHistory}
                  onSavePurchase={handleSavePurchase}
                  onChangePurchaseStatus={handleChangePurchaseStatus}
                  onLoadPurchaseHistory={handleLoadPurchaseHistory}
                  onCreatePayment={handleCreateSupplierPayment}
                  onDeletePayment={handleDeleteSupplierPayment}
                  onApplyCostsToOrders={handleApplyPurchaseCostsToOrders}
                  receivedPurchaseIds={receivedPurchaseIds}
                  onReceivePurchaseToWarehouse={handleReceivePurchaseToWarehouse}
                  onNotify={notify}
                />
              )}
              {productsViewMode === 'warehouse' && (
                <InventoryWorkspace
                  movements={invMovements}
                  issues={invIssues}
                  products={products}
                  purchases={procPurchases}
                  orders={orders}
                  orderOpsById={opsByOrderId}
                  lastOkalaRun={invLastOkalaRun}
                  isLiveMode={isLiveOpsBackend}
                  isOwner={isFinanceOwner}
                  loading={invLoading}
                  saving={invSaving}
                  onRefresh={() => {
                    if (isLiveOpsBackend) void loadLiveInventoryState(connection);
                    else notify('داده‌های انبار در حالت آزمایشی به‌روز هستند.', 'success');
                  }}
                  onCreateMovement={handleCreateInvMovement}
                  onReverseMovement={handleReverseInvMovement}
                  onReceivePurchase={handleReceivePurchaseToWarehouse}
                  onReversePurchaseReceipt={handleReversePurchaseReceipt}
                  onDispatchOrder={handleDispatchOrderFromWarehouse}
                  onReturnOrderItem={handleReturnOrderItemToWarehouse}
                  onCreateIssue={handleCreateInvIssue}
                  onUpdateIssue={handleUpdateInvIssue}
                  onUploadIssueImage={handleUploadInventoryIssueImage}
                  onLoadMovementHistory={handleLoadMovementHistory}
                  onLoadIssueHistory={handleLoadIssueHistory}
                  onNotify={notify}
                />
              )}
            </div>
          )}

          {activeTab === 'settings' && (
            <SettingsView
              connection={connection}
              envConfigured={envStatus.configured}
              envSiteUrl={envStatus.siteUrl}
              currency={currency}
              darkMode={darkMode}
              syncing={syncing}
              bgSettings={bgSettings}
              onBgSettingsChange={setBgSettings}
              onCurrencyChange={setCurrency}
              onToggleDarkMode={() => setDarkMode((prev) => !prev)}
              onWpLogin={handleWpLogin}
              onWpLogout={handleWpLogout}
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
        className="lg:hidden fixed bottom-0 inset-x-0 z-40 min-h-16 pb-safe bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 grid grid-cols-6 items-center"
        aria-label="ناوبری موبایل"
      >
        {NAV_ITEMS.map(({ key, label, mobileLabel, icon: Icon }) => {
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
              <span className="truncate max-w-full px-1">{mobileLabel ?? label}</span>
            </button>
          );
        })}
      </nav>

      {/* Order Detail Drawer / Bottom Sheet */}
      <OrderDetailSheet
        order={selectedOrder}
        ops={selectedOrderOps}
        issues={selectedOrderId !== null ? opsIssuesByOrder[selectedOrderId] ?? [] : []}
        history={selectedOrderId !== null ? opsHistoryByOrder[selectedOrderId] ?? [] : []}
        linkedTasks={selectedOrderId !== null ? opsTasksByOrder[selectedOrderId] ?? [] : []}
        staff={opsStaff}
        initialTab={selectedOrderInitialTab}
        storeToday={connection.storeToday}
        currency={currency}
        baseCurrency={connection.storeCurrencyCode}
        loadingNotes={loadingOrderNotes}
        loadingOpsDetails={opsDetailLoading}
        opsDetailError={opsDetailError}
        saving={savingOrder}
        savingOps={selectedOrderId !== null && opsBusyOrderIds.has(selectedOrderId)}
        savingIssueId={savingIssueId}
        creatingIssue={creatingIssue}
        creatingTaskForIssueId={creatingTaskForIssueId}
        opsConflict={opsConflict}
        issueConflict={issueConflict}
        onClose={() => {
          setSelectedOrderId(null);
          setOpsDetailError(null);
        }}
        onUpdateStatus={handleUpdateOrderStatus}
        onAddNote={handleAddOrderNote}
        onUpdateOps={handleUpdateOrderOps}
        onApplyConflictOps={applyServerOps}
        onDismissOpsConflict={() => setOpsConflict(null)}
        onCreateIssue={handleCreateOrderIssue}
        onUpdateIssue={handleUpdateOrderIssue}
        onApplyConflictIssue={applyServerIssue}
        onDismissIssueConflict={() => setIssueConflict(null)}
        onCreateFollowUpTask={handleCreateFollowUpTask}
        onRefreshOpsTab={(orderId) => {
          if (isLiveOpsBackend) void loadLiveOrderOpsDetails(connection, orderId);
        }}
        orderProfitBreakdown={selectedOrderProfitBreakdown}
        onOpenFinanceForOrder={() => {
          setSelectedOrderId(null);
          setActiveTab('reports');
        }}
        warehouseMovements={invMovements}
        savingWarehouse={invSaving}
        onDispatchOrderFromWarehouse={handleDispatchOrderFromWarehouse}
        onReturnOrderItemToWarehouse={handleReturnOrderItemToWarehouse}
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
