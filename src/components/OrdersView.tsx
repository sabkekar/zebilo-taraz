import { Download, Search, RotateCcw, ChevronLeft, List, Kanban } from 'lucide-react';
import type {
  CurrencyUnit,
  Order,
  OrderIssueType,
  OrderOpStatus,
  OrderOps,
  OrderOpsBoardItem,
  OrderStatus,
  PaginationMeta,
  StoreCurrencyCode,
  TaskStaffMember,
} from '../types';
import {
  STATUS_LABELS,
  countOrdersByStatus,
  filterOrders,
  formatCurrency,
  formatJalaliShort,
  formatNumber,
  generateOrdersCsv,
  toPersianDigits,
} from '../utils/analytics';
import { StatusText } from './StatusText';
import {
  OrderOpsBoard,
  type OrderOpsBoardFilters,
  type OrderOpsConflictBanner,
} from './OrderOpsBoard';

export type OrderViewMode = 'list' | 'board';

interface OrdersViewProps {
  orders: Order[];
  currency: CurrencyUnit;
  baseCurrency?: StoreCurrencyCode;
  pagination?: PaginationMeta | null;
  loadingMore?: boolean;
  onLoadMore?: () => Promise<void>;
  statusFilter: OrderStatus | 'all';
  onStatusFilterChange: (status: OrderStatus | 'all') => void;
  searchQuery: string;
  onSearchQueryChange: (q: string) => void;
  onSelectOrder: (order: Order, initialTab?: 'summary' | 'ops' | 'issues' | 'history') => void;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
  // Stage 2.2.ت Operations Board props
  viewMode: OrderViewMode;
  onViewModeChange: (mode: OrderViewMode) => void;
  boardItems: OrderOpsBoardItem[];
  openIssueTypesByOrder: Record<number, OrderIssueType[]>;
  staff: TaskStaffMember[];
  isLiveBackend: boolean;
  boardLoading: boolean;
  boardError: string | null;
  boardWindowDays: number;
  boardFilters: OrderOpsBoardFilters;
  busyOrderIds: ReadonlySet<number>;
  conflictBanner: OrderOpsConflictBanner | null;
  onBoardFiltersChange: (next: OrderOpsBoardFilters) => void;
  onBoardWindowDaysChange: (days: number) => void;
  onRetryBoard: () => void;
  onTransitionOrder: (
    orderId: number,
    nextStatus: OrderOpStatus,
    options?: { reason?: string; cancelReason?: string },
  ) => Promise<boolean>;
  onApplyConflictOps: (orderId: number, ops: OrderOps) => void;
  onDismissConflict: () => void;
}

const FILTER_TABS: (OrderStatus | 'all')[] = [
  'all',
  'processing',
  'pending',
  'on-hold',
  'completed',
  'cancelled',
  'refunded',
];

function triggerCsvDownload(filename: string, csvContent: string) {
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function OrdersView({
  orders,
  currency,
  baseCurrency = 'IRT',
  pagination,
  loadingMore = false,
  onLoadMore,
  statusFilter,
  onStatusFilterChange,
  searchQuery,
  onSearchQueryChange,
  onSelectOrder,
  onNotify,
  viewMode,
  onViewModeChange,
  boardItems,
  openIssueTypesByOrder,
  staff,
  isLiveBackend,
  boardLoading,
  boardError,
  boardWindowDays,
  boardFilters,
  busyOrderIds,
  conflictBanner,
  onBoardFiltersChange,
  onBoardWindowDaysChange,
  onRetryBoard,
  onTransitionOrder,
  onApplyConflictOps,
  onDismissConflict,
}: OrdersViewProps) {
  const counts = countOrdersByStatus(orders);
  const filtered = filterOrders(orders, statusFilter, searchQuery);

  const handleExportCsv = () => {
    if (filtered.length === 0) {
      onNotify('سفارشی برای خروجی گرفتن وجود ندارد.', 'error');
      return;
    }
    const csv = generateOrdersCsv(filtered, currency, baseCurrency);
    triggerCsvDownload(`taraz-orders-${new Date().toISOString().slice(0, 10)}.csv`, csv);
    onNotify(`خروجی CSV برای ${formatNumber(filtered.length)} سفارش آماده شد.`, 'success');
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl font-bold text-slate-900 dark:text-slate-100">مدیریت سفارش‌ها</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
            {viewMode === 'list' ? (
              <>
                {formatNumber(filtered.length)} سفارش نمایش داده شده از {formatNumber(orders.length)} بارگذاری‌شده
                {pagination && pagination.total > orders.length
                  ? ` (مجموع فروشگاه: ${formatNumber(pagination.total)})`
                  : ''}
              </>
            ) : (
              <>
                برد عملیات داخلی — {formatNumber(boardItems.length)} سفارش در صف پیگیری و بازه انتخابی
              </>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          {/* View Mode Switcher: List / Operations Board */}
          <div
            role="tablist"
            aria-label="نحوه نمایش سفارش‌ها"
            className="inline-flex items-center p-1 rounded-xl bg-slate-200/70 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
          >
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'list'}
              onClick={() => onViewModeChange('list')}
              className={`min-h-[38px] px-3.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
                viewMode === 'list'
                  ? 'bg-white dark:bg-slate-900 text-teal-700 dark:text-teal-300 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <List className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>نمای لیست</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'board'}
              onClick={() => onViewModeChange('board')}
              className={`min-h-[38px] px-3.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
                viewMode === 'board'
                  ? 'bg-white dark:bg-slate-900 text-teal-700 dark:text-teal-300 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Kanban className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>برد عملیات</span>
            </button>
          </div>

          {viewMode === 'list' && (
            <button
              type="button"
              onClick={handleExportCsv}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-medium inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>خروجی CSV</span>
            </button>
          )}
        </div>
      </div>

      {viewMode === 'board' ? (
        <OrderOpsBoard
          items={boardItems}
          openIssueTypesByOrder={openIssueTypesByOrder}
          staff={staff}
          currency={currency}
          baseCurrency={baseCurrency}
          isLiveBackend={isLiveBackend}
          loading={boardLoading}
          error={boardError}
          windowDays={boardWindowDays}
          filters={boardFilters}
          busyOrderIds={busyOrderIds}
          conflictBanner={conflictBanner}
          onFiltersChange={onBoardFiltersChange}
          onWindowDaysChange={onBoardWindowDaysChange}
          onRetry={onRetryBoard}
          onSelectOrder={onSelectOrder}
          onTransitionOrder={onTransitionOrder}
          onApplyConflictOps={onApplyConflictOps}
          onDismissConflict={onDismissConflict}
          onNotify={onNotify}
        />
      ) : (
        <>
          {/* Search + Status Filter Tabs */}
          <div className="space-y-3">
            <div className="relative max-w-md">
              <Search
                className="h-4 w-4 text-slate-400 absolute start-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <label htmlFor="orders-search" className="sr-only">
            جستجو در سفارش‌ها
          </label>
          <input
            id="orders-search"
            type="search"
            value={searchQuery}
            onChange={(e) => onSearchQueryChange(e.target.value)}
            placeholder="جستجوی شماره سفارش، نام مشتری، شهر یا محصول..."
            className="w-full min-h-[44px] ps-10 pe-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600/35 focus:border-teal-600"
          />
        </div>

        <div
          className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1"
          role="tablist"
          aria-label="فیلتر وضعیت سفارش‌ها"
        >
          {FILTER_TABS.map((key) => {
            const active = statusFilter === key;
            const label = key === 'all' ? 'همه' : STATUS_LABELS[key];
            return (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onStatusFilterChange(key)}
                className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer tabular-nums ${
                  active
                    ? 'bg-teal-700 text-white dark:bg-teal-600'
                    : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                {label} ({formatNumber(counts[key])})
              </button>
            );
          })}
        </div>
      </div>

      {/* Empty state */}
      {filtered.length === 0 ? (
        <div className="p-10 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center space-y-3">
          <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            هیچ سفارشی با این فیلتر پیدا نشد
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            عبارت جستجو یا وضعیت انتخاب‌شده را تغییر دهید.
          </p>
          <button
            type="button"
            onClick={() => {
              onStatusFilterChange('all');
              onSearchQueryChange('');
            }}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-slate-900 dark:bg-teal-600 text-white text-xs font-medium inline-flex items-center gap-2 cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>نمایش همه سفارش‌ها</span>
          </button>
        </div>
      ) : (
        <>
          {/* Mobile tappable card list */}
          <div className="md:hidden space-y-2.5">
            {filtered.map((order) => (
              <button
                key={order.id}
                type="button"
                onClick={() => onSelectOrder(order)}
                className="w-full p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-right flex items-center justify-between gap-3 active:scale-[0.99] transition-transform cursor-pointer"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                      {order.customerName}
                    </span>
                    <span className="text-xs text-slate-400 font-mono-code">
                      #{toPersianDigits(order.number)}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <span>{order.city}</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatJalaliShort(order.dateCreated)}</span>
                    <span aria-hidden="true">·</span>
                    <StatusText status={order.status} />
                  </div>
                  <div className="flex items-center justify-between pt-1">
                    <span className="text-xs text-slate-400 dark:text-slate-500">
                      {order.paymentMethodTitle}
                    </span>
                    <span className="text-sm font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                      {formatCurrency(order.total, currency, baseCurrency)}
                    </span>
                  </div>
                </div>
                <ChevronLeft className="h-4 w-4 text-slate-400 shrink-0" aria-hidden="true" />
              </button>
            ))}
          </div>

          {/* Desktop compact data table */}
          <div className="hidden md:block rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-right">
                <thead className="bg-slate-50 dark:bg-slate-800/60 text-xs font-semibold text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-3 px-4 whitespace-nowrap">شماره</th>
                    <th className="py-3 px-4 whitespace-nowrap">مشتری</th>
                    <th className="py-3 px-4 whitespace-nowrap">تاریخ</th>
                    <th className="py-3 px-4 whitespace-nowrap">شهر</th>
                    <th className="py-3 px-4 whitespace-nowrap">روش پرداخت</th>
                    <th className="py-3 px-4 whitespace-nowrap">وضعیت</th>
                    <th className="py-3 px-4 text-left whitespace-nowrap">مبلغ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filtered.map((order) => (
                    <tr
                      key={order.id}
                      onClick={() => onSelectOrder(order)}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors cursor-pointer"
                    >
                      <td className="py-3 px-4 font-mono-code text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        #{toPersianDigits(order.number)}
                      </td>
                      <td className="py-3 px-4">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectOrder(order);
                          }}
                          className="font-semibold text-slate-900 dark:text-slate-100 hover:text-teal-700 dark:hover:text-teal-400 text-right cursor-pointer"
                        >
                          {order.customerName}
                        </button>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap">
                        {formatJalaliShort(order.dateCreated)}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap">
                        {order.city}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap">
                        {order.paymentMethodTitle}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <StatusText status={order.status} />
                      </td>
                      <td className="py-3 px-4 text-left font-bold text-slate-900 dark:text-slate-100 tabular-nums whitespace-nowrap">
                        {formatCurrency(order.total, currency, baseCurrency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {pagination?.hasMore && onLoadMore && (
            <div className="flex justify-center pt-1">
              <button
                type="button"
                disabled={loadingMore}
                onClick={() => void onLoadMore()}
                className="min-h-[44px] px-5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-800 dark:text-slate-200 cursor-pointer disabled:opacity-60"
              >
                {loadingMore
                  ? 'در حال دریافت سفارش‌های بیشتر...'
                  : `بارگذاری صفحه بعد (${formatNumber(orders.length)} از ${formatNumber(pagination.total)})`}
              </button>
            </div>
          )}
        </>
      )}
        </>
      )}
    </div>
  );
}
