import { useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ArrowUpLeft,
  TrendingDown,
  TrendingUp,
  ChevronLeft,
} from 'lucide-react';
import type {
  BreakdownItem,
  CurrencyUnit,
  DailySalesPoint,
  DateRangeKey,
  KpiSummary,
  Order,
  StoreCurrencyCode,
  TopProductStat,
} from '../types';
import {
  formatCompactCurrency,
  formatCurrency,
  formatJalaliShort,
  formatNumber,
  formatPercent,
  getRangeLabel,
  toPersianDigits,
} from '../utils/analytics';
import { ProductThumb, StatusText } from './StatusText';

interface OverviewViewProps {
  range: DateRangeKey;
  onRangeChange: (range: DateRangeKey) => void;
  currency: CurrencyUnit;
  baseCurrency?: StoreCurrencyCode;
  darkMode: boolean;
  kpi: KpiSummary;
  todayKpi: KpiSummary;
  dailySeries: DailySalesPoint[];
  statusBreakdown: BreakdownItem[];
  recentOrders: Order[];
  topProducts: TopProductStat[];
  lowStockCount: number;
  onSelectOrder: (order: Order) => void;
  onNavigateOrders: (status?: 'processing') => void;
  onNavigateReports: () => void;
  onNavigateProducts: () => void;
}

const RANGE_OPTIONS: { key: DateRangeKey; label: string }[] = [
  { key: 'today', label: 'امروز' },
  { key: '7d', label: '۷ روز' },
  { key: '30d', label: '۳۰ روز' },
  { key: '90d', label: '۹۰ روز' },
];

function GrowthLine({ value }: { value: number | null }) {
  if (value === null) {
    return <span className="text-xs text-slate-400 dark:text-slate-500">دوره جاری</span>;
  }
  const positive = value >= 0;
  return (
    <span
      className={`inline-flex items-center gap-1 text-xs font-medium tabular-nums whitespace-nowrap ${
        positive ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'
      }`}
    >
      {positive ? (
        <TrendingUp className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      ) : (
        <TrendingDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      )}
      <span dir="ltr">{formatPercent(value)}</span>
      <span className="text-slate-400 dark:text-slate-500 font-normal hidden sm:inline">
        نسبت به دوره قبل
      </span>
      <span className="text-slate-400 dark:text-slate-500 font-normal sm:hidden">
        دوره قبل
      </span>
    </span>
  );
}

export function OverviewView({
  range,
  onRangeChange,
  currency,
  baseCurrency = 'IRT',
  darkMode,
  kpi,
  todayKpi,
  dailySeries,
  statusBreakdown,
  recentOrders,
  topProducts,
  lowStockCount,
  onSelectOrder,
  onNavigateOrders,
  onNavigateReports,
  onNavigateProducts,
}: OverviewViewProps) {
  const [chartMetric, setChartMetric] = useState<'revenue' | 'orders'>('revenue');

  const gridColor = darkMode ? '#1e293b' : '#e2e8f0';
  const tickColor = darkMode ? '#94a3b8' : '#64748b';
  const accentColor = darkMode ? '#14b8a6' : '#0f766e';

  return (
    <div className="space-y-6">
      {/* Top Action Strip: Date Range Switcher + Quick Alert Link */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-0.5">
          <h2 className="text-xl font-bold text-slate-900 dark:text-slate-100">
            گزارش عملکرد {getRangeLabel(range)}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            فروش امروز: {formatCurrency(todayKpi.netRevenue, currency, baseCurrency)} · {formatNumber(todayKpi.orderCount)} سفارش ثبت‌شده
          </p>
        </div>

        <div
          className="inline-flex items-center p-1 rounded-xl bg-slate-200/70 dark:bg-slate-800/80 self-start sm:self-auto overflow-x-auto max-w-full"
          role="group"
          aria-label="بازه زمانی گزارش"
        >
          {RANGE_OPTIONS.map((opt) => {
            const active = range === opt.key;
            return (
              <button
                key={opt.key}
                type="button"
                onClick={() => onRangeChange(opt.key)}
                className={`min-h-[36px] px-3.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  active
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* 4-column KPI Grid (single elevation, flat hairline borders) */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4" aria-label="شاخص‌های کلیدی فروش">
        <div className="p-4 sm:p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-2">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">فروش خالص</p>
          <p className="text-lg sm:text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums leading-tight">
            {formatCompactCurrency(kpi.netRevenue, currency, baseCurrency)}{' '}
            <span className="text-xs font-normal text-slate-500 dark:text-slate-400">
              {currency === 'rial' ? 'ریال' : 'تومان'}
            </span>
          </p>
          <div className="pt-0.5">
            <GrowthLine value={kpi.revenueGrowthPct} />
          </div>
        </div>

        <div className="p-4 sm:p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-2">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">تعداد سفارش‌ها</p>
          <p className="text-lg sm:text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums leading-tight">
            {formatNumber(kpi.orderCount)}{' '}
            <span className="text-xs font-normal text-slate-500 dark:text-slate-400">سفارش</span>
          </p>
          <div className="pt-0.5">
            <GrowthLine value={kpi.ordersGrowthPct} />
          </div>
        </div>

        <div className="p-4 sm:p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-2">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">میانگین سبد خرید</p>
          <p className="text-lg sm:text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums leading-tight">
            {formatCompactCurrency(kpi.avgOrderValue, currency, baseCurrency)}{' '}
            <span className="text-xs font-normal text-slate-500 dark:text-slate-400">
              {currency === 'rial' ? 'ریال' : 'تومان'}
            </span>
          </p>
          <div className="pt-0.5">
            <GrowthLine value={kpi.aovGrowthPct} />
          </div>
        </div>

        <div className="p-4 sm:p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-2">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">نرخ تکمیل سفارش</p>
          <p className="text-lg sm:text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums leading-tight">
            {toPersianDigits(Math.round(kpi.completionRate))}٪
          </p>
          <p className="pt-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap truncate">
            {formatNumber(kpi.completedCount)} تکمیل · {formatNumber(kpi.processingCount)} جاری
          </p>
        </div>
      </section>

      {/* Main Chart + Order Action Summary */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        <div className="lg:col-span-8 p-4 sm:p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                روند فروش روزانه
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                مجموع فروش ناخالص: {formatCurrency(kpi.grossRevenue, currency, baseCurrency)}
              </p>
            </div>
            <div className="inline-flex p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => setChartMetric('revenue')}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                  chartMetric === 'revenue'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                درآمد
              </button>
              <button
                type="button"
                onClick={() => setChartMetric('orders')}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                  chartMetric === 'orders'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                تعداد سفارش
              </button>
            </div>
          </div>

          <div className="h-64 sm:h-72 w-full min-w-0" dir="ltr">
            <ResponsiveContainer width="100%" height="100%">
              {chartMetric === 'revenue' ? (
                <AreaChart data={dailySeries} margin={{ top: 8, right: 10, left: 4, bottom: 0 }}>
                  <defs>
                    <linearGradient id="revGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor={accentColor} stopOpacity={0.22} />
                      <stop offset="95%" stopColor={accentColor} stopOpacity={0.01} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={gridColor} />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: tickColor, fontSize: 11 }}
                    tickLine={false}
                    axisLine={false}
                    minTickGap={24}
                  />
                  <YAxis
                    tick={{ fill: tickColor, fontSize: 11 }}
                    tickLine={false}
                    axisLine={false}
                    width={62}
                    tickFormatter={(v) => `\u200F${formatCompactCurrency(Number(v), currency, baseCurrency)}`}
                  />
                  <Tooltip
                    content={({ active, payload }) => {
                      if (!active || !payload?.length) return null;
                      const point = payload[0].payload as DailySalesPoint;
                      return (
                        <div
                          dir="rtl"
                          className="rounded-xl bg-slate-900 text-white dark:bg-slate-800 border border-slate-700 px-3.5 py-2.5 text-xs shadow-lg space-y-1"
                        >
                          <p className="font-semibold text-slate-200">{point.label}</p>
                          <p className="tabular-nums">
                            فروش خالص: {formatCurrency(point.revenue, currency, baseCurrency)}
                          </p>
                          <p className="text-slate-300 tabular-nums">
                            تعداد سفارش: {formatNumber(point.orders)}
                          </p>
                        </div>
                      );
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="revenue"
                    stroke={accentColor}
                    strokeWidth={2.25}
                    fillOpacity={1}
                    fill="url(#revGrad)"
                    isAnimationActive={false}
                  />
                </AreaChart>
              ) : (
                <BarChart data={dailySeries} margin={{ top: 8, right: 10, left: 4, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={gridColor} />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: tickColor, fontSize: 11 }}
                    tickLine={false}
                    axisLine={false}
                    minTickGap={24}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fill: tickColor, fontSize: 11 }}
                    tickLine={false}
                    axisLine={false}
                    width={36}
                    tickFormatter={(v) => toPersianDigits(String(v))}
                  />
                  <Tooltip
                    content={({ active, payload }) => {
                      if (!active || !payload?.length) return null;
                      const point = payload[0].payload as DailySalesPoint;
                      return (
                        <div
                          dir="rtl"
                          className="rounded-xl bg-slate-900 text-white dark:bg-slate-800 border border-slate-700 px-3.5 py-2.5 text-xs shadow-lg space-y-1"
                        >
                          <p className="font-semibold text-slate-200">{point.label}</p>
                          <p className="tabular-nums">سفارش: {formatNumber(point.orders)} عدد</p>
                          <p className="text-slate-300 tabular-nums">
                            درآمد: {formatCurrency(point.revenue, currency, baseCurrency)}
                          </p>
                        </div>
                      );
                    }}
                  />
                  <Bar
                    dataKey="orders"
                    fill={accentColor}
                    radius={[6, 6, 0, 0]}
                    maxBarSize={28}
                    isAnimationActive={false}
                  />
                </BarChart>
              )}
            </ResponsiveContainer>
          </div>
        </div>

        {/* Status breakdown & operational shortcuts */}
        <div className="lg:col-span-4 p-4 sm:p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-5">
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                وضعیت سفارش‌ها
              </h3>
              <button
                type="button"
                onClick={onNavigateReports}
                className="text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline inline-flex items-center gap-0.5 cursor-pointer"
              >
                <span>تحلیل کامل</span>
                <ArrowUpLeft className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>

            <div className="space-y-3">
              {statusBreakdown.slice(0, 5).map((item) => (
                <div key={item.name} className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-700 dark:text-slate-200">
                      {item.name}
                    </span>
                    <span className="text-slate-500 dark:text-slate-400 tabular-nums">
                      {formatNumber(item.count)} سفارش · {toPersianDigits(Math.round(item.sharePct))}٪
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-teal-600 dark:bg-teal-500 transition-transform origin-right"
                      style={{ width: `${Math.max(4, Math.min(100, item.sharePct))}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
            <button
              type="button"
              onClick={() => onNavigateOrders('processing')}
              className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white text-sm font-medium flex items-center justify-between transition-colors cursor-pointer"
            >
              <span>بررسی {formatNumber(kpi.processingCount)} سفارش در حال پردازش</span>
              <ChevronLeft className="h-4 w-4 shrink-0" aria-hidden="true" />
            </button>

            {lowStockCount > 0 && (
              <button
                type="button"
                onClick={onNavigateProducts}
                className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-slate-50 hover:bg-slate-100 dark:bg-slate-800/70 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-medium flex items-center justify-between border border-slate-200 dark:border-slate-700 transition-colors cursor-pointer"
              >
                <span>{formatNumber(lowStockCount)} محصول نیازمند شارژ موجودی</span>
                <ChevronLeft className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Recent Orders & Top Products */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-7 p-4 sm:p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
              آخرین سفارش‌ها
            </h3>
            <button
              type="button"
              onClick={() => onNavigateOrders()}
              className="text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline inline-flex items-center gap-0.5 cursor-pointer"
            >
              <span>مشاهده همه</span>
              <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {recentOrders.map((order) => (
              <button
                key={order.id}
                type="button"
                onClick={() => onSelectOrder(order)}
                className="w-full py-3 flex items-center justify-between gap-3 text-right hover:bg-slate-50 dark:hover:bg-slate-800/50 -mx-2 px-2 rounded-xl transition-colors cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {order.customerName}
                    </span>
                    <span className="text-xs text-slate-400 dark:text-slate-500 font-mono-code">
                      #{toPersianDigits(order.number)}
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <span>{order.city}</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatJalaliShort(order.dateCreated)}</span>
                    <span aria-hidden="true">·</span>
                    <StatusText status={order.status} />
                  </div>
                </div>
                <div className="shrink-0 text-left">
                  <p className="text-sm font-bold text-slate-900 dark:text-slate-100 tabular-nums whitespace-nowrap">
                    {formatCurrency(order.total, currency, baseCurrency)}
                  </p>
                  <p className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums mt-0.5">
                    {formatNumber(order.items.reduce((s, i) => s + i.quantity, 0))} قلم
                  </p>
                </div>
              </button>
            ))}
          </div>
        </div>

        <div className="lg:col-span-5 p-4 sm:p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
              پرفروش‌ترین محصولات
            </h3>
            <button
              type="button"
              onClick={onNavigateProducts}
              className="text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline inline-flex items-center gap-0.5 cursor-pointer"
            >
              <span>موجودی انبار</span>
              <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {topProducts.map((product) => (
              <li key={product.productId} className="py-3 flex items-center gap-3">
                <ProductThumb src={product.imageUrl} alt={product.name} size="md" />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                    {product.name}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                    {product.category} · {formatNumber(product.unitsSold)} فروش
                  </p>
                </div>
                <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-slate-100 tabular-nums whitespace-nowrap shrink-0">
                  {formatCompactCurrency(product.revenue, currency, baseCurrency)}{' '}
                  <span className="text-[11px] font-normal text-slate-400">
                    {currency === 'rial' ? 'ریال' : 'تومان'}
                  </span>
                </span>
              </li>
            ))}
            {topProducts.length === 0 && (
              <li className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                در این بازه زمانی فروشی ثبت نشده است.
              </li>
            )}
          </ul>
        </div>
      </section>
    </div>
  );
}
