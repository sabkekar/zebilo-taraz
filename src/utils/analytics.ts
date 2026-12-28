import type {
  BreakdownItem,
  CurrencyUnit,
  DailySalesPoint,
  DateRangeKey,
  HourlySalesPoint,
  KpiSummary,
  Order,
  OrderStatus,
  Product,
  StoreCurrencyCode,
  TopCustomerStat,
  TopProductStat,
} from '../types';
import { convertCurrencyAmount, currencyCodeToUnit } from './currency';

export const STATUS_LABELS: Record<OrderStatus, string> = {
  completed: 'تکمیل شده',
  processing: 'در حال پردازش',
  'on-hold': 'در انتظار بررسی',
  pending: 'در انتظار پرداخت',
  cancelled: 'لغو شده',
  refunded: 'مسترد شده',
  failed: 'ناموفق',
};

const REVENUE_EXCLUDED_STATUSES: Set<OrderStatus> = new Set([
  'cancelled',
  'failed',
  'refunded',
  'pending',
]);

export const DAY_MS = 24 * 60 * 60 * 1000;

export function getRangeDays(range: DateRangeKey): number {
  switch (range) {
    case 'today':
      return 1;
    case '7d':
      return 7;
    case '30d':
      return 30;
    case '90d':
      return 90;
  }
}

export function getRangeLabel(range: DateRangeKey): string {
  switch (range) {
    case 'today':
      return 'امروز';
    case '7d':
      return '۷ روز گذشته';
    case '30d':
      return '۳۰ روز گذشته';
    case '90d':
      return '۹۰ روز گذشته';
  }
}

const PERSIAN_DIGITS = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];

export function toPersianDigits(value: string | number): string {
  return String(value).replace(/\d/g, (digit) => PERSIAN_DIGITS[Number(digit)] ?? digit);
}

export function formatNumber(value: number): string {
  const safe = Number.isFinite(value) ? Math.round(value) : 0;
  return new Intl.NumberFormat('fa-IR').format(safe);
}

export function formatCurrency(
  amountInBase: number,
  unit: CurrencyUnit = 'toman',
  baseCurrency: StoreCurrencyCode = 'IRT',
): string {
  const safe = Number.isFinite(amountInBase) ? amountInBase : 0;
  const converted = convertCurrencyAmount(safe, currencyCodeToUnit(baseCurrency), unit);
  const unitLabel = unit === 'rial' ? 'ریال' : 'تومان';
  return `${formatNumber(converted)} ${unitLabel}`;
}

export function formatCompactCurrency(
  amountInBase: number,
  unit: CurrencyUnit = 'toman',
  baseCurrency: StoreCurrencyCode = 'IRT',
): string {
  const safe = Number.isFinite(amountInBase) ? amountInBase : 0;
  const converted = convertCurrencyAmount(safe, currencyCodeToUnit(baseCurrency), unit);
  const abs = Math.abs(converted);
  const sign = converted < 0 ? '-' : '';
  if (abs >= 1_000_000_000) {
    const val = (abs / 1_000_000_000).toFixed(1).replace(/\.0$/, '');
    return `${sign}${toPersianDigits(val)} م.م`;
  }
  if (abs >= 1_000_000) {
    const val = (abs / 1_000_000).toFixed(1).replace(/\.0$/, '');
    return `${sign}${toPersianDigits(val)} م`;
  }
  if (abs >= 1_000) {
    const val = Math.round(abs / 1_000);
    return `${sign}${toPersianDigits(val)} ه`;
  }
  return `${sign}${toPersianDigits(Math.round(abs))}`;
}

export function formatPercent(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  const rounded = Math.round(value * 10) / 10;
  const sign = rounded > 0 ? '+' : '';
  return `${sign}${toPersianDigits(rounded.toFixed(Math.abs(rounded) % 1 === 0 ? 0 : 1))}٪`;
}

export function formatJalaliShort(isoDate: string): string {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return '—';
  try {
    return new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
      month: 'short',
      day: 'numeric',
    }).format(date);
  } catch {
    return new Intl.DateTimeFormat('fa-IR', {
      month: 'short',
      day: 'numeric',
    }).format(date);
  }
}

export function formatJalaliFull(isoDate: string): string {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return '—';
  try {
    return new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(date);
  } catch {
    return new Intl.DateTimeFormat('fa-IR', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(date);
  }
}

export function getLocalDayKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

export function filterOrdersByRange(
  orders: Order[],
  range: DateRangeKey,
  referenceDate: Date = new Date(),
): Order[] {
  const days = getRangeDays(range);
  const endDay = startOfDay(referenceDate);
  const startMs = endDay.getTime() - (days - 1) * DAY_MS;
  const endMs = endDay.getTime() + DAY_MS - 1;

  return orders.filter((order) => {
    const t = new Date(order.dateCreated).getTime();
    return Number.isFinite(t) && t >= startMs && t <= endMs;
  });
}

export function filterOrdersByPreviousRange(
  orders: Order[],
  range: DateRangeKey,
  referenceDate: Date = new Date(),
): Order[] {
  const days = getRangeDays(range);
  const endDay = startOfDay(referenceDate);
  const currentStartMs = endDay.getTime() - (days - 1) * DAY_MS;
  const prevEndMs = currentStartMs - 1;
  const prevStartMs = currentStartMs - days * DAY_MS;

  return orders.filter((order) => {
    const t = new Date(order.dateCreated).getTime();
    return Number.isFinite(t) && t >= prevStartMs && t <= prevEndMs;
  });
}

function isRevenueOrder(order: Order): boolean {
  return !REVENUE_EXCLUDED_STATUSES.has(order.status);
}

function computeGrowthPct(current: number, previous: number): number | null {
  if (previous <= 0) {
    return current > 0 ? 100 : 0;
  }
  return ((current - previous) / previous) * 100;
}

export function computeKpiSummary(
  currentOrders: Order[],
  previousOrders: Order[] = [],
): KpiSummary {
  const validOrders = currentOrders.filter(isRevenueOrder);
  const grossRevenue = validOrders.reduce((sum, o) => sum + o.total, 0);
  const refundedAmount = currentOrders.reduce((sum, o) => {
    if (o.status === 'refunded') return sum + Math.max(o.refundedTotal, o.total);
    return sum + o.refundedTotal;
  }, 0);
  const netRevenue = Math.max(
    0,
    validOrders.reduce((sum, o) => sum + Math.max(0, o.total - o.refundedTotal), 0),
  );
  const discountAmount = validOrders.reduce((sum, o) => sum + o.discountTotal, 0);
  const shippingAmount = validOrders.reduce((sum, o) => sum + o.shippingTotal, 0);

  const completedCount = currentOrders.filter((o) => o.status === 'completed').length;
  const processingCount = currentOrders.filter((o) => o.status === 'processing').length;
  const pendingCount = currentOrders.filter(
    (o) => o.status === 'pending' || o.status === 'on-hold',
  ).length;
  const cancelledCount = currentOrders.filter(
    (o) => o.status === 'cancelled' || o.status === 'failed' || o.status === 'refunded',
  ).length;

  const orderCount = currentOrders.length;
  const avgOrderValue = validOrders.length > 0 ? netRevenue / validOrders.length : 0;
  const completionRate = orderCount > 0 ? (completedCount / orderCount) * 100 : 0;

  let revenueGrowthPct: number | null = null;
  let ordersGrowthPct: number | null = null;
  let aovGrowthPct: number | null = null;

  if (previousOrders.length > 0) {
    const prevValid = previousOrders.filter(isRevenueOrder);
    const prevNet = Math.max(
      0,
      prevValid.reduce((sum, o) => sum + Math.max(0, o.total - o.refundedTotal), 0),
    );
    const prevAov = prevValid.length > 0 ? prevNet / prevValid.length : 0;
    revenueGrowthPct = computeGrowthPct(netRevenue, prevNet);
    ordersGrowthPct = computeGrowthPct(orderCount, previousOrders.length);
    aovGrowthPct = computeGrowthPct(avgOrderValue, prevAov);
  }

  return {
    netRevenue,
    grossRevenue,
    refundedAmount,
    discountAmount,
    shippingAmount,
    orderCount,
    completedCount,
    processingCount,
    pendingCount,
    cancelledCount,
    avgOrderValue,
    completionRate,
    revenueGrowthPct,
    ordersGrowthPct,
    aovGrowthPct,
  };
}

export function buildDailySalesSeries(
  orders: Order[],
  days: number,
  referenceDate: Date = new Date(),
): DailySalesPoint[] {
  const safeDays = Math.max(1, Math.min(365, Math.floor(days)));
  const endDay = startOfDay(referenceDate);
  const buckets = new Map<string, DailySalesPoint>();
  const orderedKeys: string[] = [];

  for (let i = safeDays - 1; i >= 0; i--) {
    const d = new Date(endDay.getTime() - i * DAY_MS);
    const key = getLocalDayKey(d);
    orderedKeys.push(key);
    buckets.set(key, {
      dateKey: key,
      label: formatJalaliShort(d.toISOString()),
      revenue: 0,
      grossRevenue: 0,
      orders: 0,
      avgOrderValue: 0,
      refunds: 0,
    });
  }

  const validCountByDay = new Map<string, number>();

  for (const order of orders) {
    const date = new Date(order.dateCreated);
    if (Number.isNaN(date.getTime())) continue;
    const key = getLocalDayKey(date);
    const bucket = buckets.get(key);
    if (!bucket) continue;

    bucket.orders += 1;
    if (order.status === 'refunded') {
      bucket.refunds += Math.max(order.refundedTotal, order.total);
    } else {
      bucket.refunds += order.refundedTotal;
    }

    if (isRevenueOrder(order)) {
      bucket.grossRevenue += order.total;
      bucket.revenue += Math.max(0, order.total - order.refundedTotal);
      validCountByDay.set(key, (validCountByDay.get(key) ?? 0) + 1);
    }
  }

  return orderedKeys.map((key) => {
    const b = buckets.get(key)!;
    const validCount = validCountByDay.get(key) ?? 0;
    return {
      ...b,
      avgOrderValue: validCount > 0 ? Math.round(b.revenue / validCount) : 0,
    };
  });
}

function finalizeBreakdown(map: Map<string, { revenue: number; count: number }>): BreakdownItem[] {
  const entries = Array.from(map.entries()).map(([name, val]) => ({
    name,
    revenue: val.revenue,
    count: val.count,
  }));
  const totalRevenue = entries.reduce((sum, e) => sum + e.revenue, 0);
  return entries
    .map((e) => ({
      ...e,
      sharePct: totalRevenue > 0 ? (e.revenue / totalRevenue) * 100 : 0,
    }))
    .sort((a, b) => b.revenue - a.revenue || b.count - a.count);
}

export function buildPaymentBreakdown(orders: Order[]): BreakdownItem[] {
  const map = new Map<string, { revenue: number; count: number }>();
  for (const order of orders) {
    if (!isRevenueOrder(order)) continue;
    const key = order.paymentMethodTitle || 'نامشخص';
    const prev = map.get(key) ?? { revenue: 0, count: 0 };
    map.set(key, {
      revenue: prev.revenue + Math.max(0, order.total - order.refundedTotal),
      count: prev.count + 1,
    });
  }
  return finalizeBreakdown(map);
}

export function buildCategoryBreakdown(orders: Order[]): BreakdownItem[] {
  const map = new Map<string, { revenue: number; count: number }>();
  for (const order of orders) {
    if (!isRevenueOrder(order)) continue;
    for (const item of order.items) {
      const key = item.category || 'سایر';
      const prev = map.get(key) ?? { revenue: 0, count: 0 };
      map.set(key, {
        revenue: prev.revenue + item.total,
        count: prev.count + item.quantity,
      });
    }
  }
  return finalizeBreakdown(map);
}

export function buildCityBreakdown(orders: Order[], limit = 6): BreakdownItem[] {
  const map = new Map<string, { revenue: number; count: number }>();
  for (const order of orders) {
    if (!isRevenueOrder(order)) continue;
    const key = order.city || 'نامشخص';
    const prev = map.get(key) ?? { revenue: 0, count: 0 };
    map.set(key, {
      revenue: prev.revenue + Math.max(0, order.total - order.refundedTotal),
      count: prev.count + 1,
    });
  }
  return finalizeBreakdown(map).slice(0, limit);
}

export function buildStatusBreakdown(orders: Order[]): BreakdownItem[] {
  const map = new Map<string, { revenue: number; count: number }>();
  for (const order of orders) {
    const label = STATUS_LABELS[order.status];
    const prev = map.get(label) ?? { revenue: 0, count: 0 };
    map.set(label, {
      revenue: prev.revenue + order.total,
      count: prev.count + 1,
    });
  }
  const totalCount = orders.length;
  return Array.from(map.entries())
    .map(([name, val]) => ({
      name,
      revenue: val.revenue,
      count: val.count,
      sharePct: totalCount > 0 ? (val.count / totalCount) * 100 : 0,
    }))
    .sort((a, b) => b.count - a.count);
}

export function buildHourlySales(orders: Order[]): HourlySalesPoint[] {
  const hours: HourlySalesPoint[] = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    label: toPersianDigits(String(hour).padStart(2, '0')),
    orders: 0,
    revenue: 0,
  }));

  for (const order of orders) {
    if (!isRevenueOrder(order)) continue;
    const date = new Date(order.dateCreated);
    if (Number.isNaN(date.getTime())) continue;
    const h = date.getHours();
    hours[h].orders += 1;
    hours[h].revenue += Math.max(0, order.total - order.refundedTotal);
  }
  return hours;
}

export function buildTopProducts(
  orders: Order[],
  products: Product[],
  limit = 6,
): TopProductStat[] {
  const productMap = new Map(products.map((p) => [p.id, p]));
  const stats = new Map<number, TopProductStat>();

  for (const order of orders) {
    if (!isRevenueOrder(order)) continue;
    for (const item of order.items) {
      const product = productMap.get(item.productId);
      const existing = stats.get(item.productId) ?? {
        productId: item.productId,
        name: item.name,
        category: product?.category ?? item.category,
        unitsSold: 0,
        revenue: 0,
        imageUrl: product?.imageUrl,
      };
      existing.unitsSold += item.quantity;
      existing.revenue += item.total;
      stats.set(item.productId, existing);
    }
  }

  return Array.from(stats.values())
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, limit);
}

export function buildTopCustomers(orders: Order[], limit = 8): {
  customers: TopCustomerStat[];
  repeatRatePct: number;
} {
  const map = new Map<string, TopCustomerStat>();

  for (const order of orders) {
    if (!isRevenueOrder(order)) continue;
    const key = order.customerPhone || order.customerEmail || order.customerName;
    const prev = map.get(key);
    if (!prev) {
      map.set(key, {
        key,
        name: order.customerName,
        city: order.city,
        ordersCount: 1,
        totalSpent: Math.max(0, order.total - order.refundedTotal),
        lastOrderDate: order.dateCreated,
        isRepeat: false,
      });
    } else {
      prev.ordersCount += 1;
      prev.totalSpent += Math.max(0, order.total - order.refundedTotal);
      if (new Date(order.dateCreated) > new Date(prev.lastOrderDate)) {
        prev.lastOrderDate = order.dateCreated;
      }
      prev.isRepeat = true;
    }
  }

  const all = Array.from(map.values());
  const repeatCount = all.filter((c) => c.isRepeat).length;
  const repeatRatePct = all.length > 0 ? (repeatCount / all.length) * 100 : 0;

  return {
    customers: all.sort((a, b) => b.totalSpent - a.totalSpent).slice(0, limit),
    repeatRatePct,
  };
}

export function filterOrders(
  orders: Order[],
  statusFilter: OrderStatus | 'all',
  query: string,
): Order[] {
  const q = query.trim().toLowerCase();
  return orders
    .filter((order) => {
      if (statusFilter !== 'all' && order.status !== statusFilter) {
        return false;
      }
      if (!q) return true;
      const haystack = [
        order.number,
        order.customerName,
        order.customerPhone,
        order.customerEmail,
        order.city,
        ...order.items.map((item) => item.name),
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    })
    .sort((a, b) => new Date(b.dateCreated).getTime() - new Date(a.dateCreated).getTime());
}

export function countOrdersByStatus(orders: Order[]): Record<OrderStatus | 'all', number> {
  const counts: Record<OrderStatus | 'all', number> = {
    all: orders.length,
    pending: 0,
    processing: 0,
    'on-hold': 0,
    completed: 0,
    cancelled: 0,
    refunded: 0,
    failed: 0,
  };
  for (const order of orders) {
    counts[order.status] = (counts[order.status] ?? 0) + 1;
  }
  return counts;
}

function escapeCsvCell(value: string | number): string {
  const str = String(value ?? '');
  // Neutralize spreadsheet formula injection
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function generateOrdersCsv(
  orders: Order[],
  unit: CurrencyUnit = 'toman',
  baseCurrency: StoreCurrencyCode = 'IRT',
): string {
  const fromUnit = currencyCodeToUnit(baseCurrency);
  const unitName = unit === 'rial' ? 'ریال' : 'تومان';
  const headers = [
    'شماره سفارش',
    'تاریخ',
    'مشتری',
    'شماره تماس',
    'شهر',
    'وضعیت',
    `مبلغ کل (${unitName})`,
    `تخفیف (${unitName})`,
    `ارسال (${unitName})`,
    'روش پرداخت',
    'تعداد اقلام',
  ];

  const rows = orders.map((order) => [
    order.number,
    formatJalaliFull(order.dateCreated),
    order.customerName,
    order.customerPhone,
    order.city,
    STATUS_LABELS[order.status],
    Math.round(convertCurrencyAmount(order.total, fromUnit, unit)),
    Math.round(convertCurrencyAmount(order.discountTotal, fromUnit, unit)),
    Math.round(convertCurrencyAmount(order.shippingTotal, fromUnit, unit)),
    order.paymentMethodTitle,
    order.items.reduce((sum, i) => sum + i.quantity, 0),
  ]);

  const lines = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((row) => row.map(escapeCsvCell).join(',')),
  ];
  // UTF-8 BOM for proper Persian rendering in Excel
  return `\uFEFF${lines.join('\r\n')}`;
}

export function generateDailyReportCsv(
  series: DailySalesPoint[],
  unit: CurrencyUnit = 'toman',
  baseCurrency: StoreCurrencyCode = 'IRT',
): string {
  const fromUnit = currencyCodeToUnit(baseCurrency);
  const unitName = unit === 'rial' ? 'ریال' : 'تومان';
  const headers = [
    'تاریخ میلادی',
    'تاریخ شمسی',
    'تعداد سفارش',
    `فروش خالص (${unitName})`,
    `فروش ناخالص (${unitName})`,
    `میانگین سبد (${unitName})`,
    `استرداد (${unitName})`,
  ];

  const rows = series.map((day) => [
    day.dateKey,
    day.label,
    day.orders,
    Math.round(convertCurrencyAmount(day.revenue, fromUnit, unit)),
    Math.round(convertCurrencyAmount(day.grossRevenue, fromUnit, unit)),
    Math.round(convertCurrencyAmount(day.avgOrderValue, fromUnit, unit)),
    Math.round(convertCurrencyAmount(day.refunds, fromUnit, unit)),
  ]);

  const lines = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((row) => row.map(escapeCsvCell).join(',')),
  ];
  return `\uFEFF${lines.join('\r\n')}`;
}

export function validateStoreUrlClient(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return 'لطفاً آدرس وب‌سایت فروشگاه را وارد کنید.';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return 'آدرس سایت باید با https:// یا http:// شروع شود.';
    }
    if (!parsed.hostname || !parsed.hostname.includes('.')) {
      return 'نام دامنه معتبر نیست. مثال: https://myshop.ir';
    }
    return null;
  } catch {
    return 'فرمت آدرس نامعتبر است. مثال: https://myshop.ir';
  }
}
