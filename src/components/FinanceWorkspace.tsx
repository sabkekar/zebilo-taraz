import { useMemo, useState, type ReactNode } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Download,
  Edit3,
  History,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  CurrencyUnit,
  ExpenseCategory,
  FinanceDateRangeKey,
  FinanceExpense,
  FinanceHistoryEntry,
  FinanceMiscIncome,
  MiscIncomeCategory,
  Order,
  OrderExtraCosts,
  OrderItemCostRecord,
  StoreCurrencyCode,
} from '../types';
import {
  EXPENSE_CATEGORIES,
  EXPENSE_CATEGORY_LABELS,
  FINANCE_RANGE_LABELS,
  MISC_INCOME_CATEGORIES,
  MISC_INCOME_CATEGORY_LABELS,
  buildFinanceDailySeries,
  buildFinanceMonthlySeries,
  buildProductProfitStats,
  computeFinancePeriodSummary,
  computeGrowthPct,
  computeOrderProfit,
  generateFinanceDailyCsv,
  generateFinanceExpensesCsv,
  generateOrderProfitCsv,
  isFinanceRevenueOrder,
  orderDayKey,
  resolveFinanceDateWindow,
} from '../utils/finance';
import {
  formatCompactCurrency,
  formatCurrency,
  formatJalaliShort,
  formatNumber,
  toPersianDigits,
} from '../utils/analytics';
import {
  ExpenseModal,
  FinanceHistoryModal,
  MiscIncomeModal,
  OrderCostModal,
} from './FinanceModals';

export type FinanceSubTab = 'dashboard' | 'expenses' | 'income' | 'orders' | 'reports';

interface FinanceWorkspaceProps {
  orders: Order[];
  expenses: FinanceExpense[];
  miscIncome: FinanceMiscIncome[];
  itemCosts: OrderItemCostRecord[];
  extraCostsMap: Record<number, OrderExtraCosts>;
  currency: CurrencyUnit;
  baseCurrency: StoreCurrencyCode;
  darkMode: boolean;
  isOwner: boolean;
  currentUserId: number;
  loading?: boolean;
  saving?: boolean;
  salesReportsContent: ReactNode;
  onSaveExpense: (payload: {
    id?: number;
    expectedVersion?: number;
    title: string;
    amount: number;
    expenseDate: string;
    category: ExpenseCategory;
    orderId: number | null;
    referenceCode: string;
    notes: string;
  }) => Promise<boolean>;
  onDeleteExpense: (expense: FinanceExpense) => Promise<void>;
  onRestoreExpense: (expense: FinanceExpense) => Promise<void>;
  onLoadExpenseHistory: (expenseId: number) => Promise<FinanceHistoryEntry[]>;
  onSaveMiscIncome: (payload: {
    id?: number;
    expectedVersion?: number;
    title: string;
    amount: number;
    incomeDate: string;
    category: MiscIncomeCategory;
    referenceCode: string;
    notes: string;
  }) => Promise<boolean>;
  onDeleteMiscIncome: (item: FinanceMiscIncome) => Promise<void>;
  onRestoreMiscIncome: (item: FinanceMiscIncome) => Promise<void>;
  onLoadMiscIncomeHistory: (incomeId: number) => Promise<FinanceHistoryEntry[]>;
  onSaveOrderCosts: (
    orderId: number,
    payload: {
      items: Array<{ productId: number; quantity: number; unitPurchaseCost: number | null }>;
      packagingCost: number | null;
      shippingCost: number | null;
      extraCost: number | null;
    },
  ) => Promise<boolean>;
  onOpenOrderDetail?: (orderId: number) => void;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

const SUB_TABS: { key: FinanceSubTab; label: string }[] = [
  { key: 'dashboard', label: 'داشبورد مالی' },
  { key: 'expenses', label: 'هزینه‌ها' },
  { key: 'income', label: 'درآمدهای متفرقه' },
  { key: 'orders', label: 'سود سفارش‌ها' },
  { key: 'reports', label: 'گزارش‌ها' },
];

const FINANCE_RANGES: FinanceDateRangeKey[] = [
  'today',
  'yesterday',
  '7d',
  'this_month',
  'last_month',
  'custom',
];

function downloadCsv(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function GrowthBadge({ value }: { value: number | null }) {
  if (value === null) {
    return <span className="text-[11px] text-slate-400">بدون داده مقایسه</span>;
  }
  const positive = value >= 0;
  return (
    <span
      className={`inline-flex items-center gap-0.5 text-[11px] font-medium tabular-nums ${
        positive ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'
      }`}
    >
      {positive ? <ArrowUpRight className="h-3 w-3" /> : <ArrowDownRight className="h-3 w-3" />}
      {toPersianDigits(Math.abs(value))}٪ نسبت به دوره قبل
    </span>
  );
}

export function FinanceWorkspace({
  orders,
  expenses,
  miscIncome,
  itemCosts,
  extraCostsMap,
  currency,
  baseCurrency,
  darkMode,
  isOwner,
  currentUserId,
  loading = false,
  saving = false,
  salesReportsContent,
  onSaveExpense,
  onDeleteExpense,
  onRestoreExpense,
  onLoadExpenseHistory,
  onSaveMiscIncome,
  onDeleteMiscIncome,
  onRestoreMiscIncome,
  onLoadMiscIncomeHistory,
  onSaveOrderCosts,
  onOpenOrderDetail,
  onNotify,
}: FinanceWorkspaceProps) {
  const [subTab, setSubTab] = useState<FinanceSubTab>('dashboard');
  const [range, setRange] = useState<FinanceDateRangeKey>('this_month');
  const todayKey = useMemo(() => orderDayKey(new Date().toISOString()), []);
  const [customFrom, setCustomFrom] = useState(todayKey);
  const [customTo, setCustomTo] = useState(todayKey);

  // Filters
  const [expSearch, setExpSearch] = useState('');
  const [expCategory, setExpCategory] = useState<ExpenseCategory | 'all'>('all');
  const [expShowDeleted, setExpShowDeleted] = useState(false);

  const [incSearch, setIncSearch] = useState('');
  const [incCategory, setIncCategory] = useState<MiscIncomeCategory | 'all'>('all');
  const [incShowDeleted, setIncShowDeleted] = useState(false);

  const [orderProfitFilter, setOrderProfitFilter] = useState<'all' | 'incomplete' | 'loss' | 'low' | 'profitable'>('all');
  const [orderSearch, setOrderSearch] = useState('');

  // Modals
  const [expenseModalOpen, setExpenseModalOpen] = useState(false);
  const [editingExpense, setEditingExpense] = useState<FinanceExpense | null>(null);
  const [incomeModalOpen, setIncomeModalOpen] = useState(false);
  const [editingIncome, setEditingIncome] = useState<FinanceMiscIncome | null>(null);
  const [costModalOrder, setCostModalOrder] = useState<Order | null>(null);
  const [historyState, setHistoryState] = useState<{
    open: boolean;
    title: string;
    loading: boolean;
    entries: FinanceHistoryEntry[];
  }>({ open: false, title: '', loading: false, entries: [] });

  const window = useMemo(
    () => resolveFinanceDateWindow(range, { todayKey, customFrom, customTo }),
    [range, todayKey, customFrom, customTo],
  );

  const currentSummary = useMemo(
    () =>
      computeFinancePeriodSummary({
        orders,
        expenses,
        miscIncome,
        itemCosts,
        extraCostsMap,
        dateFrom: window.dateFrom,
        dateTo: window.dateTo,
        isOwner,
      }),
    [orders, expenses, miscIncome, itemCosts, extraCostsMap, window, isOwner],
  );

  const previousSummary = useMemo(
    () =>
      computeFinancePeriodSummary({
        orders,
        expenses,
        miscIncome,
        itemCosts,
        extraCostsMap,
        dateFrom: window.previousFrom,
        dateTo: window.previousTo,
        isOwner,
      }),
    [orders, expenses, miscIncome, itemCosts, extraCostsMap, window, isOwner],
  );

  const dailySeries = useMemo(
    () =>
      buildFinanceDailySeries({
        orders,
        expenses,
        miscIncome,
        itemCosts,
        extraCostsMap,
        dateFrom: window.dateFrom,
        dateTo: window.dateTo,
        isOwner,
      }),
    [orders, expenses, miscIncome, itemCosts, extraCostsMap, window, isOwner],
  );

  const monthlySeries = useMemo(
    () =>
      buildFinanceMonthlySeries({
        orders,
        expenses,
        miscIncome,
        itemCosts,
        extraCostsMap,
        isOwner,
      }),
    [orders, expenses, miscIncome, itemCosts, extraCostsMap, isOwner],
  );

  const productStats = useMemo(
    () => buildProductProfitStats(orders, itemCosts, window.dateFrom, window.dateTo),
    [orders, itemCosts, window],
  );

  const topSellingProducts = useMemo(
    () => [...productStats].sort((a, b) => b.revenue - a.revenue).slice(0, 8),
    [productStats],
  );

  const mostProfitableProducts = useMemo(
    () =>
      [...productStats]
        .filter((p) => p.grossProfit !== null)
        .sort((a, b) => (b.grossProfit ?? -Infinity) - (a.grossProfit ?? -Infinity))
        .slice(0, 8),
    [productStats],
  );

  const periodOrderProfits = useMemo(
    () =>
      orders
        .filter((o) => {
          if (!isFinanceRevenueOrder(o)) return false;
          const k = orderDayKey(o.dateCreated);
          return k >= window.dateFrom && k <= window.dateTo;
        })
        .map((o) => ({
          order: o,
          breakdown: computeOrderProfit(o, itemCosts, expenses, extraCostsMap),
        }))
        .sort((a, b) => b.order.dateCreated.localeCompare(a.order.dateCreated)),
    [orders, itemCosts, expenses, extraCostsMap, window],
  );

  const filteredOrderProfits = useMemo(() => {
    const q = orderSearch.trim().toLowerCase();
    return periodOrderProfits.filter(({ breakdown }) => {
      if (q) {
        const hit =
          breakdown.orderNumber.toLowerCase().includes(q) ||
          breakdown.customerName.toLowerCase().includes(q);
        if (!hit) return false;
      }
      if (orderProfitFilter === 'incomplete') return !breakdown.cogsComplete;
      if (orderProfitFilter === 'loss') return breakdown.netProfitEstimate !== null && breakdown.netProfitEstimate < 0;
      if (orderProfitFilter === 'low') {
        return (
          breakdown.marginPct !== null &&
          breakdown.marginPct >= 0 &&
          breakdown.marginPct < 15
        );
      }
      if (orderProfitFilter === 'profitable') return breakdown.marginPct !== null && breakdown.marginPct >= 15;
      return true;
    });
  }, [periodOrderProfits, orderProfitFilter, orderSearch]);

  const lossOrLowMarginOrders = useMemo(
    () =>
      periodOrderProfits
        .filter((x) => x.breakdown.marginPct !== null && x.breakdown.marginPct < 15)
        .sort((a, b) => (a.breakdown.marginPct ?? 0) - (b.breakdown.marginPct ?? 0))
        .slice(0, 12),
    [periodOrderProfits],
  );

  const filteredExpenses = useMemo(() => {
    const q = expSearch.trim().toLowerCase();
    return expenses
      .filter((e) => {
        if (!isOwner && e.category === 'payroll') return false;
        if (!expShowDeleted && e.deletedAt) return false;
        if (expShowDeleted && !e.deletedAt) return false;
        if (expCategory !== 'all' && e.category !== expCategory) return false;
        if (q) {
          const hit =
            e.title.toLowerCase().includes(q) ||
            e.referenceCode.toLowerCase().includes(q) ||
            e.notes.toLowerCase().includes(q);
          if (!hit) return false;
        }
        return true;
      })
      .sort((a, b) => b.expenseDate.localeCompare(a.expenseDate) || b.id - a.id);
  }, [expenses, isOwner, expShowDeleted, expCategory, expSearch]);

  const filteredIncome = useMemo(() => {
    const q = incSearch.trim().toLowerCase();
    return miscIncome
      .filter((inc) => {
        if (!incShowDeleted && inc.deletedAt) return false;
        if (incShowDeleted && !inc.deletedAt) return false;
        if (incCategory !== 'all' && inc.category !== incCategory) return false;
        if (q) {
          const hit =
            inc.title.toLowerCase().includes(q) ||
            inc.referenceCode.toLowerCase().includes(q) ||
            inc.notes.toLowerCase().includes(q);
          if (!hit) return false;
        }
        return true;
      })
      .sort((a, b) => b.incomeDate.localeCompare(a.incomeDate) || b.id - a.id);
  }, [miscIncome, incShowDeleted, incCategory, incSearch]);

  const gridColor = darkMode ? '#1e293b' : '#e2e8f0';
  const tickColor = darkMode ? '#94a3b8' : '#64748b';
  const maxCategoryExpense = Math.max(
    1,
    ...Object.values(currentSummary.expensesByCategory).map((v) => v ?? 0),
  );

  const openHistory = async (title: string, loader: () => Promise<FinanceHistoryEntry[]>) => {
    setHistoryState({ open: true, title, loading: true, entries: [] });
    try {
      const entries = await loader();
      setHistoryState({ open: true, title, loading: false, entries });
    } catch {
      setHistoryState({ open: true, title, loading: false, entries: [] });
      onNotify('دریافت تاریخچه تغییرات انجام نشد.', 'error');
    }
  };

  return (
    <div className="space-y-6">
      {/* Header + Internal Sub-Tabs */}
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-xl font-bold text-slate-900 dark:text-slate-100">
              مدیریت مالی و گزارش‌ها
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              درآمد واقعی، هزینه‌ها، درآمدهای متفرقه و محاسبه دقیق سود سفارش‌های زبیلو
            </p>
          </div>

          {loading && (
            <span className="text-xs text-slate-500 dark:text-slate-400">
              در حال همگام‌سازی داده‌های مالی...
            </span>
          )}
        </div>

        {/* Sub-tab bar (keeps mobile bottom nav strictly at 6 tabs) */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 -mx-1 px-1">
          {SUB_TABS.map((t) => {
            const active = subTab === t.key;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => setSubTab(t.key)}
                className={`min-h-[40px] px-4 rounded-xl text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                  active
                    ? 'bg-teal-700 text-white shadow-xs dark:bg-teal-600'
                    : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </div>

        {/* Shared date range selector for dashboard, order profit & reports */}
        {(subTab === 'dashboard' || subTab === 'orders' || subTab === 'reports') && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex flex-wrap gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-slate-800/80">
              {FINANCE_RANGES.map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setRange(r)}
                  className={`min-h-[34px] px-3 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                    range === r
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {FINANCE_RANGE_LABELS[r]}
                </button>
              ))}
            </div>
            {range === 'custom' && (
              <div className="flex items-center gap-2 text-xs">
                <input
                  type="date"
                  value={customFrom}
                  onChange={(e) => setCustomFrom(e.target.value)}
                  className="min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs"
                  dir="ltr"
                />
                <span className="text-slate-500">تا</span>
                <input
                  type="date"
                  value={customTo}
                  onChange={(e) => setCustomTo(e.target.value)}
                  className="min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs"
                  dir="ltr"
                />
              </div>
            )}
            <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              {formatJalaliShort(window.dateFrom)} تا {formatJalaliShort(window.dateTo)}
            </span>
          </div>
        )}
      </div>

      {/* Incomplete COGS Warning Banner */}
      {(subTab === 'dashboard' || subTab === 'orders' || subTab === 'reports') &&
        !currentSummary.isProfitComplete && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800/80">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="h-5 w-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <p className="text-sm font-bold text-amber-900 dark:text-amber-200">
                  بهای تمام‌شده برای همه سفارش‌ها ثبت نشده است
                </p>
                <p className="text-xs text-amber-800/90 dark:text-amber-300/90">
                  پوشش اطلاعات خرید: {formatNumber(currentSummary.cogsCompleteOrderCount)} از{' '}
                  {formatNumber(currentSummary.orderCount)} سفارش ({toPersianDigits(currentSummary.cogsCoveragePct)}٪).
                  سود قطعی نمایش داده نمی‌شود تا گزارش گمراه‌کننده نباشد.
                </p>
              </div>
            </div>
            {subTab !== 'orders' && (
              <button
                type="button"
                onClick={() => {
                  setOrderProfitFilter('incomplete');
                  setSubTab('orders');
                }}
                className="min-h-[38px] px-3.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-medium whitespace-nowrap cursor-pointer"
              >
                تکمیل قیمت خرید سفارش‌ها
              </button>
            )}
          </div>
        )}

      {/* ---------------- TAB 1: DASHBOARD ---------------- */}
      {subTab === 'dashboard' && (
        <div className="space-y-6">
          <section className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1.5">
              <p className="text-xs text-slate-500 dark:text-slate-400">فروش خالص ووکامرس</p>
              <p className="text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                {formatCompactCurrency(currentSummary.netSales, currency, baseCurrency)}
              </p>
              <GrowthBadge value={computeGrowthPct(currentSummary.netSales, previousSummary.netSales)} />
            </div>

            <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1.5">
              <p className="text-xs text-slate-500 dark:text-slate-400">بهای تمام‌شده (COGS)</p>
              <p className="text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                {formatCompactCurrency(currentSummary.cogsTotal, currency, baseCurrency)}
              </p>
              <p className="text-[11px] text-slate-400">
                پوشش: {toPersianDigits(currentSummary.cogsCoveragePct)}٪ سفارش‌ها
              </p>
            </div>

            <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1.5">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {currentSummary.isProfitComplete ? 'سود ناخالص' : 'سود ناخالص (فقط کامل‌ها)'}
              </p>
              <p className="text-lg sm:text-xl font-bold text-teal-700 dark:text-teal-400 tabular-nums">
                {currentSummary.isProfitComplete && currentSummary.grossProfit !== null
                  ? formatCompactCurrency(currentSummary.grossProfit, currency, baseCurrency)
                  : currentSummary.estimatedGrossProfit !== null
                    ? formatCompactCurrency(currentSummary.estimatedGrossProfit, currency, baseCurrency)
                    : 'ناقص'}
              </p>
              <p className="text-[11px] text-slate-400">
                {currentSummary.isProfitComplete ? 'محاسبه دقیق' : 'تخمینی بر اساس اقلام قیمت‌دار'}
              </p>
            </div>

            <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1.5">
              <p className="text-xs text-slate-500 dark:text-slate-400">سود خالص تخمینی</p>
              <p
                className={`text-lg sm:text-xl font-bold tabular-nums ${
                  (currentSummary.estimatedNetProfit ?? 0) < 0
                    ? 'text-rose-700 dark:text-rose-400'
                    : 'text-emerald-700 dark:text-emerald-400'
                }`}
              >
                {currentSummary.estimatedNetProfit !== null
                  ? formatCompactCurrency(currentSummary.estimatedNetProfit, currency, baseCurrency)
                  : 'ناقص'}
              </p>
              <GrowthBadge
                value={computeGrowthPct(
                  currentSummary.estimatedNetProfit,
                  previousSummary.estimatedNetProfit,
                )}
              />
            </div>

            <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1">
              <p className="text-xs text-slate-500 dark:text-slate-400">مجموع هزینه‌ها</p>
              <p className="text-base sm:text-lg font-bold text-rose-700 dark:text-rose-400 tabular-nums">
                {formatCompactCurrency(currentSummary.totalExpenses, currency, baseCurrency)}
              </p>
              <p className="text-[11px] text-slate-400 tabular-nums">
                عملیاتی: {formatCompactCurrency(currentSummary.nonInventoryExpenses, currency, baseCurrency)} · خرید کالا:{' '}
                {formatCompactCurrency(currentSummary.inventoryPurchaseTotal, currency, baseCurrency)}
              </p>
            </div>

            <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1">
              <p className="text-xs text-slate-500 dark:text-slate-400">درآمد متفرقه (جدا از فروش)</p>
              <p className="text-base sm:text-lg font-bold text-sky-700 dark:text-sky-400 tabular-nums">
                {formatCompactCurrency(currentSummary.miscIncomeTotal, currency, baseCurrency)}
              </p>
              <p className="text-[11px] text-slate-400">بدون دوبارشماری در فروش</p>
            </div>

            <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1">
              <p className="text-xs text-slate-500 dark:text-slate-400">تعداد سفارش‌ها</p>
              <p className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                {formatNumber(currentSummary.orderCount)}
              </p>
              <GrowthBadge value={computeGrowthPct(currentSummary.orderCount, previousSummary.orderCount)} />
            </div>

            <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1">
              <p className="text-xs text-slate-500 dark:text-slate-400">میانگین سبد خرید (AOV)</p>
              <p className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                {formatCompactCurrency(currentSummary.avgOrderValue, currency, baseCurrency)}
              </p>
              <GrowthBadge
                value={computeGrowthPct(currentSummary.avgOrderValue, previousSummary.avgOrderValue)}
              />
            </div>
          </section>

          <section className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="lg:col-span-2 p-4 sm:p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                    نمودار فروش، هزینه و سود تخمینی
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    روند روزانه در {FINANCE_RANGE_LABELS[range]}
                  </p>
                </div>
                <TrendingUp className="h-5 w-5 text-teal-600 dark:text-teal-400" />
              </div>

              <div className="h-64 w-full min-w-0" dir="ltr">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={dailySeries} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={gridColor} />
                    <XAxis dataKey="label" tick={{ fill: tickColor, fontSize: 11 }} tickLine={false} axisLine={false} minTickGap={20} />
                    <YAxis
                      tick={{ fill: tickColor, fontSize: 11 }}
                      tickLine={false}
                      axisLine={false}
                      width={64}
                      tickFormatter={(v) => `\u200F${formatCompactCurrency(Number(v), currency, baseCurrency)}`}
                    />
                    <Tooltip
                      content={({ active, payload }) => {
                        if (!active || !payload?.length) return null;
                        const row = payload[0].payload as (typeof dailySeries)[number];
                        return (
                          <div dir="rtl" className="rounded-xl bg-slate-900 text-white border border-slate-700 px-3 py-2 text-xs shadow-lg space-y-0.5">
                            <p className="font-bold">{row.label}</p>
                            <p className="tabular-nums text-teal-300">
                              فروش خالص: {formatCurrency(row.netSales, currency, baseCurrency)}
                            </p>
                            <p className="tabular-nums text-rose-300">
                              هزینه‌ها: {formatCurrency(row.expenses, currency, baseCurrency)}
                            </p>
                            <p className="tabular-nums text-emerald-300">
                              سود تخمینی: {row.profitEstimate !== null ? formatCurrency(row.profitEstimate, currency, baseCurrency) : 'ناقص'}
                            </p>
                          </div>
                        );
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar name="فروش خالص" dataKey="netSales" fill="#0f766e" radius={[4, 4, 0, 0]} maxBarSize={22} isAnimationActive={false} />
                    <Bar name="هزینه‌ها" dataKey="expenses" fill="#e11d48" radius={[4, 4, 0, 0]} maxBarSize={22} isAnimationActive={false} />
                    <Line name="سود تخمینی" type="monotone" dataKey="profitEstimate" stroke="#059669" strokeWidth={2.5} dot={false} connectNulls={false} isAnimationActive={false} />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="p-4 sm:p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                ترکیب هزینه‌های دوره
              </h3>
              <ul className="space-y-3">
                {EXPENSE_CATEGORIES.filter((c) => isOwner || c !== 'payroll').map((cat) => {
                  const amount = currentSummary.expensesByCategory[cat] ?? 0;
                  if (amount === 0) return null;
                  const pct = Math.round((amount / maxCategoryExpense) * 100);
                  return (
                    <li key={cat} className="space-y-1">
                      <div className="flex items-center justify-between text-xs gap-2">
                        <span className="font-medium text-slate-700 dark:text-slate-300">
                          {EXPENSE_CATEGORY_LABELS[cat]}
                        </span>
                        <span className="font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                          {formatCompactCurrency(amount, currency, baseCurrency)}
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div className="h-full rounded-full bg-rose-500" style={{ width: `${Math.max(4, pct)}%` }} />
                      </div>
                    </li>
                  );
                })}
                {currentSummary.totalExpenses === 0 && (
                  <li className="py-6 text-center text-xs text-slate-400">
                    در این بازه هزینه‌ای ثبت نشده است.
                  </li>
                )}
              </ul>
            </div>
          </section>
        </div>
      )}

      {/* ---------------- TAB 2: EXPENSES ---------------- */}
      {subTab === 'expenses' && (
        <div className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="h-4 w-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={expSearch}
                  onChange={(e) => setExpSearch(e.target.value)}
                  placeholder="جستجو در هزینه‌ها..."
                  className="min-h-[40px] w-52 sm:w-64 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pr-9 pl-3 text-xs text-slate-900 dark:text-slate-100"
                />
              </div>
              <select
                value={expCategory}
                onChange={(e) => setExpCategory(e.target.value as ExpenseCategory | 'all')}
                className="min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs text-slate-900 dark:text-slate-100"
              >
                <option value="all">همه دسته‌ها</option>
                {EXPENSE_CATEGORIES.filter((c) => isOwner || c !== 'payroll').map((cat) => (
                  <option key={cat} value={cat}>
                    {EXPENSE_CATEGORY_LABELS[cat]}
                  </option>
                ))}
              </select>
              {isOwner && (
                <button
                  type="button"
                  onClick={() => setExpShowDeleted((v) => !v)}
                  className={`min-h-[40px] px-3 rounded-xl text-xs font-medium border cursor-pointer ${
                    expShowDeleted
                      ? 'bg-rose-50 border-rose-200 text-rose-800 dark:bg-rose-950/40 dark:border-rose-800 dark:text-rose-300'
                      : 'bg-white border-slate-200 text-slate-600 dark:bg-slate-900 dark:border-slate-700 dark:text-slate-300'
                  }`}
                >
                  {expShowDeleted ? 'نمایش حذف‌شده‌ها' : 'فعال‌ها'}
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  downloadCsv(
                    'taraz-expenses.csv',
                    generateFinanceExpensesCsv(filteredExpenses, currency, baseCurrency),
                  );
                  onNotify('لیست هزینه‌ها با فرمت CSV دانلود شد.', 'success');
                }}
                className="min-h-[40px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="h-4 w-4" />
                <span>خروجی CSV</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditingExpense(null);
                  setExpenseModalOpen(true);
                }}
                className="min-h-[40px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="h-4 w-4" />
                <span>ثبت هزینه جدید</span>
              </button>
            </div>
          </div>

          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-right">
                <thead className="bg-slate-50 dark:bg-slate-800/70 text-xs font-semibold text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-3 px-4 whitespace-nowrap">عنوان</th>
                    <th className="py-3 px-4 whitespace-nowrap">دسته‌بندی</th>
                    <th className="py-3 px-4 whitespace-nowrap">تاریخ</th>
                    <th className="py-3 px-4 whitespace-nowrap">شماره سند</th>
                    <th className="py-3 px-4 whitespace-nowrap">مبلغ</th>
                    <th className="py-3 px-4 text-left whitespace-nowrap">عملیات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredExpenses.map((exp) => {
                    const canEdit = isOwner || exp.createdBy === currentUserId;
                    return (
                      <tr key={exp.id} className={exp.deletedAt ? 'opacity-65' : ''}>
                        <td className="py-3 px-4">
                          <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                            {exp.title}
                          </p>
                          <p className="text-[11px] text-slate-400">
                            {exp.createdByName}
                            {exp.orderId ? ` · سفارش #${exp.orderId}` : ''}
                            {exp.notes ? ` · ${exp.notes}` : ''}
                          </p>
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                          {EXPENSE_CATEGORY_LABELS[exp.category]}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap">
                          {formatJalaliShort(exp.expenseDate)}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-500 font-mono-code whitespace-nowrap" dir="ltr">
                          {exp.referenceCode || '—'}
                        </td>
                        <td className="py-3 px-4 text-xs font-bold text-rose-700 dark:text-rose-400 tabular-nums whitespace-nowrap">
                          {formatCurrency(exp.amount, currency, baseCurrency)}
                        </td>
                        <td className="py-3 px-4 text-left whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              aria-label="تاریخچه"
                              onClick={() =>
                                void openHistory(`تاریخچه «${exp.title}»`, () =>
                                  onLoadExpenseHistory(exp.id),
                                )
                              }
                              className="h-8 w-8 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                            >
                              <History className="h-4 w-4" />
                            </button>
                            {!exp.deletedAt && canEdit && (
                              <button
                                type="button"
                                aria-label="ویرایش"
                                onClick={() => {
                                  setEditingExpense(exp);
                                  setExpenseModalOpen(true);
                                }}
                                className="h-8 w-8 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                              >
                                <Edit3 className="h-4 w-4" />
                              </button>
                            )}
                            {!exp.deletedAt && isOwner && (
                              <button
                                type="button"
                                aria-label="حذف"
                                onClick={() => void onDeleteExpense(exp)}
                                className="h-8 w-8 rounded-lg flex items-center justify-center text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            )}
                            {exp.deletedAt && isOwner && (
                              <button
                                type="button"
                                aria-label="بازیابی"
                                onClick={() => void onRestoreExpense(exp)}
                                className="h-8 px-2.5 rounded-lg text-xs font-medium text-teal-700 hover:bg-teal-50 dark:text-teal-400 dark:hover:bg-teal-950/40 inline-flex items-center gap-1 cursor-pointer"
                              >
                                <RotateCcw className="h-3.5 w-3.5" />
                                بازیابی
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {filteredExpenses.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-xs text-slate-400">
                        {expShowDeleted ? 'هزینه حذف‌شده‌ای وجود ندارد.' : 'هزینه‌ای مطابق فیلترها پیدا نشد.'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ---------------- TAB 3: MISC INCOME ---------------- */}
      {subTab === 'income' && (
        <div className="space-y-4">
          <div className="p-3.5 rounded-2xl bg-sky-50 dark:bg-sky-950/35 border border-sky-200 dark:border-sky-800/80 text-xs text-sky-900 dark:text-sky-200">
            درآمدهای ثبت‌شده در این بخش کاملاً جدا از فروش سفارش‌های ووکامرس نگهداری می‌شوند تا از دوبار شمردن فروش جلوگیری شود.
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="h-4 w-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={incSearch}
                  onChange={(e) => setIncSearch(e.target.value)}
                  placeholder="جستجو در درآمدهای متفرقه..."
                  className="min-h-[40px] w-52 sm:w-64 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pr-9 pl-3 text-xs text-slate-900 dark:text-slate-100"
                />
              </div>
              <select
                value={incCategory}
                onChange={(e) => setIncCategory(e.target.value as MiscIncomeCategory | 'all')}
                className="min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs text-slate-900 dark:text-slate-100"
              >
                <option value="all">همه انواع</option>
                {MISC_INCOME_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {MISC_INCOME_CATEGORY_LABELS[cat]}
                  </option>
                ))}
              </select>
              {isOwner && (
                <button
                  type="button"
                  onClick={() => setIncShowDeleted((v) => !v)}
                  className={`min-h-[40px] px-3 rounded-xl text-xs font-medium border cursor-pointer ${
                    incShowDeleted
                      ? 'bg-rose-50 border-rose-200 text-rose-800 dark:bg-rose-950/40 dark:border-rose-800 dark:text-rose-300'
                      : 'bg-white border-slate-200 text-slate-600 dark:bg-slate-900 dark:border-slate-700 dark:text-slate-300'
                  }`}
                >
                  {incShowDeleted ? 'نمایش حذف‌شده‌ها' : 'فعال‌ها'}
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                setEditingIncome(null);
                setIncomeModalOpen(true);
              }}
              className="min-h-[40px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              <span>ثبت درآمد متفرقه</span>
            </button>
          </div>

          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-right">
                <thead className="bg-slate-50 dark:bg-slate-800/70 text-xs font-semibold text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-3 px-4 whitespace-nowrap">عنوان</th>
                    <th className="py-3 px-4 whitespace-nowrap">نوع</th>
                    <th className="py-3 px-4 whitespace-nowrap">تاریخ</th>
                    <th className="py-3 px-4 whitespace-nowrap">شماره رسید</th>
                    <th className="py-3 px-4 whitespace-nowrap">مبلغ</th>
                    <th className="py-3 px-4 text-left whitespace-nowrap">عملیات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredIncome.map((inc) => {
                    const canEdit = isOwner || inc.createdBy === currentUserId;
                    return (
                      <tr key={inc.id} className={inc.deletedAt ? 'opacity-65' : ''}>
                        <td className="py-3 px-4">
                          <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                            {inc.title}
                          </p>
                          <p className="text-[11px] text-slate-400">
                            {inc.createdByName}
                            {inc.notes ? ` · ${inc.notes}` : ''}
                          </p>
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                          {MISC_INCOME_CATEGORY_LABELS[inc.category]}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap">
                          {formatJalaliShort(inc.incomeDate)}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-500 font-mono-code whitespace-nowrap" dir="ltr">
                          {inc.referenceCode || '—'}
                        </td>
                        <td className="py-3 px-4 text-xs font-bold text-sky-700 dark:text-sky-400 tabular-nums whitespace-nowrap">
                          {formatCurrency(inc.amount, currency, baseCurrency)}
                        </td>
                        <td className="py-3 px-4 text-left whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              aria-label="تاریخچه"
                              onClick={() =>
                                void openHistory(`تاریخچه «${inc.title}»`, () =>
                                  onLoadMiscIncomeHistory(inc.id),
                                )
                              }
                              className="h-8 w-8 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                            >
                              <History className="h-4 w-4" />
                            </button>
                            {!inc.deletedAt && canEdit && (
                              <button
                                type="button"
                                aria-label="ویرایش"
                                onClick={() => {
                                  setEditingIncome(inc);
                                  setIncomeModalOpen(true);
                                }}
                                className="h-8 w-8 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                              >
                                <Edit3 className="h-4 w-4" />
                              </button>
                            )}
                            {!inc.deletedAt && isOwner && (
                              <button
                                type="button"
                                aria-label="حذف"
                                onClick={() => void onDeleteMiscIncome(inc)}
                                className="h-8 w-8 rounded-lg flex items-center justify-center text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            )}
                            {inc.deletedAt && isOwner && (
                              <button
                                type="button"
                                aria-label="بازیابی"
                                onClick={() => void onRestoreMiscIncome(inc)}
                                className="h-8 px-2.5 rounded-lg text-xs font-medium text-teal-700 hover:bg-teal-50 dark:text-teal-400 dark:hover:bg-teal-950/40 inline-flex items-center gap-1 cursor-pointer"
                              >
                                <RotateCcw className="h-3.5 w-3.5" />
                                بازیابی
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {filteredIncome.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-xs text-slate-400">
                        {incShowDeleted ? 'درآمد حذف‌شده‌ای وجود ندارد.' : 'درآمد متفرقه‌ای ثبت نشده است.'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ---------------- TAB 4: ORDER PROFIT ---------------- */}
      {subTab === 'orders' && (
        <div className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="h-4 w-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={orderSearch}
                  onChange={(e) => setOrderSearch(e.target.value)}
                  placeholder="شماره سفارش یا مشتری..."
                  className="min-h-[40px] w-48 sm:w-56 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pr-9 pl-3 text-xs text-slate-900 dark:text-slate-100"
                />
              </div>

              {(
                [
                  { k: 'all', label: 'همه' },
                  { k: 'incomplete', label: 'ناقص' },
                  { k: 'loss', label: 'زیان‌ده' },
                  { k: 'low', label: 'کم‌سود' },
                  { k: 'profitable', label: 'سودآور' },
                ] as const
              ).map((f) => (
                <button
                  key={f.k}
                  type="button"
                  onClick={() => setOrderProfitFilter(f.k)}
                  className={`min-h-[36px] px-3 rounded-lg text-xs font-medium border cursor-pointer ${
                    orderProfitFilter === f.k
                      ? 'bg-slate-900 text-white border-slate-900 dark:bg-teal-600 dark:border-teal-600'
                      : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => {
                downloadCsv(
                  'taraz-order-profit.csv',
                  generateOrderProfitCsv(
                    filteredOrderProfits.map((x) => x.breakdown),
                    currency,
                    baseCurrency,
                  ),
                );
                onNotify('گزارش سود سفارش‌ها با فرمت CSV دانلود شد.', 'success');
              }}
              className="min-h-[40px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="h-4 w-4" />
              <span>خروجی CSV</span>
            </button>
          </div>

          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-right">
                <thead className="bg-slate-50 dark:bg-slate-800/70 text-xs font-semibold text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-3 px-4 whitespace-nowrap">سفارش</th>
                    <th className="py-3 px-4 whitespace-nowrap">فروش خالص</th>
                    <th className="py-3 px-4 whitespace-nowrap">تخفیف / ارسال</th>
                    <th className="py-3 px-4 whitespace-nowrap">بهای کالاها</th>
                    <th className="py-3 px-4 whitespace-nowrap">هزینه جانبی</th>
                    <th className="py-3 px-4 whitespace-nowrap">سود ناخالص</th>
                    <th className="py-3 px-4 whitespace-nowrap">سود خالص تخمینی</th>
                    <th className="py-3 px-4 text-left whitespace-nowrap">اقدام</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredOrderProfits.map(({ order, breakdown }) => (
                    <tr key={order.id}>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => onOpenOrderDetail?.(order.id)}
                          className="text-xs font-bold text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
                        >
                          #{breakdown.orderNumber}
                        </button>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {breakdown.customerName}
                        </p>
                      </td>
                      <td className="py-3 px-4 text-xs font-semibold tabular-nums whitespace-nowrap text-slate-900 dark:text-slate-100">
                        {formatCurrency(breakdown.netSales, currency, baseCurrency)}
                      </td>
                      <td className="py-3 px-4 text-[11px] tabular-nums whitespace-nowrap text-slate-500 dark:text-slate-400">
                        تخفیف: {formatCompactCurrency(breakdown.discount, currency, baseCurrency)}
                        <br />
                        ارسال: {formatCompactCurrency(breakdown.shippingCharged, currency, baseCurrency)}
                      </td>
                      <td className="py-3 px-4 text-xs whitespace-nowrap">
                        {breakdown.cogsComplete && breakdown.cogsTotal !== null ? (
                          <span className="tabular-nums text-slate-900 dark:text-slate-100">
                            {formatCurrency(breakdown.cogsTotal, currency, baseCurrency)}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:text-amber-300">
                            <AlertTriangle className="h-3 w-3" />
                            ناقص ({formatNumber(breakdown.missingCostItemsCount)} قلم)
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-xs tabular-nums whitespace-nowrap text-slate-600 dark:text-slate-300">
                        {formatCurrency(breakdown.totalDirectExtraCosts, currency, baseCurrency)}
                      </td>
                      <td className="py-3 px-4 text-xs font-semibold tabular-nums whitespace-nowrap text-slate-900 dark:text-slate-100">
                        {breakdown.grossProfit !== null
                          ? formatCurrency(breakdown.grossProfit, currency, baseCurrency)
                          : 'ناقص'}
                      </td>
                      <td className="py-3 px-4 text-xs font-bold tabular-nums whitespace-nowrap">
                        {breakdown.netProfitEstimate !== null ? (
                          <span
                            className={
                              breakdown.netProfitEstimate < 0
                                ? 'text-rose-700 dark:text-rose-400'
                                : breakdown.marginPct !== null && breakdown.marginPct < 15
                                  ? 'text-amber-700 dark:text-amber-400'
                                  : 'text-emerald-700 dark:text-emerald-400'
                            }
                          >
                            {formatCurrency(breakdown.netProfitEstimate, currency, baseCurrency)}
                            {breakdown.marginPct !== null && (
                              <span className="block text-[11px] font-normal">
                                حاشیه: {toPersianDigits(breakdown.marginPct)}٪
                              </span>
                            )}
                          </span>
                        ) : (
                          <span className="text-amber-700 dark:text-amber-400 font-normal">ناقص</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-left whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setCostModalOrder(order)}
                          className="min-h-[34px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-teal-700 dark:text-teal-400 hover:bg-teal-50 dark:hover:bg-teal-950/30 cursor-pointer"
                        >
                          ثبت / ویرایش بها
                        </button>
                      </td>
                    </tr>
                  ))}
                  {filteredOrderProfits.length === 0 && (
                    <tr>
                      <td colSpan={8} className="py-10 text-center text-xs text-slate-400">
                        سفارشی در این فیلتر یافت نشد.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ---------------- TAB 5: REPORTS ---------------- */}
      {subTab === 'reports' && (
        <div className="space-y-6">
          {/* Action bar for financial CSV exports */}
          <div className="flex flex-wrap items-center justify-between gap-2 p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                گزارش‌های سود و زیان زبیلو
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                گزارش روزانه، ماهانه، دسته‌بندی هزینه‌ها و سفارش‌های کم‌سود یا زیان‌ده
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  downloadCsv(
                    'taraz-daily-profit.csv',
                    generateFinanceDailyCsv(dailySeries, currency, baseCurrency),
                  );
                  onNotify('گزارش روزانه فروش و سود دانلود شد.', 'success');
                }}
                className="min-h-[38px] px-3.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                <span>CSV روزانه سود</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  downloadCsv(
                    'taraz-expenses-report.csv',
                    generateFinanceExpensesCsv(
                      expenses.filter((e) => !e.deletedAt && (isOwner || e.category !== 'payroll')),
                      currency,
                      baseCurrency,
                    ),
                  );
                  onNotify('گزارش هزینه‌ها دانلود شد.', 'success');
                }}
                className="min-h-[38px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                <span>CSV هزینه‌ها</span>
              </button>
            </div>
          </div>

          {/* Monthly Trend Chart */}
          <section className="p-4 sm:p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
              گزارش ماهانه فروش، هزینه و سود
            </h3>
            <div className="h-60 w-full min-w-0" dir="ltr">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={monthlySeries} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={gridColor} />
                  <XAxis dataKey="label" tick={{ fill: tickColor, fontSize: 11 }} tickLine={false} axisLine={false} />
                  <YAxis
                    tick={{ fill: tickColor, fontSize: 11 }}
                    tickLine={false}
                    axisLine={false}
                    width={64}
                    tickFormatter={(v) => `\u200F${formatCompactCurrency(Number(v), currency, baseCurrency)}`}
                  />
                  <Tooltip
                    content={({ active, payload }) => {
                      if (!active || !payload?.length) return null;
                      const row = payload[0].payload as (typeof monthlySeries)[number];
                      return (
                        <div dir="rtl" className="rounded-xl bg-slate-900 text-white border border-slate-700 px-3 py-2 text-xs shadow-lg space-y-0.5">
                          <p className="font-bold">{row.label}</p>
                          <p className="tabular-nums text-teal-300">
                            فروش خالص: {formatCurrency(row.netSales, currency, baseCurrency)}
                          </p>
                          <p className="tabular-nums text-rose-300">
                            هزینه‌ها: {formatCurrency(row.expenses, currency, baseCurrency)}
                          </p>
                          <p className="tabular-nums text-emerald-300">
                            سود تخمینی: {row.profitEstimate !== null ? formatCurrency(row.profitEstimate, currency, baseCurrency) : 'ناقص'}
                          </p>
                        </div>
                      );
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar name="فروش خالص" dataKey="netSales" fill="#0f766e" radius={[4, 4, 0, 0]} maxBarSize={28} isAnimationActive={false} />
                  <Bar name="هزینه‌ها" dataKey="expenses" fill="#e11d48" radius={[4, 4, 0, 0]} maxBarSize={28} isAnimationActive={false} />
                  <Bar name="سود تخمینی" dataKey="profitEstimate" fill="#059669" radius={[4, 4, 0, 0]} maxBarSize={28} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </section>

          {/* Product Reports + Low-Margin Orders */}
          <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="p-4 sm:p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                پرفروش‌ترین محصولات
              </h3>
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                {topSellingProducts.map((p) => (
                  <li key={p.productId} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <p className="font-medium text-slate-900 dark:text-slate-100 truncate">{p.name}</p>
                      <p className="text-[11px] text-slate-400 tabular-nums">
                        {formatNumber(p.unitsSold)} عدد فروش
                      </p>
                    </div>
                    <span className="font-bold text-slate-900 dark:text-slate-100 tabular-nums shrink-0">
                      {formatCurrency(p.revenue, currency, baseCurrency)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="p-4 sm:p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                سودآورترین محصولات (با قیمت خرید کامل)
              </h3>
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                {mostProfitableProducts.map((p) => (
                  <li key={p.productId} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <p className="font-medium text-slate-900 dark:text-slate-100 truncate">{p.name}</p>
                      <p className="text-[11px] text-slate-400 tabular-nums">
                        حاشیه سود: {p.marginPct !== null ? `${toPersianDigits(p.marginPct)}٪` : 'ناقص'}
                      </p>
                    </div>
                    <span className="font-bold text-emerald-700 dark:text-emerald-400 tabular-nums shrink-0">
                      {p.grossProfit !== null ? formatCurrency(p.grossProfit, currency, baseCurrency) : 'ناقص'}
                    </span>
                  </li>
                ))}
                {mostProfitableProducts.length === 0 && (
                  <li className="py-6 text-center text-xs text-slate-400">
                    هنوز محصولی با بهای تمام‌شده کامل در این بازه ثبت نشده است.
                  </li>
                )}
              </ul>
            </div>
          </section>

          <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                سفارش‌های زیان‌ده یا کم‌سود (حاشیه زیر ۱۵٪)
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-right">
                <thead className="bg-slate-50 dark:bg-slate-800/60 text-xs font-semibold text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-3 px-4 whitespace-nowrap">سفارش</th>
                    <th className="py-3 px-4 whitespace-nowrap">فروش خالص</th>
                    <th className="py-3 px-4 whitespace-nowrap">سود خالص تخمینی</th>
                    <th className="py-3 px-4 text-left whitespace-nowrap">حاشیه سود</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {lossOrLowMarginOrders.map(({ order, breakdown }) => (
                    <tr key={order.id}>
                      <td className="py-2.5 px-4 text-xs font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        #{breakdown.orderNumber} — {breakdown.customerName}
                      </td>
                      <td className="py-2.5 px-4 text-xs tabular-nums whitespace-nowrap text-slate-700 dark:text-slate-300">
                        {formatCurrency(breakdown.netSales, currency, baseCurrency)}
                      </td>
                      <td
                        className={`py-2.5 px-4 text-xs font-bold tabular-nums whitespace-nowrap ${
                          (breakdown.netProfitEstimate ?? 0) < 0
                            ? 'text-rose-700 dark:text-rose-400'
                            : 'text-amber-700 dark:text-amber-400'
                        }`}
                      >
                        {breakdown.netProfitEstimate !== null
                          ? formatCurrency(breakdown.netProfitEstimate, currency, baseCurrency)
                          : 'ناقص'}
                      </td>
                      <td className="py-2.5 px-4 text-left text-xs tabular-nums whitespace-nowrap">
                        {breakdown.marginPct !== null ? `${toPersianDigits(breakdown.marginPct)}٪` : 'ناقص'}
                      </td>
                    </tr>
                  ))}
                  {lossOrLowMarginOrders.length === 0 && (
                    <tr>
                      <td colSpan={4} className="py-8 text-center text-xs text-slate-400">
                        سفارش زیان‌ده یا کم‌سود با اطلاعات کامل در این بازه ثبت نشده است.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {/* Preserve 100% of existing sales analytics reports below */}
          <div className="pt-4 border-t border-slate-200 dark:border-slate-800">
            {salesReportsContent}
          </div>
        </div>
      )}

      {/* Modals */}
      <ExpenseModal
        open={expenseModalOpen}
        editing={editingExpense}
        defaultDate={todayKey}
        isOwner={isOwner}
        currency={currency}
        baseCurrency={baseCurrency}
        orders={orders}
        saving={saving}
        onClose={() => setExpenseModalOpen(false)}
        onSubmit={onSaveExpense}
      />

      <MiscIncomeModal
        open={incomeModalOpen}
        editing={editingIncome}
        defaultDate={todayKey}
        currency={currency}
        baseCurrency={baseCurrency}
        saving={saving}
        onClose={() => setIncomeModalOpen(false)}
        onSubmit={onSaveMiscIncome}
      />

      <OrderCostModal
        order={costModalOrder}
        itemCosts={itemCosts}
        extraCosts={costModalOrder ? extraCostsMap[costModalOrder.id] : undefined}
        currency={currency}
        baseCurrency={baseCurrency}
        saving={saving}
        onClose={() => setCostModalOrder(null)}
        onSave={onSaveOrderCosts}
      />

      <FinanceHistoryModal
        open={historyState.open}
        title={historyState.title}
        loading={historyState.loading}
        entries={historyState.entries}
        onClose={() => setHistoryState((s) => ({ ...s, open: false }))}
      />
    </div>
  );
}
