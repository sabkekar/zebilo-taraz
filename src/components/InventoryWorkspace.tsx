import { useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  Download,
  History,
  Info,
  Package,
  PackageCheck,
  PackagePlus,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Truck,
} from 'lucide-react';
import type {
  FinanceHistoryEntry,
  InventoryIssue,
  InventoryIssueStatus,
  InventoryIssueType,
  InventoryMovement,
  InventoryMovementDirection,
  InventoryMovementType,
  OkalaSyncRun,
  Order,
  OrderOps,
  Product,
  PurchaseInvoice,
} from '../types';
import {
  INVENTORY_ISSUE_STATUSES,
  INVENTORY_ISSUE_STATUS_LABELS,
  INVENTORY_ISSUE_STATUS_STYLES,
  INVENTORY_ISSUE_TYPES,
  INVENTORY_ISSUE_TYPE_LABELS,
  INVENTORY_MOVEMENT_TYPES,
  INVENTORY_MOVEMENT_TYPE_LABELS,
  INVENTORY_MOVEMENT_TYPE_STYLES,
  buildInventoryDailySeries,
  buildReconciliationRows,
  canDispatchOrderStatus,
  computeInventoryOverviewSummary,
  generateInventoryIssuesCsv,
  generateMovementsCsv,
  generateReconciliationCsv,
  getOrderDispatchedProductIds,
  isPurchaseReceived,
} from '../utils/inventory';
import { ORDER_OP_STATUS_LABELS } from '../utils/orderOps';
import {
  formatJalaliFull,
  formatJalaliShort,
  formatNumber,
  getLocalDayKey,
  toPersianDigits,
} from '../utils/analytics';
import {
  InventoryHistoryModal,
  InventoryIssueDetailModal,
  InventoryIssueModal,
  InventoryReverseModal,
} from './InventoryModals';

export type InventorySubTab = 'overview' | 'ledger' | 'entry' | 'issues' | 'reports';

type ReportMode =
  | 'reconciliation'
  | 'daily'
  | 'waste'
  | 'zero_movement'
  | 'slow_moving'
  | 'product';

interface InventoryWorkspaceProps {
  movements: InventoryMovement[];
  issues: InventoryIssue[];
  products: Product[];
  purchases: PurchaseInvoice[];
  orders: Order[];
  orderOpsById: Record<number, OrderOps>;
  lastOkalaRun: OkalaSyncRun | null;
  isLiveMode: boolean;
  isOwner: boolean;
  loading?: boolean;
  saving?: boolean;
  onRefresh: () => void;
  onCreateMovement: (payload: {
    wcProductId: number | null;
    productName: string;
    sku: string;
    movementType: Exclude<InventoryMovementType, 'purchase_reversal'>;
    quantity: number;
    movementDate: string;
    referenceCode: string;
    notes: string;
  }) => Promise<boolean>;
  onReverseMovement: (movement: InventoryMovement, reason: string) => Promise<boolean>;
  onReceivePurchase: (purchase: PurchaseInvoice) => Promise<void>;
  onReversePurchaseReceipt: (purchase: PurchaseInvoice, reason: string) => Promise<void>;
  onDispatchOrder: (order: Order) => Promise<void>;
  onReturnOrderItem: (payload: {
    order: Order;
    wcProductId: number;
    productName: string;
    sku: string;
    quantity: number;
    notes: string;
  }) => Promise<boolean>;
  onCreateIssue: (payload: {
    wcProductId: number | null;
    productName: string;
    sku: string;
    issueType: InventoryIssueType;
    quantity: number;
    description: string;
    attachmentId: number | null;
    attachmentUrl: string;
    adjustmentMovementType: 'waste_out' | 'adjustment_out' | 'adjustment_in' | '';
  }) => Promise<boolean>;
  onUpdateIssue: (
    issue: InventoryIssue,
    patch: {
      status: InventoryIssueStatus;
      resolutionNote: string;
      adjustmentMovementType: 'waste_out' | 'adjustment_out' | 'adjustment_in' | '';
    },
  ) => Promise<boolean>;
  onUploadIssueImage: (dataUrl: string) => Promise<{ attachmentId: number | null; attachmentUrl: string } | null>;
  onLoadMovementHistory: (movementId: number) => Promise<FinanceHistoryEntry[]>;
  onLoadIssueHistory: (issueId: number) => Promise<FinanceHistoryEntry[]>;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

const SUB_TABS: Array<{ key: InventorySubTab; label: string }> = [
  { key: 'overview', label: 'نمای کلی انبار' },
  { key: 'ledger', label: 'گردش کالا' },
  { key: 'entry', label: 'ثبت ورود و خروج' },
  { key: 'issues', label: 'ضایعات و مغایرت‌ها' },
  { key: 'reports', label: 'گزارش موجودی و اختلاف‌ها' },
];

const MANUAL_MOVEMENT_TYPES: Array<{
  value: Exclude<InventoryMovementType, 'purchase_reversal'>;
  label: string;
}> = [
  { value: 'adjustment_in', label: 'افزایش / موجودی افتتاحیه داخلی' },
  { value: 'adjustment_out', label: 'اصلاح کاهشی داخلی' },
  { value: 'purchase_in', label: 'ورود کالا (سایر خریدها)' },
  { value: 'return_in', label: 'برگشت کالا به انبار' },
  { value: 'waste_out', label: 'خروج بابت ضایعات و خرابی' },
  { value: 'order_out', label: 'خروج دستی بابت سفارش' },
];

function downloadCsvFile(filename: string, csvText: string) {
  const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

const OKALA_STATUS_LABEL: Record<string, string> = {
  ok: 'موفق',
  success: 'موفق',
  partial: 'نیمه‌موفق',
  error: 'دارای خطا',
};

export function InventoryWorkspace({
  movements,
  issues,
  products,
  purchases,
  orders,
  orderOpsById,
  lastOkalaRun,
  isLiveMode,
  isOwner,
  loading = false,
  saving = false,
  onRefresh,
  onCreateMovement,
  onReverseMovement,
  onReceivePurchase,
  onReversePurchaseReceipt,
  onDispatchOrder,
  onReturnOrderItem,
  onCreateIssue,
  onUpdateIssue,
  onUploadIssueImage,
  onLoadMovementHistory,
  onLoadIssueHistory,
  onNotify,
}: InventoryWorkspaceProps) {
  const todayKey = useMemo(() => getLocalDayKey(new Date()), []);
  const [subTab, setSubTab] = useState<InventorySubTab>('overview');

  // Ledger filters
  const [ledgerSearch, setLedgerSearch] = useState('');
  const [ledgerType, setLedgerType] = useState<InventoryMovementType | 'all'>('all');
  const [ledgerDirection, setLedgerDirection] = useState<InventoryMovementDirection | 'all'>('all');
  const [ledgerProduct, setLedgerProduct] = useState<string>('all');
  const [ledgerFrom, setLedgerFrom] = useState('');
  const [ledgerTo, setLedgerTo] = useState('');

  // Issues filters
  const [issueStatusFilter, setIssueStatusFilter] = useState<InventoryIssueStatus | 'all'>('all');
  const [issueTypeFilter, setIssueTypeFilter] = useState<InventoryIssueType | 'all'>('all');

  // Reports filters
  const [reportMode, setReportMode] = useState<ReportMode>('reconciliation');
  const [reportFrom, setReportFrom] = useState('');
  const [reportTo, setReportTo] = useState('');
  const [reportOnlyVariance, setReportOnlyVariance] = useState(false);
  const [reportProductId, setReportProductId] = useState<string>(products[0] ? String(products[0].id) : '');

  // Manual movement form
  const [manualProductId, setManualProductId] = useState<string>(products[0] ? String(products[0].id) : '');
  const [manualCustomName, setManualCustomName] = useState('');
  const [manualType, setManualType] = useState<Exclude<InventoryMovementType, 'purchase_reversal'>>('adjustment_in');
  const [manualQty, setManualQty] = useState('1');
  const [manualDate, setManualDate] = useState(todayKey);
  const [manualRefCode, setManualRefCode] = useState('');
  const [manualNotes, setManualNotes] = useState('');

  // Purchase receipt inline reversal reason
  const [reversingPurchaseId, setReversingPurchaseId] = useState<number | null>(null);
  const [purchaseRevReason, setPurchaseRevReason] = useState('');

  // Quick order return state
  const [returnOrderId, setReturnOrderId] = useState<number | null>(null);
  const [returnProductId, setReturnProductId] = useState<string>('');
  const [returnQty, setReturnQty] = useState('1');
  const [returnNote, setReturnNote] = useState('');

  // Modals
  const [issueModalOpen, setIssueModalOpen] = useState(false);
  const [detailIssueId, setDetailIssueId] = useState<number | null>(null);
  const [reverseTarget, setReverseTarget] = useState<InventoryMovement | null>(null);
  const [historyModal, setHistoryModal] = useState<{
    open: boolean;
    title: string;
    loading: boolean;
    entries: FinanceHistoryEntry[];
  }>({ open: false, title: '', loading: false, entries: [] });

  const reconRows = useMemo(
    () =>
      buildReconciliationRows({
        products,
        movements,
        issues,
        orders,
        dateFrom: reportFrom || undefined,
        dateTo: reportTo || undefined,
      }),
    [products, movements, issues, orders, reportFrom, reportTo],
  );

  const overview = useMemo(
    () => computeInventoryOverviewSummary(movements, issues, reconRows, 3),
    [movements, issues, reconRows],
  );

  const discrepancyRows = useMemo(
    () => reconRows.filter((r) => r.variance !== null && Math.abs(r.variance) > 0.001),
    [reconRows],
  );

  const filteredMovements = useMemo(() => {
    const q = ledgerSearch.trim().toLowerCase();
    return [...movements]
      .sort((a, b) => (b.movementDate || b.createdAt).localeCompare(a.movementDate || a.createdAt))
      .filter((m) => {
        if (ledgerType !== 'all' && m.movementType !== ledgerType) return false;
        if (ledgerDirection !== 'all' && m.direction !== ledgerDirection) return false;
        if (ledgerProduct !== 'all' && String(m.wcProductId ?? '') !== ledgerProduct) return false;
        if (ledgerFrom && m.movementDay < ledgerFrom) return false;
        if (ledgerTo && m.movementDay > ledgerTo) return false;
        if (q) {
          const hay = `${m.productName} ${m.sku} ${m.referenceCode} ${m.notes} ${m.createdByName}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
  }, [movements, ledgerSearch, ledgerType, ledgerDirection, ledgerProduct, ledgerFrom, ledgerTo]);

  const filteredIssues = useMemo(
    () =>
      [...issues]
        .sort((a, b) => b.reportedAt.localeCompare(a.reportedAt))
        .filter((i) => {
          if (issueStatusFilter !== 'all' && i.status !== issueStatusFilter) return false;
          if (issueTypeFilter !== 'all' && i.issueType !== issueTypeFilter) return false;
          return true;
        }),
    [issues, issueStatusFilter, issueTypeFilter],
  );

  const eligiblePurchases = useMemo(
    () => purchases.filter((p) => !p.deletedAt && (p.status === 'confirmed' || p.status === 'paid')),
    [purchases],
  );

  const recentOrders = useMemo(() => orders.slice(0, 12), [orders]);

  const dailySeries = useMemo(
    () => buildInventoryDailySeries(movements, reportFrom || undefined, reportTo || undefined),
    [movements, reportFrom, reportTo],
  );

  const wasteMovements = useMemo(
    () =>
      movements.filter((m) => {
        if (m.movementType !== 'waste_out' || m.status !== 'posted') return false;
        if (reportFrom && m.movementDay < reportFrom) return false;
        if (reportTo && m.movementDay > reportTo) return false;
        return true;
      }),
    [movements, reportFrom, reportTo],
  );

  const productLedgerRows = useMemo(() => {
    const pid = Number(reportProductId);
    if (!pid) return [];
    return movements
      .filter((m) => {
        if (m.wcProductId !== pid) return false;
        if (reportFrom && m.movementDay < reportFrom) return false;
        if (reportTo && m.movementDay > reportTo) return false;
        return true;
      })
      .sort((a, b) => b.movementDate.localeCompare(a.movementDate));
  }, [movements, reportProductId, reportFrom, reportTo]);

  const detailIssue = useMemo(
    () => (detailIssueId !== null ? issues.find((i) => i.id === detailIssueId) ?? null : null),
    [issues, detailIssueId],
  );

  async function handleOpenMovementHistory(m: InventoryMovement) {
    setHistoryModal({
      open: true,
      title: `تاریخچه گردش #${toPersianDigits(m.id)} — ${m.productName}`,
      loading: true,
      entries: [],
    });
    const entries = await onLoadMovementHistory(m.id);
    setHistoryModal((prev) => ({ ...prev, loading: false, entries }));
  }

  async function handleOpenIssueHistory(iss: InventoryIssue) {
    setHistoryModal({
      open: true,
      title: `تاریخچه گزارش #${toPersianDigits(iss.id)} — ${iss.productName}`,
      loading: true,
      entries: [],
    });
    const entries = await onLoadIssueHistory(iss.id);
    setHistoryModal((prev) => ({ ...prev, loading: false, entries }));
  }

  async function handleManualSubmit(e: FormEvent) {
    e.preventDefault();
    const qtyNum = Number(manualQty);
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
      onNotify('تعداد باید عددی مثبت باشد.', 'error');
      return;
    }
    const chosen = manualProductId
      ? products.find((p) => String(p.id) === manualProductId) ?? null
      : null;
    const finalName = chosen ? chosen.name : manualCustomName.trim();
    if (!finalName) {
      onNotify('لطفاً محصول یا نام کالا را مشخص کنید.', 'error');
      return;
    }

    const ok = await onCreateMovement({
      wcProductId: chosen ? chosen.id : null,
      productName: finalName,
      sku: chosen?.sku ?? '',
      movementType: manualType,
      quantity: qtyNum,
      movementDate: manualDate ? `${manualDate}T12:00:00Z` : new Date().toISOString(),
      referenceCode: manualRefCode.trim(),
      notes: manualNotes.trim(),
    });
    if (ok) {
      setManualQty('1');
      setManualRefCode('');
      setManualNotes('');
      setManualCustomName('');
    }
  }

  return (
    <div className="space-y-5" dir="rtl">
      {/* Header & Refresh */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <Package className="h-5 w-5 text-teal-600 dark:text-teal-400" />
            مدیریت انبار و گردش کالا
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            دفتر مستقل ورود، خروج، ضایعات و تطبیق موجودی داخلی با ووکامرس — بدون تغییر مستقیم موجودی یا قیمت سایت
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setIssueModalOpen(true)}
            className="h-9 px-3.5 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            ثبت ضایعات / مغایرت
          </button>
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            aria-label="بروزرسانی اطلاعات انبار"
            className="h-9 w-9 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* 5 Internal Sub-Tabs */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1 border-b border-slate-200 dark:border-slate-800">
        {SUB_TABS.map((tab) => {
          const active = subTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setSubTab(tab.key)}
              className={`h-9 px-3.5 rounded-t-xl text-xs font-semibold whitespace-nowrap transition-colors border-b-2 cursor-pointer shrink-0 ${
                active
                  ? 'border-teal-600 text-teal-800 dark:text-teal-300 bg-teal-50/70 dark:bg-teal-950/30'
                  : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800/50'
              }`}
            >
              {tab.label}
              {tab.key === 'issues' && overview.openIssueCount > 0 && (
                <span className="ms-1.5 inline-flex items-center justify-center px-1.5 py-0.2 rounded bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-300 text-[10px] tabular-nums">
                  {formatNumber(overview.openIssueCount)}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* --- SUB-TAB 1: OVERVIEW --- */}
      {subTab === 'overview' && (
        <div className="space-y-5">
          {/* Read-only Safety Notice & Okala Sync Monitor */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-start gap-3">
              <ShieldCheck className="h-5 w-5 text-teal-600 dark:text-teal-400 shrink-0 mt-0.5" />
              <div className="space-y-1 text-xs leading-5">
                <h3 className="font-bold text-slate-900 dark:text-slate-100">
                  استقلال کامل از موجودی ووکامرس
                </h3>
                <p className="text-slate-600 dark:text-slate-400">
                  تمامی ثبت‌های ورود، خروج، رسید خرید، خروج سفارش و ضایعات صرفاً در دفتر داخلی تراز ذخیره می‌شوند و هیچ موجودی یا قیمت فروشی در ووکامرس توسط این بخش تغییر نمی‌کند.
                </p>
              </div>
            </div>

            <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-start gap-3">
              <Info className="h-5 w-5 text-sky-600 dark:text-sky-400 shrink-0 mt-0.5" />
              <div className="space-y-1 text-xs leading-5 flex-1 min-w-0">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-bold text-slate-900 dark:text-slate-100">
                    وضعیت آخرین همگام‌سازی اکالا (فقط خواندنی)
                  </h3>
                  {lastOkalaRun ? (
                    <span className="px-2 py-0.5 rounded border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 text-[11px] font-medium">
                      {OKALA_STATUS_LABEL[lastOkalaRun.status] || lastOkalaRun.status}
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[11px] font-medium">
                      نامشخص / بدون گزارش
                    </span>
                  )}
                </div>
                {lastOkalaRun ? (
                  <p className="text-slate-600 dark:text-slate-400 tabular-nums">
                    آخرین اجرا: <strong>{formatJalaliFull(lastOkalaRun.finishedAt || lastOkalaRun.startedAt)}</strong>
                    {' · '}بررسی‌شده: {formatNumber(lastOkalaRun.checkedCount)}
                    {' · '}تغییر موجودی: {formatNumber(lastOkalaRun.stockChangedCount)}
                    {lastOkalaRun.errorCount > 0 ? ` · خطا: ${formatNumber(lastOkalaRun.errorCount)}` : ''}
                  </p>
                ) : (
                  <p className="text-slate-600 dark:text-slate-400">
                    نامشخص — هنوز گزارشی از همگام‌سازی اکالا ثبت نشده است. به‌روزرسانی خودکار قیمت و موجودی سایت از مسیر خارجی اکالا انجام می‌شود.
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5 tabular-nums">
            <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 mb-1.5">
                <span>کل ورود ثبت‌شده</span>
                <ArrowDownLeft className="h-4 w-4 text-emerald-600" />
              </div>
              <div className="text-2xl font-bold text-slate-900 dark:text-slate-100">
                {formatNumber(overview.totalInQty)}
              </div>
              <div className="text-[11px] text-slate-400 mt-1">
                برگشتی مشتری: {formatNumber(overview.totalReturnQty)}
              </div>
            </div>
            <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 mb-1.5">
                <span>کل خروج ثبت‌شده</span>
                <ArrowUpRight className="h-4 w-4 text-indigo-600" />
              </div>
              <div className="text-2xl font-bold text-slate-900 dark:text-slate-100">
                {formatNumber(overview.totalOutQty)}
              </div>
              <div className="text-[11px] text-slate-400 mt-1">
                کل ردیف‌های دفتر: {formatNumber(overview.totalMovementsCount)}
              </div>
            </div>
            <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 mb-1.5">
                <span>ضایعات و موارد باز</span>
                <AlertTriangle className="h-4 w-4 text-rose-600" />
              </div>
              <div className="text-2xl font-bold text-rose-700 dark:text-rose-400">
                {formatNumber(overview.totalWasteQty)}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                موارد باز ضایعات/مغایرت: {formatNumber(overview.openIssueCount)}
              </div>
            </div>
            <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 mb-1.5">
                <span>کالاهای دارای مغایرت</span>
                <PackageCheck className="h-4 w-4 text-amber-600" />
              </div>
              <div className="text-2xl font-bold text-amber-700 dark:text-amber-400">
                {formatNumber(overview.discrepancyCount)}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                بدون گردش: {formatNumber(overview.zeroMovementCount)} · کم‌گردش: {formatNumber(overview.slowMovingCount)}
              </div>
            </div>
          </div>

          {/* Discrepancy Highlights & Recent Movements */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  مهم‌ترین اختلاف‌های داخلی و ووکامرس
                </h3>
                <button
                  type="button"
                  onClick={() => setSubTab('reports')}
                  className="text-xs text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
                >
                  گزارش کامل
                </button>
              </div>
              {discrepancyRows.length === 0 ? (
                <p className="text-xs text-slate-400 py-6 text-center">مغایرتی بین موجودی داخلی و ووکامرس وجود ندارد.</p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs tabular-nums">
                  {discrepancyRows.slice(0, 5).map((r) => (
                    <div key={r.wcProductId} className="py-2.5 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">{r.productName}</div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          داخلی: {formatNumber(r.internalStock)} · ووکامرس: {r.wcStock === null ? 'نامشخص' : formatNumber(r.wcStock)}
                        </div>
                      </div>
                      <span
                        dir="ltr"
                        className={`inline-block px-2 py-0.5 rounded border text-[11px] font-bold shrink-0 ${
                          (r.variance ?? 0) < 0
                            ? 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800'
                            : 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800'
                        }`}
                      >
                        {(r.variance ?? 0) > 0 ? `+${formatNumber(r.variance ?? 0)}` : formatNumber(r.variance ?? 0)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  آخرین گردش‌های ثبت‌شده
                </h3>
                <button
                  type="button"
                  onClick={() => setSubTab('ledger')}
                  className="text-xs text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
                >
                  دفتر کامل
                </button>
              </div>
              {filteredMovements.length === 0 ? (
                <p className="text-xs text-slate-400 py-6 text-center">هنوز گردشی ثبت نشده است.</p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs tabular-nums">
                  {filteredMovements.slice(0, 5).map((m) => (
                    <div key={m.id} className="py-2.5 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">{m.productName}</span>
                          <span className={`px-1.5 py-0.5 rounded border text-[10px] font-medium ${INVENTORY_MOVEMENT_TYPE_STYLES[m.movementType]}`}>
                            {INVENTORY_MOVEMENT_TYPE_LABELS[m.movementType]}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {formatJalaliShort(m.movementDay)} · {m.referenceCode || 'ثبت دستی'}
                        </div>
                      </div>
                      <span
                        dir="ltr"
                        className={`inline-block font-bold shrink-0 ${
                          m.direction === 'in'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-rose-700 dark:text-rose-400'
                        }`}
                      >
                        {m.direction === 'in' ? `+${formatNumber(m.quantity)}` : `−${formatNumber(m.quantity)}`}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* --- SUB-TAB 2: IMMUTABLE LEDGER --- */}
      {subTab === 'ledger' && (
        <div className="space-y-4">
          <div className="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col gap-3">
            <div className="flex flex-col md:flex-row gap-2.5">
              <div className="relative flex-1">
                <Search className="h-4 w-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={ledgerSearch}
                  onChange={(e) => setLedgerSearch(e.target.value)}
                  placeholder="جستجو در نام کالا، مرجع، توضیحات یا ثبت‌کننده..."
                  className="w-full h-9 ps-9 pe-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100"
                />
              </div>
              <button
                type="button"
                onClick={() => {
                  downloadCsvFile(`taraz-inventory-ledger-${todayKey}.csv`, generateMovementsCsv(filteredMovements));
                  onNotify('خروجی CSV دفتر گردش انبار دریافت شد.', 'success');
                }}
                className="h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
              >
                <Download className="h-3.5 w-3.5" />
                خروجی CSV
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
              <select
                aria-label="فیلتر محصول"
                value={ledgerProduct}
                onChange={(e) => setLedgerProduct(e.target.value)}
                className="h-9 px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-700 dark:text-slate-200"
              >
                <option value="all">همه محصولات</option>
                {products.map((p) => (
                  <option key={p.id} value={String(p.id)}>
                    {p.name}
                  </option>
                ))}
              </select>
              <select
                aria-label="فیلتر نوع گردش"
                value={ledgerType}
                onChange={(e) => setLedgerType(e.target.value as InventoryMovementType | 'all')}
                className="h-9 px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-700 dark:text-slate-200"
              >
                <option value="all">همه انواع</option>
                {INVENTORY_MOVEMENT_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {INVENTORY_MOVEMENT_TYPE_LABELS[t]}
                  </option>
                ))}
              </select>
              <select
                aria-label="فیلتر جهت"
                value={ledgerDirection}
                onChange={(e) => setLedgerDirection(e.target.value as InventoryMovementDirection | 'all')}
                className="h-9 px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-700 dark:text-slate-200"
              >
                <option value="all">ورود و خروج</option>
                <option value="in">فقط ورود</option>
                <option value="out">فقط خروج</option>
              </select>
              <input
                type="date"
                dir="ltr"
                aria-label="از تاریخ"
                value={ledgerFrom}
                onChange={(e) => setLedgerFrom(e.target.value)}
                className="h-9 px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-700 dark:text-slate-200"
              />
              <input
                type="date"
                dir="ltr"
                aria-label="تا تاریخ"
                value={ledgerTo}
                onChange={(e) => setLedgerTo(e.target.value)}
                className="h-9 px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-700 dark:text-slate-200 col-span-2 sm:col-span-1"
              />
            </div>
          </div>

          {filteredMovements.length === 0 ? (
            <div className="p-10 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center text-xs text-slate-400">
              گردشی با این فیلترها یافت نشد.
            </div>
          ) : (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="py-3 px-4 text-start font-semibold">کالا / مرجع</th>
                      <th className="py-3 px-3 text-center font-semibold">تاریخ</th>
                      <th className="py-3 px-3 text-center font-semibold">نوع گردش</th>
                      <th className="py-3 px-3 text-center font-semibold">مقدار</th>
                      <th className="py-3 px-3 text-center font-semibold">وضعیت</th>
                      <th className="py-3 px-3 text-start font-semibold">ثبت‌کننده</th>
                      <th className="py-3 px-4 text-center font-semibold">عملیات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800 tabular-nums">
                    {filteredMovements.map((m) => (
                      <tr key={m.id} className={m.status === 'reversed' ? 'bg-slate-50/70 dark:bg-slate-800/30 opacity-75' : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/40'}>
                        <td className="py-3 px-4">
                          <div className="font-semibold text-slate-900 dark:text-slate-100">{m.productName}</div>
                          <div className="text-[11px] text-slate-400">
                            #{toPersianDigits(m.id)}
                            {m.referenceCode ? ` · ${m.referenceCode}` : ''}
                            {m.notes ? ` · ${m.notes}` : ''}
                          </div>
                        </td>
                        <td className="py-3 px-3 text-center text-slate-500 dark:text-slate-400 whitespace-nowrap">
                          {formatJalaliShort(m.movementDay)}
                        </td>
                        <td className="py-3 px-3 text-center">
                          <span className={`inline-block px-2 py-0.5 rounded-lg border text-[11px] font-medium whitespace-nowrap ${INVENTORY_MOVEMENT_TYPE_STYLES[m.movementType]}`}>
                            {INVENTORY_MOVEMENT_TYPE_LABELS[m.movementType]}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-center font-bold whitespace-nowrap">
                          <span
                            dir="ltr"
                            className={`inline-block ${m.direction === 'in' ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'}`}
                          >
                            {m.direction === 'in' ? `+${formatNumber(m.quantity)}` : `−${formatNumber(m.quantity)}`}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-center whitespace-nowrap">
                          {m.status === 'reversed' ? (
                            <span className="px-2 py-0.5 rounded border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[11px]">
                              اصلاح/برگشت‌خورده
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 text-[11px]">
                              ثبت‌شده
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-3 text-slate-600 dark:text-slate-300 whitespace-nowrap">{m.createdByName}</td>
                        <td className="py-3 px-4">
                          <div className="flex items-center justify-center gap-1">
                            <button
                              type="button"
                              onClick={() => void handleOpenMovementHistory(m)}
                              title="تاریخچه"
                              className="h-8 w-8 rounded-lg flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                            >
                              <History className="h-4 w-4" />
                            </button>
                            {m.status === 'posted' && m.reversesMovementId === null && (
                              <button
                                type="button"
                                onClick={() => setReverseTarget(m)}
                                title="اصلاح / برگشت"
                                className="h-8 px-2.5 rounded-lg border border-amber-200 dark:border-amber-800 text-[11px] font-medium text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/40 flex items-center gap-1 cursor-pointer whitespace-nowrap"
                              >
                                <RotateCcw className="h-3.5 w-3.5" />
                                برگشت
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
                {filteredMovements.map((m) => (
                  <div key={m.id} className="p-4 space-y-2 text-xs tabular-nums">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-bold text-slate-900 dark:text-slate-100">{m.productName}</div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          #{toPersianDigits(m.id)} · {formatJalaliShort(m.movementDay)} · {m.referenceCode || 'دستی'}
                        </div>
                      </div>
                      <span
                        dir="ltr"
                        className={`inline-block font-bold shrink-0 text-sm ${m.direction === 'in' ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'}`}
                      >
                        {m.direction === 'in' ? `+${formatNumber(m.quantity)}` : `−${formatNumber(m.quantity)}`}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className={`px-2 py-0.5 rounded border text-[11px] ${INVENTORY_MOVEMENT_TYPE_STYLES[m.movementType]}`}>
                        {INVENTORY_MOVEMENT_TYPE_LABELS[m.movementType]}
                      </span>
                      {m.status === 'reversed' && (
                        <span className="px-2 py-0.5 rounded border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[11px]">
                          اصلاح/برگشت‌خورده
                        </span>
                      )}
                    </div>
                    {m.notes && <p className="text-[11px] text-slate-500 dark:text-slate-400">{m.notes}</p>}
                    <div className="flex items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => void handleOpenMovementHistory(m)}
                        className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer"
                      >
                        تاریخچه
                      </button>
                      {m.status === 'posted' && m.reversesMovementId === null && (
                        <button
                          type="button"
                          onClick={() => setReverseTarget(m)}
                          className="h-8 px-3 rounded-lg border border-amber-200 dark:border-amber-800 text-amber-700 dark:text-amber-300 cursor-pointer"
                        >
                          اصلاح / برگشت
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* --- SUB-TAB 3: ENTRY (MANUAL, PURCHASE RECEIPT, ORDER DISPATCH/RETURN) --- */}
      {subTab === 'entry' && (
        <div className="space-y-5">
          {/* (A) Manual Movement Entry */}
          <form
            onSubmit={(e) => void handleManualSubmit(e)}
            className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4"
          >
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <PackagePlus className="h-4 w-4 text-teal-600" />
              ثبت دستی ورود، خروج یا اصلاح موجودی داخلی
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
              <div>
                <label htmlFor="manual-inv-prod" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  محصول
                </label>
                <select
                  id="manual-inv-prod"
                  value={manualProductId}
                  onChange={(e) => setManualProductId(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100"
                >
                  {products.map((p) => (
                    <option key={p.id} value={String(p.id)}>
                      {p.name}
                    </option>
                  ))}
                  <option value="">کالای آزاد (خارج از لیست)</option>
                </select>
              </div>
              {!manualProductId && (
                <div>
                  <label htmlFor="manual-inv-custom" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    نام کالا *
                  </label>
                  <input
                    id="manual-inv-custom"
                    type="text"
                    value={manualCustomName}
                    onChange={(e) => setManualCustomName(e.target.value)}
                    placeholder="نام کالا..."
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
              )}
              <div>
                <label htmlFor="manual-inv-type" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  نوع گردش
                </label>
                <select
                  id="manual-inv-type"
                  value={manualType}
                  onChange={(e) => setManualType(e.target.value as Exclude<InventoryMovementType, 'purchase_reversal'>)}
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100"
                >
                  {MANUAL_MOVEMENT_TYPES.map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="manual-inv-qty" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  تعداد *
                </label>
                <input
                  id="manual-inv-qty"
                  type="number"
                  dir="ltr"
                  min="0.001"
                  step="any"
                  required
                  value={manualQty}
                  onChange={(e) => setManualQty(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-slate-100 tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="manual-inv-date" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  تاریخ
                </label>
                <input
                  id="manual-inv-date"
                  type="date"
                  dir="ltr"
                  value={manualDate}
                  onChange={(e) => setManualDate(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label htmlFor="manual-inv-ref" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  کد مرجع (اختیاری)
                </label>
                <input
                  id="manual-inv-ref"
                  type="text"
                  value={manualRefCode}
                  onChange={(e) => setManualRefCode(e.target.value)}
                  placeholder="مثال: COUNT-1405-02"
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="sm:col-span-2 lg:col-span-3">
                <label htmlFor="manual-inv-notes" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  توضیحات
                </label>
                <input
                  id="manual-inv-notes"
                  type="text"
                  value={manualNotes}
                  onChange={(e) => setManualNotes(e.target.value)}
                  placeholder="علت یا توضیح کوتاه برای این گردش داخلی..."
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={saving}
                className="h-10 px-5 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 text-white text-xs font-semibold disabled:opacity-60 cursor-pointer"
              >
                {saving ? 'در حال ثبت...' : 'ثبت گردش در دفتر داخلی'}
              </button>
            </div>
          </form>

          {/* (B) Purchase Receipt Bridge */}
          <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <PackageCheck className="h-4 w-4 text-emerald-600" />
                ایجاد رسید ورود داخلی از فاکتورهای خرید
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                تنها فاکتورهای تأییدشده یا تسویه‌شده قابل رسید هستند؛ ثبت رسید تکراری به‌صورت خودکار مسدود می‌شود.
              </p>
            </div>
            {eligiblePurchases.length === 0 ? (
              <p className="text-xs text-slate-400 py-4 text-center">فاکتور خرید تأییدشده‌ای یافت نشد.</p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {eligiblePurchases.map((inv) => {
                  const received = isPurchaseReceived(inv.id, movements);
                  return (
                    <div key={inv.id} className="py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 text-xs">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-slate-900 dark:text-slate-100">{inv.invoiceNumber || `#${inv.id}`}</span>
                          <span className="text-slate-500 dark:text-slate-400">{inv.supplierName}</span>
                          {received && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 text-[10px] font-medium">
                              <CheckCircle2 className="h-3 w-3" />
                              رسید ثبت شده
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                          {formatJalaliShort(inv.purchaseDate)} · {formatNumber(inv.items.length)} قلم کالا
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={saving || received}
                          onClick={() => void onReceivePurchase(inv)}
                          className="h-9 px-3 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
                        >
                          {received ? 'قبلاً رسید شده' : 'ایجاد رسید ورود انبار'}
                        </button>
                        {received && isOwner && (
                          <button
                            type="button"
                            onClick={() => {
                              setReversingPurchaseId(reversingPurchaseId === inv.id ? null : inv.id);
                              setPurchaseRevReason('');
                            }}
                            className="h-9 px-3 rounded-xl border border-amber-200 dark:border-amber-800 text-amber-700 dark:text-amber-300 text-xs font-medium hover:bg-amber-50 dark:hover:bg-amber-950/40 cursor-pointer"
                          >
                            برگشت رسید
                          </button>
                        )}
                      </div>
                      {reversingPurchaseId === inv.id && (
                        <div className="w-full sm:mt-2 p-3 rounded-xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 flex flex-col sm:flex-row gap-2">
                          <input
                            type="text"
                            value={purchaseRevReason}
                            onChange={(e) => setPurchaseRevReason(e.target.value)}
                            placeholder="دلیل برگشت رسید خرید..."
                            className="flex-1 h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                          />
                          <button
                            type="button"
                            disabled={saving || purchaseRevReason.trim().length < 3}
                            onClick={async () => {
                              await onReversePurchaseReceipt(inv, purchaseRevReason.trim());
                              setReversingPurchaseId(null);
                              setPurchaseRevReason('');
                            }}
                            className="h-9 px-3 rounded-lg bg-amber-600 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
                          >
                            تأیید برگشت
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* (C) Order Dispatch & Return */}
          <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <Truck className="h-4 w-4 text-indigo-600" />
                خروج کالا و برگشت برای سفارش‌ها (داخلی)
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                تغییر مرحله سفارش به‌تنهایی کسر موجودی انجام نمی‌دهد؛ خروج کالا فقط از این بخش یا صفحه جزئیات سفارش ثبت می‌شود و روی سفارش‌های «جدید» یا «لغوشده» مسدود است.
              </p>
            </div>
            {recentOrders.length === 0 ? (
              <p className="text-xs text-slate-400 py-4 text-center">سفارشی یافت نشد.</p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {recentOrders.map((ord) => {
                  const opStatus = orderOpsById[ord.id]?.opStatus ?? 'new';
                  const allowed = canDispatchOrderStatus(opStatus);
                  const dispatchedIds = getOrderDispatchedProductIds(ord.id, movements);
                  const allDispatched =
                    ord.items.length > 0 && ord.items.every((it) => dispatchedIds.has(it.productId));
                  return (
                    <div key={ord.id} className="py-3 space-y-2 text-xs">
                      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                              سفارش #{toPersianDigits(ord.number)}
                            </span>
                            <span className="text-slate-500 dark:text-slate-400">{ord.customerName}</span>
                            <span className="px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-[10px]">
                              {ORDER_OP_STATUS_LABELS[opStatus] || opStatus}
                            </span>
                            {allDispatched && (
                              <span className="px-2 py-0.5 rounded border border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 text-[10px]">
                                خروج ثبت شده
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                            {formatNumber(ord.items.length)} قلم · {ord.items.map((it) => `${it.name} (${formatNumber(it.quantity)})`).join('، ')}
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={saving || !allowed || allDispatched}
                            onClick={() => void onDispatchOrder(ord)}
                            title={!allowed ? 'در مرحله جدید یا لغوشده مجاز نیست' : undefined}
                            className="h-8 px-3 rounded-lg bg-indigo-700 hover:bg-indigo-800 text-white text-[11px] font-semibold disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
                          >
                            {allDispatched ? 'خارج‌شده' : !allowed ? 'مسدود در این مرحله' : 'ثبت خروج انبار'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (returnOrderId === ord.id) {
                                setReturnOrderId(null);
                              } else {
                                setReturnOrderId(ord.id);
                                setReturnProductId(ord.items[0] ? String(ord.items[0].productId) : '');
                                setReturnQty('1');
                                setReturnNote('');
                              }
                            }}
                            className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-[11px] font-medium hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            برگشت کالا
                          </button>
                        </div>
                      </div>

                      {returnOrderId === ord.id && (
                        <div className="p-3 rounded-xl bg-teal-50/60 dark:bg-teal-950/30 border border-teal-200 dark:border-teal-800 grid grid-cols-1 sm:grid-cols-4 gap-2">
                          <select
                            aria-label="انتخاب کالا برای برگشت"
                            value={returnProductId}
                            onChange={(e) => setReturnProductId(e.target.value)}
                            className="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs sm:col-span-2"
                          >
                            {ord.items.map((it) => (
                              <option key={it.productId} value={String(it.productId)}>
                                {it.name}
                              </option>
                            ))}
                          </select>
                          <input
                            type="number"
                            dir="ltr"
                            min="1"
                            step="any"
                            value={returnQty}
                            onChange={(e) => setReturnQty(e.target.value)}
                            placeholder="تعداد"
                            className="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs tabular-nums"
                          />
                          <button
                            type="button"
                            disabled={saving}
                            onClick={async () => {
                              const item = ord.items.find((it) => String(it.productId) === returnProductId);
                              const qtyNum = Number(returnQty);
                              if (!item || !Number.isFinite(qtyNum) || qtyNum <= 0) {
                                onNotify('کالا یا تعداد برگشتی معتبر نیست.', 'error');
                                return;
                              }
                              const prod = products.find((p) => p.id === item.productId);
                              const ok = await onReturnOrderItem({
                                order: ord,
                                wcProductId: item.productId,
                                productName: item.name,
                                sku: prod?.sku ?? '',
                                quantity: qtyNum,
                                notes: returnNote.trim() || `برگشت کالا از سفارش #${ord.number}`,
                              });
                              if (ok) setReturnOrderId(null);
                            }}
                            className="h-9 px-3 rounded-lg bg-teal-700 text-white text-xs font-semibold cursor-pointer"
                          >
                            ثبت برگشت
                          </button>
                          <input
                            type="text"
                            value={returnNote}
                            onChange={(e) => setReturnNote(e.target.value)}
                            placeholder="علت برگشت (اختیاری)..."
                            className="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs sm:col-span-4"
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* --- SUB-TAB 4: WASTE & DISCREPANCIES --- */}
      {subTab === 'issues' && (
        <div className="space-y-4">
          <div className="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap gap-2">
              <select
                aria-label="فیلتر وضعیت گزارش"
                value={issueStatusFilter}
                onChange={(e) => setIssueStatusFilter(e.target.value as InventoryIssueStatus | 'all')}
                className="h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
              >
                <option value="all">همه وضعیت‌ها</option>
                {INVENTORY_ISSUE_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {INVENTORY_ISSUE_STATUS_LABELS[st]}
                  </option>
                ))}
              </select>
              <select
                aria-label="فیلتر نوع گزارش"
                value={issueTypeFilter}
                onChange={(e) => setIssueTypeFilter(e.target.value as InventoryIssueType | 'all')}
                className="h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
              >
                <option value="all">همه انواع</option>
                {INVENTORY_ISSUE_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {INVENTORY_ISSUE_TYPE_LABELS[t]}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  downloadCsvFile(`taraz-inventory-issues-${todayKey}.csv`, generateInventoryIssuesCsv(filteredIssues));
                  onNotify('خروجی CSV گزارش ضایعات و مغایرت‌ها دریافت شد.', 'success');
                }}
                className="h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                خروجی CSV
              </button>
              <button
                type="button"
                onClick={() => setIssueModalOpen(true)}
                className="h-9 px-3.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                ثبت مورد جدید
              </button>
            </div>
          </div>

          {filteredIssues.length === 0 ? (
            <div className="p-10 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center text-xs text-slate-400">
              مورد ضایعات یا مغایرتی با این فیلترها ثبت نشده است.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {filteredIssues.map((iss) => (
                <div
                  key={iss.id}
                  className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col gap-3 text-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900 dark:text-slate-100 truncate">
                        {iss.productName}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                        #{toPersianDigits(iss.id)} · {INVENTORY_ISSUE_TYPE_LABELS[iss.issueType]} · تعداد: {formatNumber(iss.quantity)}
                      </div>
                    </div>
                    <span className={`px-2 py-0.5 rounded border text-[11px] font-medium shrink-0 ${INVENTORY_ISSUE_STATUS_STYLES[iss.status]}`}>
                      {INVENTORY_ISSUE_STATUS_LABELS[iss.status]}
                    </span>
                  </div>
                  <p className="text-slate-600 dark:text-slate-300 leading-5 line-clamp-2">{iss.description}</p>
                  {iss.attachmentUrl && (
                    <img
                      src={iss.attachmentUrl}
                      alt="پیوست گزارش"
                      className="h-24 w-32 object-cover rounded-lg border border-slate-200 dark:border-slate-700"
                    />
                  )}
                  <div className="mt-auto pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                    <span className="text-[11px] text-slate-400 tabular-nums">
                      {iss.createdByName} · {formatJalaliShort(iss.reportedAt)}
                    </span>
                    <button
                      type="button"
                      onClick={() => setDetailIssueId(iss.id)}
                      className="h-8 px-3 rounded-lg bg-slate-900 dark:bg-teal-600 text-white text-[11px] font-semibold cursor-pointer"
                    >
                      رسیدگی و تغییر وضعیت
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* --- SUB-TAB 5: REPORTS & RECONCILIATION --- */}
      {subTab === 'reports' && (
        <div className="space-y-4">
          <div className="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
              {(
                [
                  { id: 'reconciliation', label: 'تطبیق موجودی داخلی و ووکامرس' },
                  { id: 'daily', label: 'گردش روزانه' },
                  { id: 'waste', label: 'گزارش ضایعات' },
                  { id: 'zero_movement', label: 'کالاهای بدون گردش' },
                  { id: 'slow_moving', label: 'کالاهای کم‌گردش' },
                  { id: 'product', label: 'گردش هر محصول' },
                ] as Array<{ id: ReportMode; label: string }>
              ).map((rm) => (
                <button
                  key={rm.id}
                  type="button"
                  onClick={() => setReportMode(rm.id)}
                  className={`h-8 px-3 rounded-lg text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    reportMode === rm.id
                      ? 'bg-teal-700 text-white dark:bg-teal-600'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  {rm.label}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="date"
                  dir="ltr"
                  aria-label="از تاریخ گزارش"
                  value={reportFrom}
                  onChange={(e) => setReportFrom(e.target.value)}
                  className="h-9 px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                />
                <input
                  type="date"
                  dir="ltr"
                  aria-label="تا تاریخ گزارش"
                  value={reportTo}
                  onChange={(e) => setReportTo(e.target.value)}
                  className="h-9 px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                />
                {reportMode === 'reconciliation' && (
                  <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={reportOnlyVariance}
                      onChange={(e) => setReportOnlyVariance(e.target.checked)}
                    />
                    فقط کالاهای دارای اختلاف
                  </label>
                )}
                {reportMode === 'product' && (
                  <select
                    aria-label="انتخاب محصول برای گزارش"
                    value={reportProductId}
                    onChange={(e) => setReportProductId(e.target.value)}
                    className="h-9 px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                  >
                    {products.map((p) => (
                      <option key={p.id} value={String(p.id)}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  const rows =
                    reportMode === 'zero_movement'
                      ? reconRows.filter((r) => !r.hasMovement)
                      : reportMode === 'slow_moving'
                        ? reconRows.filter((r) => r.salesUnitsInWindow > 0 && r.salesUnitsInWindow <= 3)
                        : reportOnlyVariance
                          ? discrepancyRows
                          : reconRows;
                  downloadCsvFile(`taraz-inventory-reconciliation-${todayKey}.csv`, generateReconciliationCsv(rows));
                  onNotify('خروجی CSV گزارش تطبیق موجودی دریافت شد.', 'success');
                }}
                className="h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                خروجی CSV تطبیق
              </button>
            </div>
          </div>

          {/* Reconciliation / Zero-movement / Slow-moving table */}
          {(reportMode === 'reconciliation' || reportMode === 'zero_movement' || reportMode === 'slow_moving') && (() => {
            const rows =
              reportMode === 'zero_movement'
                ? reconRows.filter((r) => !r.hasMovement)
                : reportMode === 'slow_moving'
                  ? reconRows.filter((r) => r.salesUnitsInWindow > 0 && r.salesUnitsInWindow <= 3)
                  : reportOnlyVariance
                    ? discrepancyRows
                    : reconRows;
            return (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-800">
                      <tr>
                        <th className="py-3 px-4 text-start font-semibold">محصول</th>
                        <th className="py-3 px-2.5 text-center font-semibold">موجودی داخلی</th>
                        <th className="py-3 px-2.5 text-center font-semibold">موجودی ووکامرس</th>
                        <th className="py-3 px-2.5 text-center font-semibold">اختلاف</th>
                        <th className="py-3 px-2.5 text-center font-semibold">ورود / خروج</th>
                        <th className="py-3 px-2.5 text-center font-semibold">ضایعات</th>
                        <th className="py-3 px-2.5 text-center font-semibold">فروش دوره</th>
                        <th className="py-3 px-4 text-center font-semibold">آخرین گردش</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800 tabular-nums">
                      {rows.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="py-8 text-center text-slate-400">
                            موردی برای نمایش در این گزارش یافت نشد.
                          </td>
                        </tr>
                      ) : (
                        rows.map((r) => (
                          <tr key={r.wcProductId} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40">
                            <td className="py-2.5 px-4">
                              <div className="font-semibold text-slate-900 dark:text-slate-100">{r.productName}</div>
                              <div className="text-[11px] text-slate-400">{r.sku || `#${r.wcProductId}`} · {r.category}</div>
                            </td>
                            <td className="py-2.5 px-2.5 text-center font-bold text-slate-900 dark:text-slate-100">
                              {formatNumber(r.internalStock)}
                            </td>
                            <td className="py-2.5 px-2.5 text-center text-slate-600 dark:text-slate-300">
                              {r.wcStock === null ? 'نامشخص' : formatNumber(r.wcStock)}
                            </td>
                            <td className="py-2.5 px-2.5 text-center">
                              {r.variance === null ? (
                                <span className="text-slate-400">نامشخص</span>
                              ) : r.variance === 0 ? (
                                <span className="text-emerald-600 dark:text-emerald-400 font-semibold">۰</span>
                              ) : (
                                <span
                                  dir="ltr"
                                  className={`inline-block ${r.variance < 0 ? 'text-rose-600 dark:text-rose-400 font-bold' : 'text-amber-600 dark:text-amber-400 font-bold'}`}
                                >
                                  {r.variance > 0 ? `+${formatNumber(r.variance)}` : formatNumber(r.variance)}
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 px-2.5 text-center text-slate-600 dark:text-slate-300">
                              <span dir="ltr" className="inline-block">
                                +{formatNumber(r.totalIn)} / −{formatNumber(r.totalOut)}
                              </span>
                            </td>
                            <td className="py-2.5 px-2.5 text-center text-rose-600 dark:text-rose-400">
                              {formatNumber(r.wasteQty)}
                            </td>
                            <td className="py-2.5 px-2.5 text-center text-slate-700 dark:text-slate-300">
                              {formatNumber(r.salesUnitsInWindow)}
                            </td>
                            <td className="py-2.5 px-4 text-center text-slate-500 dark:text-slate-400 whitespace-nowrap">
                              {r.lastMovementAt ? formatJalaliShort(r.lastMovementAt) : 'بدون گردش'}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>

                <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
                  {rows.length === 0 ? (
                    <p className="p-6 text-center text-xs text-slate-400">موردی یافت نشد.</p>
                  ) : (
                    rows.map((r) => (
                      <div key={r.wcProductId} className="p-4 space-y-2 text-xs tabular-nums">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-bold text-slate-900 dark:text-slate-100">{r.productName}</div>
                            <div className="text-[11px] text-slate-400">{r.sku || `#${r.wcProductId}`}</div>
                          </div>
                          {r.variance !== null && r.variance !== 0 && (
                            <span className={`px-2 py-0.5 rounded border text-[11px] font-bold shrink-0 ${r.variance < 0 ? 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800' : 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800'}`}>
                              اختلاف:{' '}
                              <span dir="ltr" className="inline-block">
                                {r.variance > 0 ? `+${formatNumber(r.variance)}` : formatNumber(r.variance)}
                              </span>
                            </span>
                          )}
                        </div>
                        <div className="grid grid-cols-3 gap-2 pt-1 text-[11px]">
                          <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-800/60">
                            <span className="text-slate-400 block">داخلی</span>
                            <strong className="text-slate-900 dark:text-slate-100">{formatNumber(r.internalStock)}</strong>
                          </div>
                          <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-800/60">
                            <span className="text-slate-400 block">ووکامرس</span>
                            <strong className="text-slate-900 dark:text-slate-100">{r.wcStock === null ? 'نامشخص' : formatNumber(r.wcStock)}</strong>
                          </div>
                          <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-800/60">
                            <span className="text-slate-400 block">فروش دوره</span>
                            <strong className="text-slate-900 dark:text-slate-100">{formatNumber(r.salesUnitsInWindow)}</strong>
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            );
          })()}

          {/* Daily movement summary */}
          {reportMode === 'daily' && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="py-3 px-4 text-start font-semibold">تاریخ</th>
                      <th className="py-3 px-3 text-center font-semibold">تعداد ثبت</th>
                      <th className="py-3 px-3 text-center font-semibold">جمع ورود</th>
                      <th className="py-3 px-3 text-center font-semibold">جمع خروج</th>
                      <th className="py-3 px-3 text-center font-semibold">ضایعات</th>
                      <th className="py-3 px-4 text-center font-semibold">خالص</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800 tabular-nums">
                    {dailySeries.length === 0 ? (
                      <tr><td colSpan={6} className="py-8 text-center text-slate-400">گردشی در این بازه یافت نشد.</td></tr>
                    ) : (
                      dailySeries.map((pt) => (
                        <tr key={pt.dateKey}>
                          <td className="py-2.5 px-4 font-semibold text-slate-900 dark:text-slate-100">{pt.label}</td>
                          <td className="py-2.5 px-3 text-center">{formatNumber(pt.movementCount)}</td>
                          <td className="py-2.5 px-3 text-center text-emerald-700 dark:text-emerald-400 font-semibold">
                            <span dir="ltr" className="inline-block">+{formatNumber(pt.inQty)}</span>
                          </td>
                          <td className="py-2.5 px-3 text-center text-rose-700 dark:text-rose-400 font-semibold">
                            <span dir="ltr" className="inline-block">−{formatNumber(pt.outQty)}</span>
                          </td>
                          <td className="py-2.5 px-3 text-center text-amber-700 dark:text-amber-400">{formatNumber(pt.wasteQty)}</td>
                          <td className="py-2.5 px-4 text-center font-bold">
                            <span dir="ltr" className="inline-block">
                              {pt.netQty > 0 ? `+${formatNumber(pt.netQty)}` : formatNumber(pt.netQty)}
                            </span>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Waste Report */}
          {reportMode === 'waste' && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden divide-y divide-slate-100 dark:divide-slate-800 text-xs tabular-nums">
              {wasteMovements.length === 0 ? (
                <p className="p-8 text-center text-slate-400">ضایعاتی در این بازه ثبت نشده است.</p>
              ) : (
                wasteMovements.map((m) => (
                  <div key={m.id} className="p-4 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900 dark:text-slate-100">{m.productName}</div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">{formatJalaliShort(m.movementDay)} · {m.notes}</div>
                    </div>
                    <span dir="ltr" className="inline-block font-bold text-rose-700 dark:text-rose-400 shrink-0">
                      −{formatNumber(m.quantity)}
                    </span>
                  </div>
                ))
              )}
            </div>
          )}

          {/* Single Product Ledger */}
          {reportMode === 'product' && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden divide-y divide-slate-100 dark:divide-slate-800 text-xs tabular-nums">
              {productLedgerRows.length === 0 ? (
                <p className="p-8 text-center text-slate-400">گردشی برای این محصول ثبت نشده است.</p>
              ) : (
                productLedgerRows.map((m) => (
                  <div key={m.id} className="p-4 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className={`px-2 py-0.5 rounded border text-[10px] font-medium ${INVENTORY_MOVEMENT_TYPE_STYLES[m.movementType]}`}>
                          {INVENTORY_MOVEMENT_TYPE_LABELS[m.movementType]}
                        </span>
                        <span className="text-slate-500 dark:text-slate-400">{formatJalaliShort(m.movementDay)}</span>
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">{m.notes || m.referenceCode}</div>
                    </div>
                    <span
                      dir="ltr"
                      className={`inline-block font-bold shrink-0 ${m.direction === 'in' ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'}`}
                    >
                      {m.direction === 'in' ? `+${formatNumber(m.quantity)}` : `−${formatNumber(m.quantity)}`}
                    </span>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      )}

      {/* Modals */}
      <InventoryIssueModal
        open={issueModalOpen}
        products={products}
        isLiveMode={isLiveMode}
        saving={saving}
        onClose={() => setIssueModalOpen(false)}
        onUploadImage={onUploadIssueImage}
        onSubmit={onCreateIssue}
      />
      <InventoryIssueDetailModal
        open={detailIssue !== null}
        issue={detailIssue}
        saving={saving}
        onClose={() => setDetailIssueId(null)}
        onUpdate={onUpdateIssue}
        onViewHistory={(iss) => void handleOpenIssueHistory(iss)}
      />
      <InventoryReverseModal
        open={reverseTarget !== null}
        movement={reverseTarget}
        saving={saving}
        onClose={() => setReverseTarget(null)}
        onConfirm={onReverseMovement}
      />
      <InventoryHistoryModal
        open={historyModal.open}
        title={historyModal.title}
        loading={historyModal.loading}
        entries={historyModal.entries}
        onClose={() => setHistoryModal((prev) => ({ ...prev, open: false }))}
      />
    </div>
  );
}
