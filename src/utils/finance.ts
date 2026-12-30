import type {
  CurrencyUnit,
  ExpenseCategory,
  FinanceDailyPoint,
  FinanceDateRangeKey,
  FinanceExpense,
  FinanceMiscIncome,
  FinanceMonthlyPoint,
  FinancePeriodSummary,
  MiscIncomeCategory,
  Order,
  OrderExtraCosts,
  OrderItemCostRecord,
  OrderProfitBreakdown,
  OrderStatus,
  ProductProfitStat,
  StoreCurrencyCode,
} from '../types';
import { convertCurrencyAmount, currencyCodeToUnit } from './currency';
import { formatJalaliShort, getLocalDayKey, toPersianDigits } from './analytics';

export const EXPENSE_CATEGORIES: ExpenseCategory[] = [
  'inventory_purchase',
  'shipping',
  'packaging',
  'advertising',
  'payroll',
  'operating',
  'other',
];

export const EXPENSE_CATEGORY_LABELS: Record<ExpenseCategory, string> = {
  inventory_purchase: 'خرید کالا',
  shipping: 'هزینه حمل‌ونقل',
  packaging: 'بسته‌بندی',
  advertising: 'تبلیغات',
  payroll: 'حقوق و دستمزد',
  operating: 'هزینه‌های جاری',
  other: 'سایر هزینه‌ها',
};

export const MISC_INCOME_CATEGORIES: MiscIncomeCategory[] = [
  'side_income',
  'misc_receipt',
  'adjustment',
];

export const MISC_INCOME_CATEGORY_LABELS: Record<MiscIncomeCategory, string> = {
  side_income: 'درآمد جانبی',
  misc_receipt: 'دریافت متفرقه',
  adjustment: 'اصلاح حساب',
};

export const FINANCE_RANGE_LABELS: Record<FinanceDateRangeKey, string> = {
  today: 'امروز',
  yesterday: 'دیروز',
  '7d': '۷ روز اخیر',
  this_month: 'ماه جاری',
  last_month: 'ماه گذشته',
  custom: 'بازه دلخواه',
};

const REVENUE_EXCLUDED_STATUSES: Set<OrderStatus> = new Set([
  'cancelled',
  'failed',
  'refunded',
  'pending',
]);

export function isFinanceRevenueOrder(order: Order): boolean {
  return !REVENUE_EXCLUDED_STATUSES.has(order.status);
}

/**
 * Convert ISO date string into YYYY-MM-DD in local/store timezone safely.
 */
export function orderDayKey(isoDate: string): string {
  const dt = new Date(isoDate);
  if (Number.isNaN(dt.getTime())) return isoDate.slice(0, 10);
  return getLocalDayKey(dt);
}

function addDaysToKey(dayKey: string, deltaDays: number): string {
  const [y, m, d] = dayKey.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + deltaDays);
  return getLocalDayKey(dt);
}

function getPersianMonthInfo(date: Date): { year: number; month: number; day: number } {
  try {
    const parts = new Intl.DateTimeFormat('en-US-u-ca-persian', {
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
    }).formatToParts(date);
    const num = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
    const y = num('year');
    const m = num('month');
    const d = num('day');
    if (y > 1000 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return { year: y, month: m, day: d };
    }
  } catch {
    // Fallback to Gregorian below.
  }
  return { year: date.getFullYear(), month: date.getMonth() + 1, day: date.getDate() };
}

function formatPersianMonthLabel(date: Date): string {
  try {
    return new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
      year: 'numeric',
      month: 'long',
    }).format(date);
  } catch {
    return new Intl.DateTimeFormat('fa-IR', {
      year: 'numeric',
      month: 'short',
    }).format(date);
  }
}

export interface ResolvedDateWindow {
  dateFrom: string;
  dateTo: string;
  previousFrom: string;
  previousTo: string;
  dayCount: number;
}

/**
 * Resolve exact YYYY-MM-DD range & immediately preceding comparison period of equal length.
 * Supports Jalali `this_month` and `last_month` reliably via Intl Persian calendar.
 */
export function resolveFinanceDateWindow(
  range: FinanceDateRangeKey,
  options?: { todayKey?: string; customFrom?: string; customTo?: string },
): ResolvedDateWindow {
  const todayKey =
    options?.todayKey && /^\d{4}-\d{2}-\d{2}$/.test(options.todayKey)
      ? options.todayKey
      : getLocalDayKey(new Date());

  let dateFrom = todayKey;
  let dateTo = todayKey;

  if (range === 'yesterday') {
    dateFrom = addDaysToKey(todayKey, -1);
    dateTo = dateFrom;
  } else if (range === '7d') {
    dateFrom = addDaysToKey(todayKey, -6);
    dateTo = todayKey;
  } else if (range === 'this_month') {
    const [y, m, d] = todayKey.split('-').map(Number);
    const todayDate = new Date(y, m - 1, d);
    const persian = getPersianMonthInfo(todayDate);
    dateFrom = addDaysToKey(todayKey, -(persian.day - 1));
    dateTo = todayKey;
  } else if (range === 'last_month') {
    const [y, m, d] = todayKey.split('-').map(Number);
    const todayDate = new Date(y, m - 1, d);
    const persian = getPersianMonthInfo(todayDate);
    const lastDayPrevMonthKey = addDaysToKey(todayKey, -persian.day);
    const [py, pm, pd] = lastDayPrevMonthKey.split('-').map(Number);
    const prevPersian = getPersianMonthInfo(new Date(py, pm - 1, pd));
    dateFrom = addDaysToKey(lastDayPrevMonthKey, -(prevPersian.day - 1));
    dateTo = lastDayPrevMonthKey;
  } else if (range === 'custom') {
    const from = options?.customFrom && /^\d{4}-\d{2}-\d{2}$/.test(options.customFrom)
      ? options.customFrom
      : addDaysToKey(todayKey, -29);
    const to = options?.customTo && /^\d{4}-\d{2}-\d{2}$/.test(options.customTo)
      ? options.customTo
      : todayKey;
    if (from <= to) {
      dateFrom = from;
      dateTo = to;
    } else {
      dateFrom = to;
      dateTo = from;
    }
  }

  const [fy, fm, fd] = dateFrom.split('-').map(Number);
  const [ty, tm, td] = dateTo.split('-').map(Number);
  const diffMs = new Date(ty, tm - 1, td).getTime() - new Date(fy, fm - 1, fd).getTime();
  const dayCount = Math.max(1, Math.round(diffMs / 86400000) + 1);
  const previousTo = addDaysToKey(dateFrom, -1);
  const previousFrom = addDaysToKey(previousTo, -(dayCount - 1));

  return { dateFrom, dateTo, previousFrom, previousTo, dayCount };
}

export function buildItemCostLookup(records: OrderItemCostRecord[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const r of records) {
    if (r.unitPurchaseCost === null || !Number.isFinite(r.unitPurchaseCost) || r.unitPurchaseCost < 0) {
      continue;
    }
    if (r.orderItemId !== null && r.orderItemId > 0) {
      map.set(`${r.orderId}:item:${r.orderItemId}`, r.unitPurchaseCost);
    }
    map.set(`${r.orderId}:prod:${r.productId}`, r.unitPurchaseCost);
  }
  return map;
}

export function computeOrderProfit(
  order: Order,
  itemCosts: OrderItemCostRecord[] | Map<string, number>,
  expenses: FinanceExpense[],
  extraCostsMap: Record<number, OrderExtraCosts> = {},
): OrderProfitBreakdown {
  const costMap = itemCosts instanceof Map ? itemCosts : buildItemCostLookup(itemCosts);
  const grossTotal = Math.max(0, order.total);
  const refunded = Math.max(0, order.refundedTotal);
  const shippingCharged = Math.max(0, order.shippingTotal);
  const discount = Math.max(0, order.discountTotal);

  // WooCommerce `order.total` already deducts `discount` and includes `shipping`.
  const netSales = Math.max(0, grossTotal - refunded);
  const productSalesExShipping = Math.max(0, grossTotal - shippingCharged - refunded);

  let knownCogsTotal = 0;
  let missingCostItemsCount = 0;

  if (order.items.length === 0) {
    missingCostItemsCount = 1;
  } else {
    for (const item of order.items) {
      const unitCost = costMap.get(`${order.id}:prod:${item.productId}`);
      if (unitCost === undefined) {
        missingCostItemsCount += 1;
      } else {
        knownCogsTotal += unitCost * Math.max(0, item.quantity);
      }
    }
  }

  const cogsComplete = order.items.length > 0 && missingCostItemsCount === 0;
  const cogsTotal = cogsComplete ? Math.round(knownCogsTotal) : null;

  const linkedExpenses = expenses
    .filter((e) => !e.deletedAt && e.orderId === order.id)
    .reduce((sum, e) => sum + e.amount, 0);

  const extra = extraCostsMap[order.id];
  const opsExtraCosts =
    (extra?.packagingCost ?? 0) + (extra?.shippingCost ?? 0) + (extra?.extraCost ?? 0);

  const totalDirectExtraCosts = linkedExpenses + opsExtraCosts;

  const grossProfit = cogsComplete ? Math.round(productSalesExShipping - knownCogsTotal) : null;
  const netProfitEstimate = cogsComplete
    ? Math.round(netSales - knownCogsTotal - totalDirectExtraCosts)
    : null;
  const marginPct =
    netProfitEstimate !== null && netSales > 0
      ? Math.round((netProfitEstimate / netSales) * 1000) / 10
      : null;

  return {
    orderId: order.id,
    orderNumber: order.number,
    orderDate: order.dateCreated,
    status: order.status,
    customerName: order.customerName,
    grossTotal,
    netSales,
    productSalesExShipping,
    discount,
    shippingCharged,
    refunded,
    knownCogsTotal: Math.round(knownCogsTotal),
    cogsTotal,
    cogsComplete,
    missingCostItemsCount,
    linkedExpenses: Math.round(linkedExpenses),
    opsExtraCosts: Math.round(opsExtraCosts),
    totalDirectExtraCosts: Math.round(totalDirectExtraCosts),
    grossProfit,
    netProfitEstimate,
    marginPct,
  };
}

/**
 * Compute authoritative period financial summary avoiding double-counting:
 * - Misc income is NEVER added into WooCommerce `netSales`.
 * - `inventory_purchase` expenses are tracked separately from `nonInventoryExpenses`
 *   so bulk stock purchases are NOT double-counted against per-order COGS.
 * - Incomplete COGS NEVER reports a misleading definitive `grossProfit`.
 */
export function computeFinancePeriodSummary(params: {
  orders: Order[];
  expenses: FinanceExpense[];
  miscIncome: FinanceMiscIncome[];
  itemCosts: OrderItemCostRecord[];
  extraCostsMap?: Record<number, OrderExtraCosts>;
  dateFrom: string;
  dateTo: string;
  isOwner?: boolean;
}): FinancePeriodSummary {
  const {
    orders,
    expenses,
    miscIncome,
    itemCosts,
    extraCostsMap = {},
    dateFrom,
    dateTo,
    isOwner = true,
  } = params;

  const costMap = buildItemCostLookup(itemCosts);

  const periodExpenses = expenses.filter((e) => {
    if (e.deletedAt) return false;
    if (!isOwner && e.category === 'payroll') return false;
    return e.expenseDate >= dateFrom && e.expenseDate <= dateTo;
  });

  let totalExpenses = 0;
  let inventoryPurchaseTotal = 0;
  let nonInventoryExpenses = 0;
  const expensesByCategory: Partial<Record<ExpenseCategory, number>> = {};

  for (const exp of periodExpenses) {
    totalExpenses += exp.amount;
    if (exp.category === 'inventory_purchase') {
      inventoryPurchaseTotal += exp.amount;
    } else {
      nonInventoryExpenses += exp.amount;
    }
    expensesByCategory[exp.category] = (expensesByCategory[exp.category] ?? 0) + exp.amount;
  }

  const periodMiscIncome = miscIncome.filter(
    (inc) => !inc.deletedAt && inc.incomeDate >= dateFrom && inc.incomeDate <= dateTo,
  );
  const miscIncomeTotal = periodMiscIncome.reduce((sum, inc) => sum + inc.amount, 0);

  const eligibleOrders = orders.filter((order) => {
    if (!isFinanceRevenueOrder(order)) return false;
    const key = orderDayKey(order.dateCreated);
    return key >= dateFrom && key <= dateTo;
  });

  let grossSales = 0;
  let netSales = 0;
  let productSalesExShipping = 0;
  let discountTotal = 0;
  let shippingTotal = 0;
  let refundedTotal = 0;
  let knownCogsTotal = 0;
  let costedNetSales = 0;
  let costedProductSales = 0;
  let costedCogsTotal = 0;
  let opsExtraCostsTotal = 0;
  let cogsCompleteOrderCount = 0;

  for (const order of eligibleOrders) {
    const breakdown = computeOrderProfit(order, costMap, [], extraCostsMap);
    grossSales += breakdown.grossTotal;
    netSales += breakdown.netSales;
    productSalesExShipping += breakdown.productSalesExShipping;
    discountTotal += breakdown.discount;
    shippingTotal += breakdown.shippingCharged;
    refundedTotal += breakdown.refunded;
    knownCogsTotal += breakdown.knownCogsTotal;
    opsExtraCostsTotal += breakdown.opsExtraCosts;

    if (breakdown.cogsComplete && breakdown.cogsTotal !== null) {
      cogsCompleteOrderCount += 1;
      costedNetSales += breakdown.netSales;
      costedProductSales += breakdown.productSalesExShipping;
      costedCogsTotal += breakdown.cogsTotal;
    }
  }

  const orderCount = eligibleOrders.length;
  const isProfitComplete = orderCount === 0 || cogsCompleteOrderCount === orderCount;
  const cogsCoveragePct =
    orderCount > 0 ? Math.round((cogsCompleteOrderCount / orderCount) * 1000) / 10 : 100;
  const avgOrderValue = orderCount > 0 ? Math.round(netSales / orderCount) : 0;

  const grossProfit = isProfitComplete
    ? Math.round(productSalesExShipping - knownCogsTotal)
    : null;
  const estimatedGrossProfit =
    cogsCompleteOrderCount > 0
      ? Math.round(costedProductSales - costedCogsTotal)
      : null;

  const netProfitBase = isProfitComplete
    ? netSales - knownCogsTotal
    : costedNetSales - costedCogsTotal;
  const estimatedNetProfit =
    orderCount === 0 || cogsCompleteOrderCount > 0
      ? Math.round(netProfitBase - nonInventoryExpenses - opsExtraCostsTotal + miscIncomeTotal)
      : null;

  return {
    dateFrom,
    dateTo,
    grossSales: Math.round(grossSales),
    netSales: Math.round(netSales),
    productSalesExShipping: Math.round(productSalesExShipping),
    discountTotal: Math.round(discountTotal),
    shippingTotal: Math.round(shippingTotal),
    refundedTotal: Math.round(refundedTotal),
    miscIncomeTotal: Math.round(miscIncomeTotal),
    totalExpenses: Math.round(totalExpenses),
    inventoryPurchaseTotal: Math.round(inventoryPurchaseTotal),
    nonInventoryExpenses: Math.round(nonInventoryExpenses),
    opsExtraCostsTotal: Math.round(opsExtraCostsTotal),
    cogsTotal: Math.round(knownCogsTotal),
    orderCount,
    cogsCompleteOrderCount,
    cogsCoveragePct,
    isProfitComplete,
    avgOrderValue,
    grossProfit,
    estimatedGrossProfit,
    estimatedNetProfit,
    expensesByCategory,
  };
}

export function computeGrowthPct(current: number | null, previous: number | null): number | null {
  if (current === null || previous === null) return null;
  if (previous === 0) return null;
  return Math.round(((current - previous) / Math.abs(previous)) * 1000) / 10;
}

export function buildFinanceDailySeries(params: {
  orders: Order[];
  expenses: FinanceExpense[];
  miscIncome: FinanceMiscIncome[];
  itemCosts: OrderItemCostRecord[];
  extraCostsMap?: Record<number, OrderExtraCosts>;
  dateFrom: string;
  dateTo: string;
  isOwner?: boolean;
}): FinanceDailyPoint[] {
  const { orders, expenses, miscIncome, itemCosts, extraCostsMap = {}, dateFrom, dateTo, isOwner = true } = params;
  const costMap = buildItemCostLookup(itemCosts);

  const map = new Map<string, FinanceDailyPoint & { costedSales: number; costedCogs: number; opsExtra: number }>();
  let cursor = dateFrom;
  let guard = 0;
  while (cursor <= dateTo && guard < 400) {
    const [y, m, d] = cursor.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    map.set(cursor, {
      dateKey: cursor,
      label: formatJalaliShort(dt.toISOString()),
      netSales: 0,
      expenses: 0,
      nonInventoryExpenses: 0,
      miscIncome: 0,
      cogs: 0,
      orders: 0,
      cogsCompleteOrders: 0,
      profitEstimate: null,
      costedSales: 0,
      costedCogs: 0,
      opsExtra: 0,
    });
    cursor = addDaysToKey(cursor, 1);
    guard += 1;
  }

  for (const order of orders) {
    if (!isFinanceRevenueOrder(order)) continue;
    const key = orderDayKey(order.dateCreated);
    const bucket = map.get(key);
    if (!bucket) continue;
    const bd = computeOrderProfit(order, costMap, [], extraCostsMap);
    bucket.orders += 1;
    bucket.netSales += bd.netSales;
    bucket.cogs += bd.knownCogsTotal;
    bucket.opsExtra += bd.opsExtraCosts;
    if (bd.cogsComplete && bd.cogsTotal !== null) {
      bucket.cogsCompleteOrders += 1;
      bucket.costedSales += bd.netSales;
      bucket.costedCogs += bd.cogsTotal;
    }
  }

  for (const exp of expenses) {
    if (exp.deletedAt) continue;
    if (!isOwner && exp.category === 'payroll') continue;
    const bucket = map.get(exp.expenseDate);
    if (!bucket) continue;
    bucket.expenses += exp.amount;
    if (exp.category !== 'inventory_purchase') {
      bucket.nonInventoryExpenses += exp.amount;
    }
  }

  for (const inc of miscIncome) {
    if (inc.deletedAt) continue;
    const bucket = map.get(inc.incomeDate);
    if (!bucket) continue;
    bucket.miscIncome += inc.amount;
  }

  return Array.from(map.values()).map((b) => {
    const canEstimate = b.orders === 0 || b.cogsCompleteOrders > 0;
    const profitEstimate = canEstimate
      ? Math.round(b.costedSales - b.costedCogs - b.nonInventoryExpenses - b.opsExtra + b.miscIncome)
      : null;
    return {
      dateKey: b.dateKey,
      label: b.label,
      netSales: Math.round(b.netSales),
      expenses: Math.round(b.expenses),
      nonInventoryExpenses: Math.round(b.nonInventoryExpenses),
      miscIncome: Math.round(b.miscIncome),
      cogs: Math.round(b.cogs),
      orders: b.orders,
      cogsCompleteOrders: b.cogsCompleteOrders,
      profitEstimate,
    };
  });
}

export function buildFinanceMonthlySeries(params: {
  orders: Order[];
  expenses: FinanceExpense[];
  miscIncome: FinanceMiscIncome[];
  itemCosts: OrderItemCostRecord[];
  extraCostsMap?: Record<number, OrderExtraCosts>;
  isOwner?: boolean;
}): FinanceMonthlyPoint[] {
  const { orders, expenses, miscIncome, itemCosts, extraCostsMap = {}, isOwner = true } = params;
  const costMap = buildItemCostLookup(itemCosts);

  const buckets = new Map<
    string,
    FinanceMonthlyPoint & { costedSales: number; costedCogs: number; nonInvExp: number; opsExtra: number }
  >();

  const ensureBucket = (dayKey: string) => {
    const [y, m, d] = dayKey.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    const p = getPersianMonthInfo(dt);
    const monthKey = `${p.year}-${String(p.month).padStart(2, '0')}`;
    let bucket = buckets.get(monthKey);
    if (!bucket) {
      bucket = {
        monthKey,
        label: formatPersianMonthLabel(dt),
        netSales: 0,
        expenses: 0,
        miscIncome: 0,
        cogs: 0,
        orders: 0,
        cogsCompleteOrders: 0,
        profitEstimate: null,
        costedSales: 0,
        costedCogs: 0,
        nonInvExp: 0,
        opsExtra: 0,
      };
      buckets.set(monthKey, bucket);
    }
    return bucket;
  };

  for (const order of orders) {
    if (!isFinanceRevenueOrder(order)) continue;
    const b = ensureBucket(orderDayKey(order.dateCreated));
    const bd = computeOrderProfit(order, costMap, [], extraCostsMap);
    b.orders += 1;
    b.netSales += bd.netSales;
    b.cogs += bd.knownCogsTotal;
    b.opsExtra += bd.opsExtraCosts;
    if (bd.cogsComplete && bd.cogsTotal !== null) {
      b.cogsCompleteOrders += 1;
      b.costedSales += bd.netSales;
      b.costedCogs += bd.cogsTotal;
    }
  }

  for (const exp of expenses) {
    if (exp.deletedAt) continue;
    if (!isOwner && exp.category === 'payroll') continue;
    const b = ensureBucket(exp.expenseDate);
    b.expenses += exp.amount;
    if (exp.category !== 'inventory_purchase') {
      b.nonInvExp += exp.amount;
    }
  }

  for (const inc of miscIncome) {
    if (inc.deletedAt) continue;
    const b = ensureBucket(inc.incomeDate);
    b.miscIncome += inc.amount;
  }

  return Array.from(buckets.values())
    .sort((a, b) => a.monthKey.localeCompare(b.monthKey))
    .map((b) => ({
      monthKey: b.monthKey,
      label: b.label,
      netSales: Math.round(b.netSales),
      expenses: Math.round(b.expenses),
      miscIncome: Math.round(b.miscIncome),
      cogs: Math.round(b.cogs),
      orders: b.orders,
      cogsCompleteOrders: b.cogsCompleteOrders,
      profitEstimate:
        b.orders === 0 || b.cogsCompleteOrders > 0
          ? Math.round(b.costedSales - b.costedCogs - b.nonInvExp - b.opsExtra + b.miscIncome)
          : null,
    }));
}

export function buildProductProfitStats(
  orders: Order[],
  itemCosts: OrderItemCostRecord[],
  dateFrom?: string,
  dateTo?: string,
): ProductProfitStat[] {
  const costMap = buildItemCostLookup(itemCosts);
  const byProd = new Map<number, ProductProfitStat>();

  for (const order of orders) {
    if (!isFinanceRevenueOrder(order)) continue;
    if (dateFrom && dateTo) {
      const k = orderDayKey(order.dateCreated);
      if (k < dateFrom || k > dateTo) continue;
    }
    for (const item of order.items) {
      let stat = byProd.get(item.productId);
      if (!stat) {
        stat = {
          productId: item.productId,
          name: item.name,
          category: item.category,
          unitsSold: 0,
          revenue: 0,
          knownCogs: 0,
          costedUnits: 0,
          missingCostUnits: 0,
          cogsComplete: true,
          grossProfit: null,
          marginPct: null,
        };
        byProd.set(item.productId, stat);
      }
      stat.unitsSold += item.quantity;
      stat.revenue += item.total;
      const unitCost = costMap.get(`${order.id}:prod:${item.productId}`);
      if (unitCost === undefined) {
        stat.missingCostUnits += item.quantity;
        stat.cogsComplete = false;
      } else {
        stat.costedUnits += item.quantity;
        stat.knownCogs += unitCost * item.quantity;
      }
    }
  }

  return Array.from(byProd.values()).map((s) => {
    const grossProfit = s.cogsComplete ? Math.round(s.revenue - s.knownCogs) : null;
    const marginPct =
      grossProfit !== null && s.revenue > 0
        ? Math.round((grossProfit / s.revenue) * 1000) / 10
        : null;
    return {
      ...s,
      revenue: Math.round(s.revenue),
      knownCogs: Math.round(s.knownCogs),
      grossProfit,
      marginPct,
    };
  });
}

function escapeCsvCell(value: string | number | null | undefined): string {
  let str = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function toDisplayAmount(amount: number | null, unit: CurrencyUnit, base: StoreCurrencyCode): string {
  if (amount === null || !Number.isFinite(amount)) return '';
  return String(Math.round(convertCurrencyAmount(amount, currencyCodeToUnit(base), unit)));
}

export function generateFinanceDailyCsv(
  rows: FinanceDailyPoint[],
  unit: CurrencyUnit = 'toman',
  base: StoreCurrencyCode = 'IRT',
): string {
  const unitLabel = unit === 'rial' ? 'ریال' : 'تومان';
  const header = [
    'تاریخ',
    'تعداد سفارش',
    'سفارش با بهای تمام‌شده کامل',
    `فروش خالص (${unitLabel})`,
    `بهای تمام‌شده (${unitLabel})`,
    `هزینه‌ها (${unitLabel})`,
    `درآمد متفرقه (${unitLabel})`,
    `سود تخمینی (${unitLabel})`,
  ];
  const lines = rows.map((r) => [
    r.dateKey,
    r.orders,
    r.cogsCompleteOrders,
    toDisplayAmount(r.netSales, unit, base),
    toDisplayAmount(r.cogs, unit, base),
    toDisplayAmount(r.expenses, unit, base),
    toDisplayAmount(r.miscIncome, unit, base),
    toDisplayAmount(r.profitEstimate, unit, base),
  ]);
  return '\uFEFF' + [header, ...lines].map((row) => row.map(escapeCsvCell).join(',')).join('\r\n');
}

export function generateFinanceExpensesCsv(
  rows: FinanceExpense[],
  unit: CurrencyUnit = 'toman',
  base: StoreCurrencyCode = 'IRT',
): string {
  const unitLabel = unit === 'rial' ? 'ریال' : 'تومان';
  const header = ['تاریخ', 'عنوان', 'دسته‌بندی', `مبلغ (${unitLabel})`, 'شماره فاکتور/پیگیری', 'شناسه سفارش', 'ثبت‌کننده', 'وضعیت', 'توضیحات'];
  const lines = rows.map((e) => [
    e.expenseDate,
    e.title,
    EXPENSE_CATEGORY_LABELS[e.category] ?? e.category,
    toDisplayAmount(e.amount, unit, base),
    e.referenceCode,
    e.orderId ?? '',
    e.createdByName,
    e.deletedAt ? 'حذف‌شده' : 'فعال',
    e.notes,
  ]);
  return '\uFEFF' + [header, ...lines].map((row) => row.map(escapeCsvCell).join(',')).join('\r\n');
}

export function generateOrderProfitCsv(
  rows: OrderProfitBreakdown[],
  unit: CurrencyUnit = 'toman',
  base: StoreCurrencyCode = 'IRT',
): string {
  const unitLabel = unit === 'rial' ? 'ریال' : 'تومان';
  const header = [
    'شماره سفارش',
    'مشتری',
    `فروش خالص (${unitLabel})`,
    `تخفیف (${unitLabel})`,
    `ارسال (${unitLabel})`,
    `بهای کالاها (${unitLabel})`,
    'وضعیت بهای تمام‌شده',
    `هزینه‌های جانبی (${unitLabel})`,
    `سود ناخالص (${unitLabel})`,
    `سود خالص تخمینی (${unitLabel})`,
    'حاشیه سود (%)',
  ];
  const lines = rows.map((r) => [
    r.orderNumber,
    r.customerName,
    toDisplayAmount(r.netSales, unit, base),
    toDisplayAmount(r.discount, unit, base),
    toDisplayAmount(r.shippingCharged, unit, base),
    toDisplayAmount(r.cogsComplete ? r.cogsTotal : null, unit, base),
    r.cogsComplete ? 'کامل' : 'ناقص',
    toDisplayAmount(r.totalDirectExtraCosts, unit, base),
    toDisplayAmount(r.grossProfit, unit, base),
    toDisplayAmount(r.netProfitEstimate, unit, base),
    r.marginPct !== null ? `${toPersianDigits(r.marginPct)}%` : 'ناقص',
  ]);
  return '\uFEFF' + [header, ...lines].map((row) => row.map(escapeCsvCell).join(',')).join('\r\n');
}
