import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Download } from 'lucide-react';
import type {
  BreakdownItem,
  CurrencyUnit,
  DailySalesPoint,
  DateRangeKey,
  HourlySalesPoint,
  KpiSummary,
  StoreCurrencyCode,
  TopCustomerStat,
} from '../types';
import {
  formatCompactCurrency,
  formatCurrency,
  formatJalaliShort,
  formatNumber,
  generateDailyReportCsv,
  getRangeLabel,
  toPersianDigits,
} from '../utils/analytics';

interface ReportsViewProps {
  range: DateRangeKey;
  onRangeChange: (range: DateRangeKey) => void;
  currency: CurrencyUnit;
  baseCurrency?: StoreCurrencyCode;
  darkMode: boolean;
  kpi: KpiSummary;
  dailySeries: DailySalesPoint[];
  paymentBreakdown: BreakdownItem[];
  categoryBreakdown: BreakdownItem[];
  cityBreakdown: BreakdownItem[];
  hourlySales: HourlySalesPoint[];
  topCustomers: TopCustomerStat[];
  repeatRatePct: number;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

const RANGE_OPTIONS: { key: DateRangeKey; label: string }[] = [
  { key: '7d', label: '۷ روز' },
  { key: '30d', label: '۳۰ روز' },
  { key: '90d', label: '۹۰ روز' },
];

export function ReportsView({
  range,
  onRangeChange,
  currency,
  baseCurrency = 'IRT',
  darkMode,
  kpi,
  dailySeries,
  paymentBreakdown,
  categoryBreakdown,
  cityBreakdown,
  hourlySales,
  topCustomers,
  repeatRatePct,
  onNotify,
}: ReportsViewProps) {
  const gridColor = darkMode ? '#1e293b' : '#e2e8f0';
  const tickColor = darkMode ? '#94a3b8' : '#64748b';
  const accentColor = darkMode ? '#14b8a6' : '#0f766e';
  const secondaryColor = darkMode ? '#64748b' : '#334155';

  const bestDay = dailySeries.reduce<DailySalesPoint | null>(
    (best, day) => (!best || day.revenue > best.revenue ? day : best),
    null,
  );
  const peakHour = hourlySales.reduce<HourlySalesPoint | null>(
    (best, h) => (!best || h.orders > best.orders ? h : best),
    null,
  );

  const handleExportDailyCsv = () => {
    const csv = generateDailyReportCsv(dailySeries, currency, baseCurrency);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `taraz-daily-report-${range}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    onNotify('گزارش فروش روزانه با فرمت CSV دانلود شد.', 'success');
  };

  return (
    <div className="space-y-6">
      {/* Header + Range + Export */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl font-bold text-slate-900 dark:text-slate-100">
            گزارش‌های مدیریتی فروش
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            تحلیل مالی، کانال‌های پرداخت، ساعات پیک و رفتار مشتریان ({getRangeLabel(range)})
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex p-1 rounded-xl bg-slate-200/70 dark:bg-slate-800/80">
            {RANGE_OPTIONS.map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => onRangeChange(opt.key)}
                className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                  range === opt.key
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={handleExportDailyCsv}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white text-xs font-medium inline-flex items-center gap-2 whitespace-nowrap cursor-pointer transition-colors"
          >
            <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>خروجی گزارش روزانه</span>
          </button>
        </div>
      </div>

      {/* Executive Summary Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1">
          <p className="text-xs text-slate-500 dark:text-slate-400">تخفیف‌های اعمال‌شده</p>
          <p className="text-base sm:text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
            {formatCompactCurrency(kpi.discountAmount, currency, baseCurrency)}
          </p>
          <p className="text-[11px] text-slate-400">کسر شده از جمع کل</p>
        </div>

        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1">
          <p className="text-xs text-slate-500 dark:text-slate-400">مرجوعی و استرداد</p>
          <p className="text-base sm:text-xl font-bold text-rose-700 dark:text-rose-400 tabular-nums">
            {formatCompactCurrency(kpi.refundedAmount, currency, baseCurrency)}
          </p>
          <p className="text-[11px] text-slate-400">{formatNumber(kpi.cancelledCount)} لغو/استرداد</p>
        </div>

        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1">
          <p className="text-xs text-slate-500 dark:text-slate-400">پرفروش‌ترین روز</p>
          <p className="text-base sm:text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
            {bestDay ? bestDay.label : '—'}
          </p>
          <p className="text-[11px] text-slate-400 tabular-nums">
            {bestDay ? formatCurrency(bestDay.revenue, currency, baseCurrency) : '—'}
          </p>
        </div>

        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1">
          <p className="text-xs text-slate-500 dark:text-slate-400">نرخ خرید مجدد</p>
          <p className="text-base sm:text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
            {toPersianDigits(Math.round(repeatRatePct))}٪
          </p>
          <p className="text-[11px] text-slate-400 tabular-nums">
            ساعت اوج: {peakHour ? `ساعت ${peakHour.label}` : '—'}
          </p>
        </div>
      </section>

      {/* Average Order Value Trend + Peak Shopping Hours */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="p-4 sm:p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
              روند میانگین ارزش سبد خرید (AOV)
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
              میانگین کل دوره: {formatCurrency(kpi.avgOrderValue, currency, baseCurrency)}
            </p>
          </div>
          <div className="h-60 w-full min-w-0" dir="ltr">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={dailySeries} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={gridColor} />
                <XAxis
                  dataKey="label"
                  tick={{ fill: tickColor, fontSize: 11 }}
                  tickLine={false}
                  axisLine={false}
                  minTickGap={22}
                />
                <YAxis
                  tick={{ fill: tickColor, fontSize: 11 }}
                  tickLine={false}
                  axisLine={false}
                  width={60}
                  tickFormatter={(v) => `\u200F${formatCompactCurrency(Number(v), currency, baseCurrency)}`}
                />
                <Tooltip
                  content={({ active, payload }) => {
                    if (!active || !payload?.length) return null;
                    const p = payload[0].payload as DailySalesPoint;
                    return (
                      <div
                        dir="rtl"
                        className="rounded-xl bg-slate-900 text-white border border-slate-700 px-3 py-2 text-xs shadow-lg"
                      >
                        <p className="font-semibold">{p.label}</p>
                        <p className="tabular-nums mt-0.5">
                          میانگین سبد: {formatCurrency(p.avgOrderValue, currency, baseCurrency)}
                        </p>
                      </div>
                    );
                  }}
                />
                <Line
                  type="monotone"
                  dataKey="avgOrderValue"
                  stroke={secondaryColor}
                  strokeWidth={2}
                  dot={false}
                  activeDot={{ r: 4, fill: accentColor }}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="p-4 sm:p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
              توزیع سفارش‌ها در ساعات شبانه‌روز
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              بهترین زمان برای انتشار کمپین‌ها و تخفیف‌های لحظه‌ای
            </p>
          </div>
          <div className="h-60 w-full min-w-0" dir="ltr">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={hourlySales} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={gridColor} />
                <XAxis
                  dataKey="label"
                  tick={{ fill: tickColor, fontSize: 10 }}
                  tickLine={false}
                  axisLine={false}
                  interval={1}
                />
                <YAxis
                  allowDecimals={false}
                  tick={{ fill: tickColor, fontSize: 11 }}
                  tickLine={false}
                  axisLine={false}
                  width={32}
                  tickFormatter={(v) => toPersianDigits(String(v))}
                />
                <Tooltip
                  content={({ active, payload }) => {
                    if (!active || !payload?.length) return null;
                    const p = payload[0].payload as HourlySalesPoint;
                    return (
                      <div
                        dir="rtl"
                        className="rounded-xl bg-slate-900 text-white border border-slate-700 px-3 py-2 text-xs shadow-lg"
                      >
                        <p className="font-semibold">ساعت {p.label}:۰۰</p>
                        <p className="tabular-nums mt-0.5">{formatNumber(p.orders)} سفارش</p>
                        <p className="tabular-nums text-slate-300">
                          {formatCurrency(p.revenue, currency, baseCurrency)}
                        </p>
                      </div>
                    );
                  }}
                />
                <Bar
                  dataKey="orders"
                  fill={accentColor}
                  radius={[4, 4, 0, 0]}
                  maxBarSize={18}
                  isAnimationActive={false}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </section>

      {/* Breakdowns: Category, Payment Methods, Top Cities */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {[
          { title: 'فروش بر اساس دسته‌بندی', items: categoryBreakdown, unitText: 'عدد' },
          { title: 'سهم روش‌های پرداخت', items: paymentBreakdown, unitText: 'سفارش' },
          { title: 'پرفروش‌ترین شهرها', items: cityBreakdown, unitText: 'سفارش' },
        ].map((section) => (
          <div
            key={section.title}
            className="p-4 sm:p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4"
          >
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
              {section.title}
            </h3>
            <ul className="space-y-3.5">
              {section.items.map((item) => (
                <li key={item.name} className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                      {item.name}
                    </span>
                    <span className="font-semibold text-slate-900 dark:text-slate-100 tabular-nums shrink-0">
                      {formatCompactCurrency(item.revenue, currency, baseCurrency)}
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-teal-600 dark:bg-teal-500"
                      style={{ width: `${Math.max(4, Math.min(100, item.sharePct))}%` }}
                    />
                  </div>
                  <p className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                    {formatNumber(item.count)} {section.unitText} · {toPersianDigits(Math.round(item.sharePct))}٪ از فروش
                  </p>
                </li>
              ))}
              {section.items.length === 0 && (
                <li className="py-6 text-center text-xs text-slate-400">داده‌ای ثبت نشده است.</li>
              )}
            </ul>
          </div>
        ))}
      </section>

      {/* Top Customers */}
      <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
              مشتریان برتر فروشگاه
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              رتبه‌بندی بر اساس مجموع خرید خالص در {getRangeLabel(range)}
            </p>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-right">
            <thead className="bg-slate-50 dark:bg-slate-800/60 text-xs font-semibold text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-3 px-4 whitespace-nowrap">مشتری</th>
                <th className="py-3 px-4 whitespace-nowrap">شهر</th>
                <th className="py-3 px-4 whitespace-nowrap">تعداد خرید</th>
                <th className="py-3 px-4 whitespace-nowrap">آخرین سفارش</th>
                <th className="py-3 px-4 text-left whitespace-nowrap">مجموع خرید</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {topCustomers.map((customer) => (
                <tr key={customer.key}>
                  <td className="py-3 px-4 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                    {customer.name}
                    {customer.isRepeat && (
                      <span className="ms-2 text-[11px] font-normal text-teal-700 dark:text-teal-400">
                        مشتری وفادار
                      </span>
                    )}
                  </td>
                  <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap">
                    {customer.city}
                  </td>
                  <td className="py-3 px-4 text-xs text-slate-700 dark:text-slate-300 tabular-nums whitespace-nowrap">
                    {formatNumber(customer.ordersCount)} سفارش
                  </td>
                  <td className="py-3 px-4 text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                    {formatJalaliShort(customer.lastOrderDate)}
                  </td>
                  <td className="py-3 px-4 text-left font-bold text-slate-900 dark:text-slate-100 tabular-nums whitespace-nowrap">
                    {formatCurrency(customer.totalSpent, currency, baseCurrency)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Daily Sales Ledger Table */}
      <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
            دفتر فروش روزانه
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            مقایسه روزبه‌روز درآمد ناخالص، استرداد و فروش خالص
          </p>
        </div>
        <div className="overflow-x-auto max-h-96">
          <table className="w-full text-sm text-right">
            <thead className="sticky top-0 bg-slate-50 dark:bg-slate-800 text-xs font-semibold text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-700">
              <tr>
                <th className="py-3 px-4 whitespace-nowrap">تاریخ</th>
                <th className="py-3 px-4 whitespace-nowrap">سفارش</th>
                <th className="py-3 px-4 whitespace-nowrap">فروش ناخالص</th>
                <th className="py-3 px-4 whitespace-nowrap">استرداد</th>
                <th className="py-3 px-4 whitespace-nowrap">فروش خالص</th>
                <th className="py-3 px-4 text-left whitespace-nowrap">میانگین سبد</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {[...dailySeries].reverse().map((day) => (
                <tr key={day.dateKey} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="py-2.5 px-4 text-xs font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                    {day.label}
                  </td>
                  <td className="py-2.5 px-4 text-xs text-slate-700 dark:text-slate-300 tabular-nums whitespace-nowrap">
                    {formatNumber(day.orders)}
                  </td>
                  <td className="py-2.5 px-4 text-xs text-slate-600 dark:text-slate-400 tabular-nums whitespace-nowrap">
                    {formatCurrency(day.grossRevenue, currency, baseCurrency)}
                  </td>
                  <td className="py-2.5 px-4 text-xs text-rose-700 dark:text-rose-400 tabular-nums whitespace-nowrap">
                    {day.refunds > 0 ? formatCurrency(day.refunds, currency, baseCurrency) : '—'}
                  </td>
                  <td className="py-2.5 px-4 text-xs font-bold text-slate-900 dark:text-slate-100 tabular-nums whitespace-nowrap">
                    {formatCurrency(day.revenue, currency, baseCurrency)}
                  </td>
                  <td className="py-2.5 px-4 text-left text-xs text-slate-600 dark:text-slate-400 tabular-nums whitespace-nowrap">
                    {day.avgOrderValue > 0 ? formatCurrency(day.avgOrderValue, currency, baseCurrency) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
