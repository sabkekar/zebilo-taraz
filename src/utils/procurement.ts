import type {
  CurrencyUnit,
  FinanceExpense,
  Order,
  OrderItemCostRecord,
  ProcurementReportSummary,
  ProductPurchaseHistoryEntry,
  ProductPurchaseSummary,
  PurchaseInvoice,
  PurchaseItem,
  PurchaseItemInput,
  PurchaseStatus,
  StoreCurrencyCode,
  Supplier,
  SupplierDebtSummary,
  SupplierPayment,
  SupplierPaymentMethod,
} from '../types';
import { convertCurrencyAmount, currencyCodeToUnit } from './currency';

export const PURCHASE_STATUS_ORDER: PurchaseStatus[] = ['draft', 'confirmed', 'paid', 'cancelled'];

export const PURCHASE_STATUS_LABELS: Record<PurchaseStatus, string> = {
  draft: 'پیش‌نویس',
  confirmed: 'ثبت‌شده (بدهکار)',
  paid: 'تسویه‌شده',
  cancelled: 'لغوشده',
};

export const PURCHASE_STATUS_STYLES: Record<PurchaseStatus, string> = {
  draft: 'bg-slate-100 text-slate-700 border-slate-200',
  confirmed: 'bg-amber-50 text-amber-800 border-amber-200',
  paid: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  cancelled: 'bg-rose-50 text-rose-700 border-rose-200',
};

export const SUPPLIER_PAYMENT_METHODS: SupplierPaymentMethod[] = [
  'card_to_card',
  'bank_transfer',
  'cash',
  'check',
  'pos',
  'other',
];

export const SUPPLIER_PAYMENT_METHOD_LABELS: Record<SupplierPaymentMethod, string> = {
  card_to_card: 'کارت‌به‌کارت',
  bank_transfer: 'پایا / ساتنا / واریز بانکی',
  cash: 'نقدی',
  check: 'چک صیادی',
  pos: 'کارت‌خوان',
  other: 'سایر روش‌ها',
};

export interface CalculatedInvoiceResult {
  items: PurchaseItem[];
  subtotal: number;
  discountTotal: number;
  shippingCost: number;
  otherCosts: number;
  grandTotal: number;
}

function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

function round3(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 1000) / 1000;
}

/**
 * Pure landed-cost allocation engine mirroring WordPress `taraz_proc_calculate_invoice_totals`.
 * - Invoice-level discount, shipping, and other costs are distributed proportionally
 *   by each line's net value (`qty * unitPrice - lineDiscount`).
 * - Rounding remainder is absorbed into the last line so allocated totals reconcile exactly.
 */
export function calculatePurchaseInvoiceTotals(
  rawItems: PurchaseItemInput[],
  invoiceDiscount = 0,
  shippingCost = 0,
  otherCosts = 0,
  purchaseId = 0,
): CalculatedInvoiceResult {
  const cleanItems: Array<PurchaseItem & { grossLine: number }> = [];
  let subtotal = 0;
  let lineSum = 0;

  rawItems.forEach((entry, idx) => {
    const productName = String(entry.productName ?? '').trim();
    const quantity = Number(entry.quantity);
    const unitPrice = Number(entry.unitPrice);
    if (!productName || !Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(unitPrice) || unitPrice < 0) {
      return;
    }
    const grossLine = round2(quantity * unitPrice);
    const rawDisc = Number(entry.discountAmount ?? 0);
    const discountAmount = round2(Math.min(Math.max(0, Number.isFinite(rawDisc) ? rawDisc : 0), grossLine));
    const lineTotal = round2(Math.max(0, grossLine - discountAmount));

    cleanItems.push({
      id: idx + 1,
      purchaseId,
      wcProductId:
        typeof entry.wcProductId === 'number' && Number.isInteger(entry.wcProductId) && entry.wcProductId > 0
          ? entry.wcProductId
          : null,
      productName: productName.slice(0, 255),
      sku: String(entry.sku ?? '').trim().slice(0, 100),
      quantity: round3(quantity),
      unitPrice: round2(unitPrice),
      discountAmount,
      lineTotal,
      allocatedShipping: 0,
      allocatedOtherCosts: 0,
      landedUnitCost: 0,
      grossLine,
    });
    subtotal += grossLine;
    lineSum += lineTotal;
  });

  const safeInvDisc = Math.max(0, Math.min(Number.isFinite(invoiceDiscount) ? invoiceDiscount : 0, lineSum));
  const safeShip = Math.max(0, Number.isFinite(shippingCost) ? shippingCost : 0);
  const safeOther = Math.max(0, Number.isFinite(otherCosts) ? otherCosts : 0);

  const lineDiscTotal = Math.max(0, subtotal - lineSum);
  const discountTotal = round2(lineDiscTotal + safeInvDisc);
  const grandTotal = round2(Math.max(0, lineSum - safeInvDisc + safeShip + safeOther));

  if (cleanItems.length > 0) {
    const totalWeight = lineSum > 0 ? lineSum : 0;
    const lastIdx = cleanItems.length - 1;
    let accShip = 0;
    let accOther = 0;
    let accInvDisc = 0;

    for (let i = 0; i < cleanItems.length; i++) {
      const item = cleanItems[i];
      const weight = totalWeight > 0 ? item.lineTotal / totalWeight : 1 / cleanItems.length;
      let allocShip: number;
      let allocOther: number;
      let allocDisc: number;

      if (i === lastIdx) {
        allocShip = round2(safeShip - accShip);
        allocOther = round2(safeOther - accOther);
        allocDisc = round2(safeInvDisc - accInvDisc);
      } else {
        allocShip = round2(safeShip * weight);
        allocOther = round2(safeOther * weight);
        allocDisc = round2(safeInvDisc * weight);
        accShip += allocShip;
        accOther += allocOther;
        accInvDisc += allocDisc;
      }

      const effectiveLine = Math.max(0, item.lineTotal - allocDisc + allocShip + allocOther);
      item.allocatedShipping = allocShip;
      item.allocatedOtherCosts = allocOther;
      item.landedUnitCost = round2(effectiveLine / item.quantity);
    }
  }

  return {
    items: cleanItems.map(({ grossLine: _g, ...rest }) => rest),
    subtotal: round2(subtotal),
    discountTotal,
    shippingCost: round2(safeShip),
    otherCosts: round2(safeOther),
    grandTotal,
  };
}

/**
 * Recompute invoice paidAmount, balanceDue, and `confirmed <-> paid` status
 * strictly from non-deleted `SupplierPayment` rows.
 */
export function recalculatePurchasePaymentState(
  purchase: PurchaseInvoice,
  payments: SupplierPayment[],
): PurchaseInvoice {
  const paidAmount = round2(
    payments
      .filter((p) => !p.deletedAt && p.purchaseId === purchase.id)
      .reduce((sum, p) => sum + Math.max(0, p.amount), 0),
  );
  const balanceDue = round2(Math.max(0, purchase.grandTotal - paidAmount));
  let status = purchase.status;
  if (status === 'confirmed' && purchase.grandTotal > 0 && balanceDue <= 0.01) {
    status = 'paid';
  } else if (status === 'paid' && balanceDue > 0.01) {
    status = 'confirmed';
  }
  return { ...purchase, paidAmount, balanceDue, status };
}

/**
 * Sync a single linked `inventory_purchase` expense row in Stage 3 `FinanceExpense[]`
 * without ever touching operating expenses or turning supplier payments into expenses.
 */
export function syncPurchaseLinkedExpense(
  expenses: FinanceExpense[],
  purchase: PurchaseInvoice,
  actorName: string,
  actorId: number,
  nowIso = new Date().toISOString(),
): { expenses: FinanceExpense[]; linkedExpenseId: number | null } {
  const shouldPost =
    (purchase.status === 'confirmed' || purchase.status === 'paid') &&
    !purchase.deletedAt &&
    purchase.grandTotal > 0;

  const existingIdx = purchase.linkedExpenseId
    ? expenses.findIndex((e) => e.id === purchase.linkedExpenseId)
    : expenses.findIndex(
        (e) =>
          e.category === 'inventory_purchase' &&
          e.referenceCode === (purchase.invoiceNumber || `PO-${purchase.id}`),
      );

  if (!shouldPost) {
    if (existingIdx >= 0 && !expenses[existingIdx].deletedAt) {
      const next = [...expenses];
      next[existingIdx] = {
        ...next[existingIdx],
        deletedAt: nowIso,
        updatedBy: actorId,
        updatedAt: nowIso,
        version: next[existingIdx].version + 1,
      };
      return { expenses: next, linkedExpenseId: next[existingIdx].id };
    }
    return { expenses, linkedExpenseId: existingIdx >= 0 ? expenses[existingIdx].id : purchase.linkedExpenseId };
  }

  const invLabel = purchase.invoiceNumber.trim() || `#${purchase.id}`;
  const title = `فاکتور خرید ${invLabel}${purchase.supplierName ? ` — ${purchase.supplierName}` : ''}`;
  const notes = 'ثبت‌شده خودکار از ماژول خرید و تأمین کالا (جدا از هزینه‌های عملیاتی).';

  if (existingIdx >= 0) {
    const next = [...expenses];
    next[existingIdx] = {
      ...next[existingIdx],
      title,
      amount: purchase.grandTotal,
      currency: purchase.currency,
      expenseDate: purchase.purchaseDate,
      category: 'inventory_purchase',
      referenceCode: invLabel,
      notes,
      deletedAt: null,
      updatedBy: actorId,
      updatedAt: nowIso,
      version: next[existingIdx].version + 1,
    };
    return { expenses: next, linkedExpenseId: next[existingIdx].id };
  }

  const maxId = expenses.reduce((max, e) => Math.max(max, e.id), 500);
  const newExpense: FinanceExpense = {
    id: maxId + 1,
    title,
    amount: purchase.grandTotal,
    currency: purchase.currency,
    expenseDate: purchase.purchaseDate,
    category: 'inventory_purchase',
    orderId: null,
    referenceCode: invLabel,
    notes,
    version: 1,
    createdBy: actorId,
    createdByName: actorName,
    updatedBy: null,
    deletedAt: null,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  return { expenses: [newExpense, ...expenses], linkedExpenseId: newExpense.id };
}

/**
 * Derive authoritative supplier stats strictly from non-deleted confirmed/paid invoices.
 */
export function enrichSuppliersWithStats(
  suppliers: Supplier[],
  purchases: PurchaseInvoice[],
): Supplier[] {
  const bySupplier = new Map<number, { count: number; total: number; paid: number; due: number }>();
  for (const p of purchases) {
    if (p.deletedAt || (p.status !== 'confirmed' && p.status !== 'paid')) continue;
    const prev = bySupplier.get(p.supplierId) ?? { count: 0, total: 0, paid: 0, due: 0 };
    prev.count += 1;
    prev.total += p.grandTotal;
    prev.paid += p.paidAmount;
    prev.due += p.balanceDue;
    bySupplier.set(p.supplierId, prev);
  }
  return suppliers.map((s) => {
    const st = bySupplier.get(s.id);
    return {
      ...s,
      invoiceCount: st?.count ?? 0,
      totalPurchased: round2(st?.total ?? 0),
      totalPaid: round2(st?.paid ?? 0),
      totalBalanceDue: round2(st?.due ?? 0),
    };
  });
}

export function computeProcurementSummary(
  purchases: PurchaseInvoice[],
  suppliers: Supplier[],
  dateFrom?: string,
  dateTo?: string,
): ProcurementReportSummary {
  const inRange = purchases.filter((p) => {
    if (p.deletedAt) return false;
    if (dateFrom && p.purchaseDate < dateFrom) return false;
    if (dateTo && p.purchaseDate > dateTo) return false;
    return true;
  });

  let totalPurchases = 0;
  let totalPaid = 0;
  let totalBalanceDue = 0;
  let totalShippingCosts = 0;
  let totalOtherCosts = 0;
  let totalDiscounts = 0;
  let draftCount = 0;
  let confirmedCount = 0;
  let paidCount = 0;
  let cancelledCount = 0;
  let unsettledInvoiceCount = 0;

  for (const p of inRange) {
    if (p.status === 'draft') draftCount += 1;
    else if (p.status === 'confirmed') confirmedCount += 1;
    else if (p.status === 'paid') paidCount += 1;
    else if (p.status === 'cancelled') cancelledCount += 1;

    if (p.status === 'confirmed' || p.status === 'paid') {
      totalPurchases += p.grandTotal;
      totalPaid += p.paidAmount;
      totalBalanceDue += p.balanceDue;
      totalShippingCosts += p.shippingCost;
      totalOtherCosts += p.otherCosts;
      totalDiscounts += p.discountTotal;
      if (p.balanceDue > 0.01) unsettledInvoiceCount += 1;
    }
  }

  return {
    totalPurchases: round2(totalPurchases),
    totalPaid: round2(totalPaid),
    totalBalanceDue: round2(totalBalanceDue),
    totalShippingCosts: round2(totalShippingCosts),
    totalOtherCosts: round2(totalOtherCosts),
    totalDiscounts: round2(totalDiscounts),
    invoiceCount: inRange.length,
    draftCount,
    confirmedCount,
    paidCount,
    cancelledCount,
    unsettledInvoiceCount,
    activeSupplierCount: suppliers.filter((s) => s.isActive).length,
  };
}

export function buildSupplierDebtSummaries(
  purchases: PurchaseInvoice[],
  dateFrom?: string,
  dateTo?: string,
): SupplierDebtSummary[] {
  const map = new Map<number, SupplierDebtSummary>();
  for (const p of purchases) {
    if (p.deletedAt || (p.status !== 'confirmed' && p.status !== 'paid')) continue;
    if (dateFrom && p.purchaseDate < dateFrom) continue;
    if (dateTo && p.purchaseDate > dateTo) continue;
    let row = map.get(p.supplierId);
    if (!row) {
      row = {
        supplierId: p.supplierId,
        supplierName: p.supplierName || `تأمین‌کننده #${p.supplierId}`,
        invoiceCount: 0,
        unpaidInvoiceCount: 0,
        totalPurchased: 0,
        totalPaid: 0,
        totalBalanceDue: 0,
        lastPurchaseDate: null,
      };
      map.set(p.supplierId, row);
    }
    row.invoiceCount += 1;
    row.totalPurchased += p.grandTotal;
    row.totalPaid += p.paidAmount;
    row.totalBalanceDue += p.balanceDue;
    if (p.balanceDue > 0.01) row.unpaidInvoiceCount += 1;
    if (!row.lastPurchaseDate || p.purchaseDate > row.lastPurchaseDate) {
      row.lastPurchaseDate = p.purchaseDate;
    }
  }
  return Array.from(map.values())
    .map((r) => ({
      ...r,
      totalPurchased: round2(r.totalPurchased),
      totalPaid: round2(r.totalPaid),
      totalBalanceDue: round2(r.totalBalanceDue),
    }))
    .sort((a, b) => b.totalBalanceDue - a.totalBalanceDue || b.totalPurchased - a.totalPurchased);
}

export function buildProductPurchaseHistory(
  purchases: PurchaseInvoice[],
  dateFrom?: string,
  dateTo?: string,
): ProductPurchaseHistoryEntry[] {
  const rows: ProductPurchaseHistoryEntry[] = [];
  for (const p of purchases) {
    if (p.deletedAt || (p.status !== 'confirmed' && p.status !== 'paid')) continue;
    if (dateFrom && p.purchaseDate < dateFrom) continue;
    if (dateTo && p.purchaseDate > dateTo) continue;
    for (const item of p.items) {
      rows.push({
        purchaseId: p.id,
        invoiceNumber: p.invoiceNumber,
        purchaseDate: p.purchaseDate,
        supplierId: p.supplierId,
        supplierName: p.supplierName,
        wcProductId: item.wcProductId,
        productName: item.productName,
        sku: item.sku,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        landedUnitCost: item.landedUnitCost,
      });
    }
  }
  return rows.sort(
    (a, b) => b.purchaseDate.localeCompare(a.purchaseDate) || b.purchaseId - a.purchaseId,
  );
}

export function buildProductPurchaseSummaries(
  history: ProductPurchaseHistoryEntry[],
): ProductPurchaseSummary[] {
  const grouped = new Map<string, ProductPurchaseHistoryEntry[]>();
  for (const h of history) {
    const key = h.wcProductId ? `wc:${h.wcProductId}` : `name:${h.productName.trim().toLowerCase()}`;
    const list = grouped.get(key) ?? [];
    list.push(h);
    grouped.set(key, list);
  }

  const summaries: ProductPurchaseSummary[] = [];
  for (const [key, list] of grouped.entries()) {
    const sorted = [...list].sort(
      (a, b) => b.purchaseDate.localeCompare(a.purchaseDate) || b.purchaseId - a.purchaseId,
    );
    const latest = sorted[0];
    const previous = sorted.length > 1 ? sorted[1] : null;
    const totalQuantity = round3(sorted.reduce((s, x) => s + x.quantity, 0));
    const totalSpend = round2(sorted.reduce((s, x) => s + x.quantity * x.landedUnitCost, 0));
    const landedValues = sorted.map((x) => x.landedUnitCost);
    const minLandedCost = Math.min(...landedValues);
    const maxLandedCost = Math.max(...landedValues);
    const avgLandedCost = totalQuantity > 0 ? round2(totalSpend / totalQuantity) : latest.landedUnitCost;
    const priceChangePct =
      previous && previous.landedUnitCost > 0
        ? Math.round(((latest.landedUnitCost - previous.landedUnitCost) / previous.landedUnitCost) * 1000) / 10
        : null;
    const uniqueInvoices = new Set(sorted.map((x) => x.purchaseId));

    summaries.push({
      key,
      wcProductId: latest.wcProductId,
      productName: latest.productName,
      sku: latest.sku,
      totalQuantity,
      totalSpend,
      invoiceCount: uniqueInvoices.size,
      latestUnitPrice: latest.unitPrice,
      latestLandedCost: latest.landedUnitCost,
      previousLandedCost: previous ? previous.landedUnitCost : null,
      priceChangePct,
      minLandedCost,
      maxLandedCost,
      avgLandedCost,
      lastPurchaseDate: latest.purchaseDate,
      lastSupplierName: latest.supplierName,
    });
  }

  return summaries.sort((a, b) => b.totalSpend - a.totalSpend);
}

/**
 * Latest landed unit cost per WooCommerce product ID from confirmed/paid purchases.
 */
export function getLatestLandedCostMap(purchases: PurchaseInvoice[]): Map<number, number> {
  const sorted = [...purchases]
    .filter((p) => !p.deletedAt && (p.status === 'confirmed' || p.status === 'paid'))
    .sort((a, b) => b.purchaseDate.localeCompare(a.purchaseDate) || b.id - a.id);

  const map = new Map<number, number>();
  for (const p of sorted) {
    for (const item of p.items) {
      if (item.wcProductId && item.landedUnitCost > 0 && !map.has(item.wcProductId)) {
        map.set(item.wcProductId, item.landedUnitCost);
      }
    }
  }
  return map;
}

/**
 * Safe one-click sync for preview/demo mode mirroring WP `taraz_proc_rest_apply_costs_to_orders`.
 * Fills ONLY missing `unitPurchaseCost` entries in `OrderItemCostRecord[]`, never overwriting
 * existing manual or prior cost records, and never touching WooCommerce prices or stock.
 */
export function applyLatestPurchaseCostsToOrderCosts(
  orders: Order[],
  existingCosts: OrderItemCostRecord[],
  purchases: PurchaseInvoice[],
  currency: StoreCurrencyCode = 'IRT',
  nowIso = new Date().toISOString(),
): { nextCosts: OrderItemCostRecord[]; updatedCount: number } {
  const latestMap = getLatestLandedCostMap(purchases);
  if (latestMap.size === 0) {
    return { nextCosts: existingCosts, updatedCount: 0 };
  }

  const nextCosts = existingCosts.map((c) => ({ ...c }));
  const indexByKey = new Map<string, number>();
  nextCosts.forEach((c, idx) => {
    indexByKey.set(`${c.orderId}:${c.productId}`, idx);
  });

  let updatedCount = 0;
  let nextId = nextCosts.reduce((max, c) => Math.max(max, c.id ?? 0), 10000) + 1;

  for (const order of orders) {
    for (const item of order.items) {
      const landed = latestMap.get(item.productId);
      if (landed === undefined) continue;
      const key = `${order.id}:${item.productId}`;
      const existingIdx = indexByKey.get(key);
      if (existingIdx !== undefined) {
        if (nextCosts[existingIdx].unitPurchaseCost !== null) {
          continue; // Preserve manual overrides.
        }
        nextCosts[existingIdx] = {
          ...nextCosts[existingIdx],
          unitPurchaseCost: landed,
          source: 'purchase_invoice',
          updatedAt: nowIso,
        };
        updatedCount += 1;
      } else {
        const record: OrderItemCostRecord = {
          id: nextId++,
          orderId: order.id,
          productId: item.productId,
          orderItemId: null,
          unitPurchaseCost: landed,
          quantity: Math.max(1, item.quantity),
          currency,
          source: 'purchase_invoice',
          updatedAt: nowIso,
        };
        indexByKey.set(key, nextCosts.length);
        nextCosts.push(record);
        updatedCount += 1;
      }
    }
  }

  return { nextCosts, updatedCount };
}

/**
 * Count how many order line items currently lack purchase costs but have a landed cost available.
 */
export function countFillableMissingOrderItems(
  orders: Order[],
  existingCosts: OrderItemCostRecord[],
  purchases: PurchaseInvoice[],
): number {
  const latestMap = getLatestLandedCostMap(purchases);
  if (latestMap.size === 0) return 0;
  const known = new Set<string>();
  for (const c of existingCosts) {
    if (c.unitPurchaseCost !== null && Number.isFinite(c.unitPurchaseCost) && c.unitPurchaseCost >= 0) {
      known.add(`${c.orderId}:${c.productId}`);
    }
  }
  let count = 0;
  for (const order of orders) {
    for (const item of order.items) {
      if (latestMap.has(item.productId) && !known.has(`${order.id}:${item.productId}`)) {
        count += 1;
      }
    }
  }
  return count;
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

export function generatePurchasesCsv(
  purchases: PurchaseInvoice[],
  unit: CurrencyUnit = 'toman',
  base: StoreCurrencyCode = 'IRT',
): string {
  const unitLabel = unit === 'rial' ? 'ریال' : 'تومان';
  const header = [
    'شماره فاکتور',
    'تاریخ خرید',
    'تأمین‌کننده',
    'وضعیت',
    'تعداد اقلام',
    `جمع کالاها (${unitLabel})`,
    `تخفیف (${unitLabel})`,
    `حمل‌ونقل (${unitLabel})`,
    `سایر هزینه‌ها (${unitLabel})`,
    `مبلغ نهایی (${unitLabel})`,
    `پرداخت‌شده (${unitLabel})`,
    `مانده بدهی (${unitLabel})`,
    'توضیحات',
  ];
  const lines = purchases.map((p) => [
    p.invoiceNumber || `#${p.id}`,
    p.purchaseDate,
    p.supplierName,
    PURCHASE_STATUS_LABELS[p.status] ?? p.status,
    p.items.length,
    toDisplayAmount(p.subtotal, unit, base),
    toDisplayAmount(p.discountTotal, unit, base),
    toDisplayAmount(p.shippingCost, unit, base),
    toDisplayAmount(p.otherCosts, unit, base),
    toDisplayAmount(p.grandTotal, unit, base),
    toDisplayAmount(p.paidAmount, unit, base),
    toDisplayAmount(p.balanceDue, unit, base),
    p.notes,
  ]);
  return '\uFEFF' + [header, ...lines].map((row) => row.map(escapeCsvCell).join(',')).join('\r\n');
}

export function generateProductCostReportCsv(
  rows: ProductPurchaseSummary[],
  unit: CurrencyUnit = 'toman',
  base: StoreCurrencyCode = 'IRT',
): string {
  const unitLabel = unit === 'rial' ? 'ریال' : 'تومان';
  const header = [
    'نام کالا',
    'کد کالا',
    'شناسه ووکامرس',
    'مجموع تعداد خرید',
    `جمع مبلغ خرید (${unitLabel})`,
    `آخرین قیمت فاکتور (${unitLabel})`,
    `آخرین بهای تمام‌شده (${unitLabel})`,
    `میانگین بهای تمام‌شده (${unitLabel})`,
    'درصد تغییر قیمت',
    'آخرین تاریخ خرید',
    'آخرین تأمین‌کننده',
  ];
  const lines = rows.map((r) => [
    r.productName,
    r.sku,
    r.wcProductId ?? 'جدید/غیرمتصل',
    r.totalQuantity,
    toDisplayAmount(r.totalSpend, unit, base),
    toDisplayAmount(r.latestUnitPrice, unit, base),
    toDisplayAmount(r.latestLandedCost, unit, base),
    toDisplayAmount(r.avgLandedCost, unit, base),
    r.priceChangePct !== null ? `${r.priceChangePct}%` : '',
    r.lastPurchaseDate,
    r.lastSupplierName,
  ]);
  return '\uFEFF' + [header, ...lines].map((row) => row.map(escapeCsvCell).join(',')).join('\r\n');
}

export function generateSupplierDebtCsv(
  rows: SupplierDebtSummary[],
  unit: CurrencyUnit = 'toman',
  base: StoreCurrencyCode = 'IRT',
): string {
  const unitLabel = unit === 'rial' ? 'ریال' : 'تومان';
  const header = [
    'تأمین‌کننده',
    'تعداد فاکتور',
    'فاکتورهای تسویه‌نشده',
    `مجموع خرید (${unitLabel})`,
    `مجموع پرداختی (${unitLabel})`,
    `مانده بدهی (${unitLabel})`,
    'آخرین تاریخ خرید',
  ];
  const lines = rows.map((r) => [
    r.supplierName,
    r.invoiceCount,
    r.unpaidInvoiceCount,
    toDisplayAmount(r.totalPurchased, unit, base),
    toDisplayAmount(r.totalPaid, unit, base),
    toDisplayAmount(r.totalBalanceDue, unit, base),
    r.lastPurchaseDate ?? '',
  ]);
  return '\uFEFF' + [header, ...lines].map((row) => row.map(escapeCsvCell).join(',')).join('\r\n');
}
