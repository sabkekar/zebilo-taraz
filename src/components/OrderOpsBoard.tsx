import { useMemo, useState, type DragEvent } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  CheckSquare,
  Clock,
  Filter,
  Info,
  RefreshCw,
  RotateCcw,
  Search,
  Truck,
  User,
  X,
} from 'lucide-react';
import type {
  CurrencyUnit,
  Order,
  OrderFulfillmentType,
  OrderIssueType,
  OrderOpStatus,
  OrderOps,
  OrderOpsBoardItem,
  OrderStatus,
  StoreCurrencyCode,
  TaskStaffMember,
} from '../types';
import {
  STATUS_LABELS,
  formatCurrency,
  formatNumber,
  toPersianDigits,
} from '../utils/analytics';
import {
  ORDER_FULFILLMENT_LABELS,
  ORDER_ISSUE_TYPE_LABELS,
  ORDER_ISSUE_TYPES,
  ORDER_OPS_WINDOW_OPTIONS,
  ORDER_OP_STAGES,
  ORDER_OP_STATUS_LABELS,
  ORDER_SLA_LABELS,
  TERMINAL_ORDER_OP_STATUSES,
  countItemsByOpStage,
  filterOrderOpsBoardItems,
  formatRelativeOrderTime,
  isSensitiveOrderOpTransition,
  requiresTransitionReason,
  validateOrderOpTransition,
} from '../utils/orderOps';
import { StatusText } from './StatusText';

export interface OrderOpsConflictBanner {
  orderId: number;
  message: string;
  currentOps: OrderOps;
}

export interface OrderOpsBoardFilters {
  search: string;
  assigneeId: string;
  hasOpenIssue: boolean;
  issueType: OrderIssueType | 'all';
  wcStatus: OrderStatus | 'all';
  fulfillmentType: OrderFulfillmentType | 'all';
  mobileStage: OrderOpStatus;
}

export const DEFAULT_ORDER_OPS_BOARD_FILTERS: OrderOpsBoardFilters = {
  search: '',
  assigneeId: 'all',
  hasOpenIssue: false,
  issueType: 'all',
  wcStatus: 'all',
  fulfillmentType: 'all',
  mobileStage: 'new',
};

interface OrderOpsBoardProps {
  items: OrderOpsBoardItem[];
  openIssueTypesByOrder: Record<number, OrderIssueType[]>;
  staff: TaskStaffMember[];
  currency: CurrencyUnit;
  baseCurrency?: StoreCurrencyCode;
  isLiveBackend: boolean;
  loading: boolean;
  error: string | null;
  windowDays: number;
  filters: OrderOpsBoardFilters;
  busyOrderIds: ReadonlySet<number>;
  conflictBanner: OrderOpsConflictBanner | null;
  onFiltersChange: (next: OrderOpsBoardFilters) => void;
  onWindowDaysChange: (days: number) => void;
  onRetry: () => void;
  onSelectOrder: (order: Order, initialTab?: 'summary' | 'ops' | 'issues' | 'history') => void;
  onTransitionOrder: (
    orderId: number,
    nextStatus: OrderOpStatus,
    options?: { reason?: string; cancelReason?: string },
  ) => Promise<boolean>;
  onApplyConflictOps: (orderId: number, ops: OrderOps) => void;
  onDismissConflict: () => void;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

const WC_STATUS_OPTIONS: OrderStatus[] = [
  'pending',
  'processing',
  'on-hold',
  'completed',
  'cancelled',
  'refunded',
  'failed',
];

const STAGE_ACCENT_STYLES: Record<
  OrderOpStatus,
  { dot: string; headerBorder: string; dropActive: string }
> = {
  new: {
    dot: 'bg-sky-500',
    headerBorder: 'border-t-sky-500',
    dropActive: 'ring-2 ring-sky-500/50 bg-sky-50/60 dark:bg-sky-950/30',
  },
  reviewing: {
    dot: 'bg-indigo-500',
    headerBorder: 'border-t-indigo-500',
    dropActive: 'ring-2 ring-indigo-500/50 bg-indigo-50/60 dark:bg-indigo-950/30',
  },
  preparing: {
    dot: 'bg-amber-500',
    headerBorder: 'border-t-amber-500',
    dropActive: 'ring-2 ring-amber-500/50 bg-amber-50/60 dark:bg-amber-950/30',
  },
  ready: {
    dot: 'bg-teal-600',
    headerBorder: 'border-t-teal-600',
    dropActive: 'ring-2 ring-teal-500/50 bg-teal-50/60 dark:bg-teal-950/30',
  },
  out_for_delivery: {
    dot: 'bg-cyan-600',
    headerBorder: 'border-t-cyan-600',
    dropActive: 'ring-2 ring-cyan-500/50 bg-cyan-50/60 dark:bg-cyan-950/30',
  },
  delivered: {
    dot: 'bg-emerald-600',
    headerBorder: 'border-t-emerald-600',
    dropActive: 'ring-2 ring-emerald-500/50 bg-emerald-50/60 dark:bg-emerald-950/30',
  },
  cancelled: {
    dot: 'bg-rose-500',
    headerBorder: 'border-t-rose-500',
    dropActive: 'ring-2 ring-rose-500/50 bg-rose-50/60 dark:bg-rose-950/30',
  },
};

export function OrderOpsBoard({
  items,
  openIssueTypesByOrder,
  staff,
  currency,
  baseCurrency = 'IRT',
  isLiveBackend,
  loading,
  error,
  windowDays,
  filters,
  busyOrderIds,
  conflictBanner,
  onFiltersChange,
  onWindowDaysChange,
  onRetry,
  onSelectOrder,
  onTransitionOrder,
  onApplyConflictOps,
  onDismissConflict,
  onNotify,
}: OrderOpsBoardProps) {
  const {
    search,
    assigneeId,
    hasOpenIssue,
    issueType,
    wcStatus,
    fulfillmentType: fulfillmentFilter,
    mobileStage,
  } = filters;
  const updateFilter = <K extends keyof OrderOpsBoardFilters>(
    key: K,
    value: OrderOpsBoardFilters[K],
  ) => {
    onFiltersChange({ ...filters, [key]: value });
  };

  const [filtersExpanded, setFiltersExpanded] = useState(false);
  const [draggedOrderId, setDraggedOrderId] = useState<number | null>(null);
  const [dragOverStage, setDragOverStage] = useState<OrderOpStatus | null>(null);

  // Quick-move & confirmation modal state
  const [moveDialog, setMoveDialog] = useState<{
    order: Order;
    ops: OrderOps;
    pendingTarget: OrderOpStatus | null;
    reason: string;
    error: string;
  } | null>(null);

  const filteredItems = useMemo(
    () =>
      filterOrderOpsBoardItems(
        items,
        {
          search,
          assigneeId,
          hasOpenIssue,
          // In live mode, `issueType` is filtered server-side by `/order-ops/board?issue_type=...`
          // because individual order issues are loaded on demand.
          issueType: isLiveBackend ? 'all' : issueType,
          wcStatus,
          fulfillmentType: fulfillmentFilter,
          days: windowDays,
        },
        openIssueTypesByOrder,
      ),
    [
      items,
      isLiveBackend,
      search,
      assigneeId,
      hasOpenIssue,
      issueType,
      wcStatus,
      fulfillmentFilter,
      windowDays,
      openIssueTypesByOrder,
    ],
  );

  const counts = useMemo(() => countItemsByOpStage(filteredItems), [filteredItems]);

  const itemsByStage = useMemo(() => {
    const grouped: Record<OrderOpStatus, OrderOpsBoardItem[]> = {
      new: [],
      reviewing: [],
      preparing: [],
      ready: [],
      out_for_delivery: [],
      delivered: [],
      cancelled: [],
    };
    for (const item of filteredItems) {
      grouped[item.ops.opStatus].push(item);
    }
    return grouped;
  }, [filteredItems]);

  const hasActiveFilters =
    Boolean(search.trim()) ||
    assigneeId !== 'all' ||
    hasOpenIssue ||
    issueType !== 'all' ||
    wcStatus !== 'all' ||
    fulfillmentFilter !== 'all';

  const resetFilters = () => {
    onFiltersChange({
      ...DEFAULT_ORDER_OPS_BOARD_FILTERS,
      mobileStage: filters.mobileStage,
    });
  };

  const openQuickMove = (item: OrderOpsBoardItem, preselectTarget: OrderOpStatus | null = null) => {
    setMoveDialog({
      order: item.order,
      ops: item.ops,
      pendingTarget: preselectTarget,
      reason: '',
      error: '',
    });
  };

  const handleConfirmMove = async () => {
    if (!moveDialog || !moveDialog.pendingTarget) return;
    const { order, ops, pendingTarget, reason } = moveDialog;
    const check = validateOrderOpTransition(
      ops.opStatus,
      pendingTarget,
      ops.fulfillmentType,
      reason,
    );
    if (!check.ok) {
      setMoveDialog((prev) => (prev ? { ...prev, error: check.error } : null));
      return;
    }

    const ok = await onTransitionOrder(order.id, pendingTarget, {
      reason: reason.trim() || undefined,
      cancelReason: pendingTarget === 'cancelled' ? reason.trim() || undefined : undefined,
    });
    if (ok) {
      setMoveDialog(null);
    }
  };

  const handleSelectMoveTarget = async (target: OrderOpStatus) => {
    if (!moveDialog) return;
    const { order, ops } = moveDialog;
    const check = validateOrderOpTransition(ops.opStatus, target, ops.fulfillmentType, '___');
    if (!check.ok && !check.requiresReason) {
      setMoveDialog((prev) => (prev ? { ...prev, error: check.error } : null));
      return;
    }
    if (isSensitiveOrderOpTransition(ops.opStatus, target)) {
      setMoveDialog((prev) => (prev ? { ...prev, pendingTarget: target, error: '', reason: '' } : null));
      return;
    }
    const ok = await onTransitionOrder(order.id, target);
    if (ok) {
      setMoveDialog(null);
    }
  };

  const handleDragStart = (e: DragEvent<HTMLDivElement>, item: OrderOpsBoardItem) => {
    if (busyOrderIds.has(item.order.id)) {
      e.preventDefault();
      return;
    }
    setDraggedOrderId(item.order.id);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', String(item.order.id));
  };

  const handleDragEnd = () => {
    setDraggedOrderId(null);
    setDragOverStage(null);
  };

  const handleDragOverColumn = (e: DragEvent<HTMLElement>, stage: OrderOpStatus) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (dragOverStage !== stage) {
      setDragOverStage(stage);
    }
  };

  const handleDropOnColumn = async (e: DragEvent<HTMLElement>, targetStage: OrderOpStatus) => {
    e.preventDefault();
    const rawId = Number(e.dataTransfer.getData('text/plain')) || draggedOrderId;
    setDraggedOrderId(null);
    setDragOverStage(null);
    if (!rawId) return;

    const item = items.find((entry) => entry.order.id === rawId);
    if (!item || item.ops.opStatus === targetStage) return;

    const check = validateOrderOpTransition(
      item.ops.opStatus,
      targetStage,
      item.ops.fulfillmentType,
      '___',
    );
    if (!check.ok && !check.requiresReason) {
      onNotify(check.error, 'error');
      return;
    }

    if (isSensitiveOrderOpTransition(item.ops.opStatus, targetStage)) {
      openQuickMove(item, targetStage);
      return;
    }

    await onTransitionOrder(item.order.id, targetStage);
  };

  const renderCard = (item: OrderOpsBoardItem, enableDrag: boolean) => {
    const { order, ops } = item;
    const isBusy = busyOrderIds.has(order.id);
    const isOverdue = ops.alertLevel === 'overdue';
    const isWarning = ops.alertLevel === 'warning';

    return (
      <div
        key={order.id}
        data-order-card={order.id}
        draggable={enableDrag && !isBusy}
        onDragStart={enableDrag ? (e) => handleDragStart(e, item) : undefined}
        onDragEnd={enableDrag ? handleDragEnd : undefined}
        onClick={() => onSelectOrder(order, 'ops')}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSelectOrder(order, 'ops');
          }
        }}
        className={`group rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3.5 space-y-2.5 text-right transition-all cursor-pointer hover:border-teal-600/50 dark:hover:border-teal-500/50 focus:outline-none focus:ring-2 focus:ring-teal-600/40 ${
          isBusy ? 'opacity-60 pointer-events-none' : ''
        } ${enableDrag ? 'md:cursor-grab md:active:cursor-grabbing' : ''} ${
          draggedOrderId === order.id ? 'opacity-40 scale-[0.98]' : ''
        }`}
      >
        {/* Row 1: Order # + SLA warning + Quick Move button */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="font-mono-code text-xs font-bold text-slate-700 dark:text-slate-200 tabular-nums">
              #{toPersianDigits(order.number)}
            </span>
            {(isOverdue || isWarning) && !TERMINAL_ORDER_OP_STATUSES.has(ops.opStatus) && (
              <span
                className={`inline-flex items-center gap-1 text-[11px] font-semibold whitespace-nowrap ${
                  isOverdue
                    ? 'text-rose-700 dark:text-rose-400'
                    : 'text-amber-700 dark:text-amber-400'
                }`}
                title={`مدت توقف در این مرحله: ${toPersianDigits(ops.stageElapsedMinutes)} دقیقه`}
              >
                <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span>{ORDER_SLA_LABELS[ops.alertLevel]}</span>
              </span>
            )}
          </div>

          <button
            type="button"
            disabled={isBusy}
            onClick={(e) => {
              e.stopPropagation();
              openQuickMove(item);
            }}
            aria-label={`انتقال سریع سفارش #${order.number}`}
            title="انتقال سریع وضعیت"
            className="min-h-[34px] min-w-[34px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 hover:bg-teal-50 hover:border-teal-300 dark:hover:bg-teal-950/50 dark:hover:border-teal-700 text-slate-600 dark:text-slate-300 hover:text-teal-700 dark:hover:text-teal-300 inline-flex items-center justify-center transition-colors shrink-0 cursor-pointer"
          >
            <ArrowLeftRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>

        {/* Row 2: Customer + Amount */}
        <div className="space-y-0.5">
          <p className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
            {order.customerName}
          </p>
          <p className="text-xs font-semibold text-teal-700 dark:text-teal-400 tabular-nums">
            {formatCurrency(order.total, currency, baseCurrency)}
          </p>
        </div>

        {/* Row 3: Created time · Fulfillment · Assignee */}
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
          <span>{formatRelativeOrderTime(order.dateCreated)}</span>
          <span className="inline-flex items-center gap-1">
            <Truck className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span>{ORDER_FULFILLMENT_LABELS[ops.fulfillmentType]}</span>
          </span>
          <span className="inline-flex items-center gap-1 truncate max-w-[140px]">
            <User className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span className="truncate">{ops.assigneeName || 'بدون مسئول'}</span>
          </span>
        </div>

        {/* Row 4: Independent WooCommerce status vs Internal Op stage */}
        <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 text-[11px]">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="text-slate-400 dark:text-slate-500 shrink-0">ووکامرس:</span>
            <StatusText status={order.status} className="text-[11px]" />
          </div>
          <span className="text-slate-600 dark:text-slate-300 font-medium whitespace-nowrap shrink-0">
            {ORDER_OP_STATUS_LABELS[ops.opStatus]}
          </span>
        </div>

        {/* Row 5: Open issue flag & linked tasks */}
        {(ops.openIssueCount > 0 || ops.linkedTaskCount > 0) && (
          <div className="pt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
            {ops.openIssueCount > 0 ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectOrder(order, 'issues');
                }}
                className="inline-flex items-center gap-1 font-semibold text-rose-700 dark:text-rose-400 hover:underline cursor-pointer"
              >
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{formatNumber(ops.openIssueCount)} مشکل باز</span>
                {ops.stockShortage && (
                  <span className="text-amber-700 dark:text-amber-400">· کسری</span>
                )}
                {ops.priceChanged && (
                  <span className="text-amber-700 dark:text-amber-400">· قیمت</span>
                )}
              </button>
            ) : (
              <span />
            )}

            {ops.linkedTaskCount > 0 && (
              <span className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400 tabular-nums">
                <CheckSquare className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span>{formatNumber(ops.linkedTaskCount)} وظیفه</span>
              </span>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* Demo preview notice */}
      {!isLiveBackend && (
        <div className="p-3.5 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/70 flex items-start gap-2.5 text-xs text-amber-900 dark:text-amber-200">
          <Info className="h-4 w-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
          <p className="leading-5">
            برد عملیات در حال حاضر با <strong>داده‌های پیش‌نمایش تعاملی</strong> نمایش داده می‌شود. تمام قابلیت‌های انتقال مرحله، ثبت مشکل، تاریخچه و ایجاد وظیفه پیگیری قابل آزمایش هستند و پس از اتصال به افزونه نسخه ۱.۳ روی وردپرس، مستقیماً به سرور متصل می‌شوند.
          </p>
        </div>
      )}

      {/* 409 Conflict Banner */}
      {conflictBanner && (
        <div
          role="alert"
          className="p-4 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
        >
          <div className="space-y-1 text-xs text-rose-900 dark:text-rose-200">
            <p className="font-bold flex items-center gap-1.5">
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>تعارض نسخه (کد ۴۰۹) در سفارش #{toPersianDigits(conflictBanner.orderId)}</span>
            </p>
            <p>{conflictBanner.message}</p>
            <p className="text-rose-700 dark:text-rose-300 tabular-nums">
              آخرین وضعیت سرور: <strong>{ORDER_OP_STATUS_LABELS[conflictBanner.currentOps.opStatus]}</strong> · نسخه{' '}
              {formatNumber(conflictBanner.currentOps.version)} ·{' '}
              {ORDER_FULFILLMENT_LABELS[conflictBanner.currentOps.fulfillmentType]}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onApplyConflictOps(conflictBanner.orderId, conflictBanner.currentOps)}
              className="min-h-[38px] px-3.5 rounded-xl bg-rose-700 hover:bg-rose-800 text-white text-xs font-medium cursor-pointer whitespace-nowrap"
            >
              اعمال وضعیت سرور
            </button>
            <button
              type="button"
              onClick={onDismissConflict}
              aria-label="بستن هشدار تعارض"
              className="min-h-[38px] min-w-[38px] rounded-xl border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 flex items-center justify-center cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Filter Bar */}
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3.5 space-y-3">
        <div className="flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search
              className="h-4 w-4 text-slate-400 absolute start-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <label htmlFor="ops-board-search" className="sr-only">
              جستجو در برد عملیات
            </label>
            <input
              id="ops-board-search"
              type="search"
              value={search}
              onChange={(e) => updateFilter('search', e.target.value)}
              placeholder="شماره، نام مشتری، تلفن یا شهر..."
              className="w-full min-h-[44px] ps-10 pe-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600/35 focus:border-teal-600"
            />
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => updateFilter('hasOpenIssue', !hasOpenIssue)}
              aria-pressed={hasOpenIssue}
              className={`min-h-[44px] px-3.5 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                hasOpenIssue
                  ? 'bg-rose-700 text-white border-rose-700 dark:bg-rose-600 dark:border-rose-600'
                  : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>دارای مشکل</span>
            </button>

            <button
              type="button"
              onClick={() => setFiltersExpanded((prev) => !prev)}
              aria-expanded={filtersExpanded}
              className={`min-h-[44px] px-3.5 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap sm:hidden ${
                filtersExpanded
                  ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-900'
                  : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
              }`}
            >
              <Filter className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>فیلترها</span>
            </button>
          </div>
        </div>

        <div
          className={`grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 ${
            filtersExpanded ? 'grid' : 'hidden sm:grid'
          }`}
        >
          <div>
            <label htmlFor="ops-filter-assignee" className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
              مسئول سفارش
            </label>
            <select
              id="ops-filter-assignee"
              value={assigneeId}
              onChange={(e) => updateFilter('assigneeId', e.target.value)}
              className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600/35"
            >
              <option value="all">همه مسئولان</option>
              <option value="unassigned">بدون مسئول</option>
              {staff.map((member) => (
                <option key={member.id} value={String(member.id)}>
                  {member.displayName}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="ops-filter-issue-type" className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
              نوع مشکل
            </label>
            <select
              id="ops-filter-issue-type"
              value={issueType}
              onChange={(e) => updateFilter('issueType', e.target.value as OrderIssueType | 'all')}
              className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600/35"
            >
              <option value="all">همه مشکلات</option>
              {ORDER_ISSUE_TYPES.map((typeKey) => (
                <option key={typeKey} value={typeKey}>
                  {ORDER_ISSUE_TYPE_LABELS[typeKey]}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="ops-filter-wc-status" className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
              وضعیت ووکامرس
            </label>
            <select
              id="ops-filter-wc-status"
              value={wcStatus}
              onChange={(e) => updateFilter('wcStatus', e.target.value as OrderStatus | 'all')}
              className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600/35"
            >
              <option value="all">همه وضعیت‌ها</option>
              {WC_STATUS_OPTIONS.map((st) => (
                <option key={st} value={st}>
                  {STATUS_LABELS[st]}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="ops-filter-fulfillment" className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
              روش تحویل
            </label>
            <select
              id="ops-filter-fulfillment"
              value={fulfillmentFilter}
              onChange={(e) =>
                updateFilter('fulfillmentType', e.target.value as OrderFulfillmentType | 'all')
              }
              className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600/35"
            >
              <option value="all">همه روش‌ها</option>
              <option value="delivery">{ORDER_FULFILLMENT_LABELS.delivery}</option>
              <option value="pickup">{ORDER_FULFILLMENT_LABELS.pickup}</option>
            </select>
          </div>

          <div>
            <label htmlFor="ops-filter-window" className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
              بازه سفارش‌های نهایی
            </label>
            <select
              id="ops-filter-window"
              value={windowDays}
              onChange={(e) => onWindowDaysChange(Number(e.target.value))}
              className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600/35"
            >
              {ORDER_OPS_WINDOW_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400 pt-1">
          <span>
            سفارش‌های باز همیشه نمایش داده می‌شوند؛ سفارش‌های تحویل‌شده و لغوشده محدود به بازه انتخابی هستند.
          </span>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex items-center gap-1 font-semibold text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              <span>پاک کردن فیلترها</span>
            </button>
          )}
        </div>
      </div>

      {/* Loading State */}
      {loading && (
        <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-4 gap-3" aria-busy="true">
          {[0, 1, 2, 3].map((col) => (
            <div
              key={col}
              className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-3 animate-pulse"
            >
              <div className="h-4 w-28 rounded bg-slate-200 dark:bg-slate-800" />
              <div className="h-24 rounded-xl bg-slate-100 dark:bg-slate-800/60" />
              <div className="h-24 rounded-xl bg-slate-100 dark:bg-slate-800/60" />
            </div>
          ))}
        </div>
      )}

      {/* Error State */}
      {!loading && error && (
        <div className="p-8 rounded-2xl bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-900 text-center space-y-3">
          <AlertTriangle className="h-8 w-8 text-rose-600 dark:text-rose-400 mx-auto" aria-hidden="true" />
          <p className="text-sm font-bold text-slate-900 dark:text-slate-100">
            خطا در دریافت برد عملیات سفارش‌ها
          </p>
          <p className="text-xs text-slate-600 dark:text-slate-400 max-w-md mx-auto leading-6">
            {error}
          </p>
          <button
            type="button"
            onClick={onRetry}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-medium inline-flex items-center gap-2 cursor-pointer"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            <span>تلاش مجدد</span>
          </button>
        </div>
      )}

      {/* Empty State */}
      {!loading && !error && filteredItems.length === 0 && (
        <div className="p-10 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center space-y-3">
          <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            هیچ سفارشی در برد عملیات پیدا نشد
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            فیلترهای فعلی یا بازه سفارش‌های نهایی را تغییر دهید.
          </p>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-slate-900 dark:bg-teal-600 text-white text-xs font-medium inline-flex items-center gap-2 cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>حذف همه فیلترها</span>
            </button>
          )}
        </div>
      )}

      {/* Main Board */}
      {!loading && !error && filteredItems.length > 0 && (
        <>
          {/* Mobile Stage Selector + Cards */}
          <div className="md:hidden space-y-3">
            <div
              className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1"
              role="tablist"
              aria-label="مراحل عملیات سفارش"
            >
              {ORDER_OP_STAGES.map((stage) => {
                const active = mobileStage === stage;
                const accent = STAGE_ACCENT_STYLES[stage];
                return (
                  <button
                    key={stage}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => updateFilter('mobileStage', stage)}
                    className={`min-h-[44px] px-3.5 rounded-xl text-xs font-medium inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors cursor-pointer tabular-nums border ${
                      active
                        ? 'bg-teal-700 text-white border-teal-700 dark:bg-teal-600 dark:border-teal-600'
                        : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <span
                      className={`h-2 w-2 rounded-full shrink-0 ${active ? 'bg-white' : accent.dot}`}
                      aria-hidden="true"
                    />
                    <span>{ORDER_OP_STATUS_LABELS[stage]}</span>
                    <span className={active ? 'text-teal-100' : 'text-slate-400'}>
                      ({formatNumber(counts[stage])})
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="space-y-2.5">
              {itemsByStage[mobileStage].length === 0 ? (
                <div className="p-8 rounded-2xl bg-white dark:bg-slate-900 border border-dashed border-slate-300 dark:border-slate-700 text-center text-xs text-slate-500 dark:text-slate-400">
                  سفارشی در مرحله «{ORDER_OP_STATUS_LABELS[mobileStage]}» وجود ندارد.
                </div>
              ) : (
                itemsByStage[mobileStage].map((item) => renderCard(item, false))
              )}
            </div>
          </div>

          {/* Desktop 7-Stage Quick Jump Summary + Horizontal RTL Kanban */}
          <div className="hidden md:flex flex-wrap items-center gap-1.5" aria-label="پرش سریع به ستون‌ها">
            {ORDER_OP_STAGES.map((stage) => (
              <button
                key={`jump-${stage}`}
                type="button"
                onClick={() => {
                  const col = document.querySelector(`[data-kanban-column="${stage}"]`);
                  col?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
                }}
                className="min-h-[34px] px-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-teal-600/50 text-[11px] font-medium text-slate-700 dark:text-slate-300 inline-flex items-center gap-1.5 transition-colors cursor-pointer tabular-nums"
              >
                <span className={`h-2 w-2 rounded-full shrink-0 ${STAGE_ACCENT_STYLES[stage].dot}`} aria-hidden="true" />
                <span>{ORDER_OP_STATUS_LABELS[stage]}</span>
                <span className="text-slate-400 dark:text-slate-500">({formatNumber(counts[stage])})</span>
              </button>
            ))}
          </div>

          <div className="hidden md:flex items-start gap-3 overflow-x-auto pb-4" aria-label="برد کانبان عملیات سفارش‌ها">
            {ORDER_OP_STAGES.map((stage) => {
              const columnItems = itemsByStage[stage];
              const accent = STAGE_ACCENT_STYLES[stage];
              const isDropActive = dragOverStage === stage && draggedOrderId !== null;
              return (
                <section
                  key={stage}
                  data-kanban-column={stage}
                  onDragOver={(e) => handleDragOverColumn(e, stage)}
                  onDragLeave={() => {
                    if (dragOverStage === stage) setDragOverStage(null);
                  }}
                  onDrop={(e) => void handleDropOnColumn(e, stage)}
                  className={`w-[268px] min-w-[268px] shrink-0 rounded-2xl bg-slate-100/80 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800 border-t-4 ${accent.headerBorder} flex flex-col max-h-[72vh] transition-all ${
                    isDropActive ? accent.dropActive : ''
                  }`}
                >
                  <header className="px-3.5 py-3 flex items-center justify-between gap-2 border-b border-slate-200/70 dark:border-slate-800">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className={`h-2.5 w-2.5 rounded-full shrink-0 ${accent.dot}`} aria-hidden="true" />
                      <h3 className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate">
                        {ORDER_OP_STATUS_LABELS[stage]}
                      </h3>
                    </div>
                    <span className="text-xs font-bold text-slate-500 dark:text-slate-400 tabular-nums">
                      {formatNumber(columnItems.length)}
                    </span>
                  </header>

                  <div className="p-2.5 space-y-2.5 overflow-y-auto flex-1 min-h-[140px]">
                    {columnItems.length === 0 ? (
                      <div className="h-24 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 flex items-center justify-center text-[11px] text-slate-400 dark:text-slate-500 px-2 text-center">
                        سفارشی در این مرحله نیست
                      </div>
                    ) : (
                      columnItems.map((item) => renderCard(item, true))
                    )}
                  </div>
                </section>
              );
            })}
          </div>
        </>
      )}

      {/* Quick-Move / Sensitive Transition Confirmation Modal */}
      {moveDialog && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="quick-move-title"
          onClick={() => setMoveDialog(null)}
        >
          <div
            className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 id="quick-move-title" className="text-base font-bold text-slate-900 dark:text-slate-100">
                  انتقال وضعیت سفارش #{toPersianDigits(moveDialog.order.number)}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  مرحله فعلی: <strong>{ORDER_OP_STATUS_LABELS[moveDialog.ops.opStatus]}</strong> ·{' '}
                  {ORDER_FULFILLMENT_LABELS[moveDialog.ops.fulfillmentType]}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMoveDialog(null)}
                aria-label="بستن پنجره انتقال"
                className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="h-4.5 w-4.5" />
              </button>
            </div>

            {!moveDialog.pendingTarget ? (
              <div className="space-y-2">
                {ORDER_OP_STAGES.filter((s) => s !== moveDialog.ops.opStatus).map((target) => {
                  const check = validateOrderOpTransition(
                    moveDialog.ops.opStatus,
                    target,
                    moveDialog.ops.fulfillmentType,
                    '___',
                  );
                  const allowed = check.ok || Boolean(check.requiresReason);
                  return (
                    <button
                      key={target}
                      type="button"
                      disabled={!allowed || busyOrderIds.has(moveDialog.order.id)}
                      onClick={() => void handleSelectMoveTarget(target)}
                      className={`w-full min-h-[46px] px-3.5 py-2.5 rounded-xl border text-right flex items-center justify-between gap-2 transition-colors ${
                        allowed
                          ? 'bg-slate-50 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700 hover:border-teal-600 hover:bg-teal-50/70 dark:hover:bg-teal-950/40 text-slate-800 dark:text-slate-100 cursor-pointer'
                          : 'bg-slate-50/50 dark:bg-slate-900 border-slate-200/70 dark:border-slate-800 text-slate-400 dark:text-slate-600 cursor-not-allowed'
                      }`}
                    >
                      <span className="text-xs font-semibold flex items-center gap-2">
                        <span
                          className={`h-2 w-2 rounded-full ${STAGE_ACCENT_STYLES[target].dot}`}
                          aria-hidden="true"
                        />
                        {ORDER_OP_STATUS_LABELS[target]}
                      </span>
                      {!allowed && (
                        <span className="text-[11px] text-slate-400 text-left leading-4">
                          {moveDialog.ops.fulfillmentType === 'pickup' && target === 'out_for_delivery'
                            ? 'مخصوص سفارش‌های ارسال'
                            : moveDialog.ops.fulfillmentType === 'delivery' &&
                                moveDialog.ops.opStatus === 'ready' &&
                                target === 'delivered'
                              ? 'ابتدا به «در مسیر ارسال»'
                              : 'انتقال مستقیم مجاز نیست'}
                        </span>
                      )}
                      {allowed && target === 'cancelled' && (
                        <span className="text-[11px] text-rose-600 dark:text-rose-400">نیازمند تأیید</span>
                      )}
                      {allowed && requiresTransitionReason(moveDialog.ops.opStatus, target) && (
                        <span className="text-[11px] text-amber-600 dark:text-amber-400">نیازمند دلیل</span>
                      )}
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="space-y-3">
                <div
                  className={`p-3 rounded-xl text-xs leading-5 ${
                    moveDialog.pendingTarget === 'cancelled'
                      ? 'bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-200'
                      : 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200'
                  }`}
                >
                  {moveDialog.pendingTarget === 'cancelled' ? (
                    <span>
                      آیا از تغییر مرحله داخلی سفارش به <strong>«لغوشده»</strong> اطمینان دارید؟ وضعیت ووکامرس تغییر نخواهد کرد و ایمیلی برای مشتری ارسال نمی‌شود.
                    </span>
                  ) : (
                    <span>
                      در حال بازگشایی سفارش از مرحله نهایی <strong>«{ORDER_OP_STATUS_LABELS[moveDialog.ops.opStatus]}»</strong> به <strong>«{ORDER_OP_STATUS_LABELS[moveDialog.pendingTarget]}»</strong> هستید. زمان‌های ثبت‌شده قبلی حفظ می‌شوند.
                    </span>
                  )}
                </div>

                <div>
                  <label htmlFor="quick-move-reason" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    {requiresTransitionReason(moveDialog.ops.opStatus, moveDialog.pendingTarget)
                      ? 'دلیل بازگشایی (الزامی، حداقل ۳ کاراکتر)'
                      : 'دلیل لغو (اختیاری)'}
                  </label>
                  <textarea
                    id="quick-move-reason"
                    rows={2}
                    value={moveDialog.reason}
                    onChange={(e) =>
                      setMoveDialog((prev) =>
                        prev ? { ...prev, reason: e.target.value, error: '' } : null,
                      )
                    }
                    placeholder="توضیح کوتاه برای ثبت در تاریخچه..."
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600/35"
                  />
                </div>

                {moveDialog.error && (
                  <p className="text-xs text-rose-600 dark:text-rose-400">{moveDialog.error}</p>
                )}

                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    disabled={busyOrderIds.has(moveDialog.order.id)}
                    onClick={() => void handleConfirmMove()}
                    className={`flex-1 min-h-[44px] rounded-xl text-white text-xs font-semibold cursor-pointer disabled:opacity-60 ${
                      moveDialog.pendingTarget === 'cancelled'
                        ? 'bg-rose-700 hover:bg-rose-800'
                        : 'bg-teal-700 hover:bg-teal-800'
                    }`}
                  >
                    تأیید و انتقال
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setMoveDialog((prev) =>
                        prev ? { ...prev, pendingTarget: null, error: '' } : null,
                      )
                    }
                    className="min-h-[44px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                  >
                    بازگشت
                  </button>
                </div>
              </div>
            )}

            {moveDialog.error && !moveDialog.pendingTarget && (
              <p className="text-xs text-rose-600 dark:text-rose-400">{moveDialog.error}</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
