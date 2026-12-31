import type {
  InventoryDailyPoint,
  InventoryIssue,
  InventoryIssueStatus,
  InventoryIssueType,
  InventoryMovement,
  InventoryMovementDirection,
  InventoryMovementType,
  InventoryOverviewSummary,
  InventoryReconciliationRow,
  Order,
  OrderOpStatus,
  Product,
  PurchaseInvoice,
} from '../types';
import { formatJalaliShort, getLocalDayKey } from './analytics';

export const INVENTORY_MOVEMENT_TYPES: InventoryMovementType[] = [
  'purchase_in',
  'order_out',
  'waste_out',
  'adjustment_in',
  'adjustment_out',
  'return_in',
  'purchase_reversal',
];

export const INVENTORY_MOVEMENT_TYPE_LABELS: Record<InventoryMovementType, string> = {
  purchase_in: 'ورود کالا از خرید',
  order_out: 'خروج بابت سفارش مشتری',
  waste_out: 'خروج بابت ضایعات و خرابی',
  adjustment_in: 'اصلاح افزایشی داخلی',
  adjustment_out: 'اصلاح کاهشی داخلی',
  return_in: 'برگشت کالا به انبار',
  purchase_reversal: 'برگشت رسید خرید (لغو)',
};

export const INVENTORY_MOVEMENT_TYPE_STYLES: Record<InventoryMovementType, string> = {
  purchase_in: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800',
  return_in: 'bg-teal-50 text-teal-700 border-teal-200 dark:bg-teal-950/50 dark:text-teal-300 dark:border-teal-800',
  adjustment_in: 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-800',
  order_out: 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/50 dark:text-indigo-300 dark:border-indigo-800',
  waste_out: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800',
  adjustment_out: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800',
  purchase_reversal: 'bg-slate-100 text-slate-700 border-slate-300 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
};

export const INVENTORY_ISSUE_TYPES: InventoryIssueType[] = [
  'damaged',
  'expired',
  'shortage',
  'count_mismatch',
  'entry_error',
  'other',
];

export const INVENTORY_ISSUE_TYPE_LABELS: Record<InventoryIssueType, string> = {
  damaged: 'کالای آسیب‌دیده',
  expired: 'کالای منقضی‌شده',
  shortage: 'کسری کالا',
  count_mismatch: 'مغایرت شمارش فیزیکی',
  entry_error: 'اشتباه در ثبت ورود/خروج',
  other: 'سایر موارد',
};

export const INVENTORY_ISSUE_STATUSES: InventoryIssueStatus[] = [
  'open',
  'investigating',
  'resolved',
  'dismissed',
];

export const INVENTORY_ISSUE_STATUS_LABELS: Record<InventoryIssueStatus, string> = {
  open: 'ثبت‌شده',
  investigating: 'در حال بررسی',
  resolved: 'رسیدگی و بسته',
  dismissed: 'رد شده',
};

export const INVENTORY_ISSUE_STATUS_STYLES: Record<InventoryIssueStatus, string> = {
  open: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800',
  investigating: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800',
  resolved: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800',
  dismissed: 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700',
};

export function directionForMovementType(type: InventoryMovementType): InventoryMovementDirection {
  if (type === 'purchase_in' || type === 'return_in' || type === 'adjustment_in') {
    return 'in';
  }
  return 'out';
}

export function roundQty(val: number): number {
  return Math.round(val * 1000) / 1000;
}

/**
 * Compute internal stock per WooCommerce product ID purely from the immutable ledger.
 * Note: Reversed originals AND their corrective reversal entries are both summed,
 * cancelling mathematically to zero while preserving full audit history.
 */
export function computeInternalStockMap(movements: InventoryMovement[]): Map<number, number> {
  const map = new Map<number, number>();
  for (const m of movements) {
    if (m.wcProductId === null || m.wcProductId <= 0) continue;
    const prev = map.get(m.wcProductId) ?? 0;
    const delta = m.direction === 'in' ? m.quantity : -m.quantity;
    map.set(m.wcProductId, roundQty(prev + delta));
  }
  return map;
}

export function isPurchaseReceived(purchaseId: number, movements: InventoryMovement[]): boolean {
  return movements.some(
    (m) =>
      m.referenceType === 'purchase' &&
      m.referenceId === purchaseId &&
      m.movementType === 'purchase_in' &&
      m.status === 'posted',
  );
}

export function getPurchaseReceivedCount(purchase: PurchaseInvoice, movements: InventoryMovement[]): number {
  const matched = movements.filter(
    (m) =>
      m.referenceType === 'purchase' &&
      m.referenceId === purchase.id &&
      m.movementType === 'purchase_in' &&
      m.status === 'posted',
  );
  return matched.length;
}

export function canDispatchOrderStatus(opStatus: OrderOpStatus | string | undefined): boolean {
  if (!opStatus) return false;
  return opStatus !== 'new' && opStatus !== 'cancelled';
}

export function getOrderDispatchedProductIds(
  orderId: number,
  movements: InventoryMovement[],
): Set<number> {
  const set = new Set<number>();
  for (const m of movements) {
    if (
      m.referenceType === 'order' &&
      m.referenceId === orderId &&
      m.movementType === 'order_out' &&
      m.status === 'posted' &&
      m.wcProductId !== null
    ) {
      set.add(m.wcProductId);
    }
  }
  return set;
}

export function buildPurchaseReceiptMovements(params: {
  purchase: PurchaseInvoice;
  existingMovements: InventoryMovement[];
  nextIdStart: number;
  actorId: number;
  actorName: string;
  movementDateIso?: string;
  notes?: string;
}): { created: InventoryMovement[]; skippedCount: number } {
  const { purchase, existingMovements, actorId, actorName } = params;
  if (purchase.status !== 'confirmed' && purchase.status !== 'paid') {
    return { created: [], skippedCount: purchase.items.length };
  }
  const nowIso = params.movementDateIso || new Date().toISOString();
  const dayKey = getLocalDayKey(new Date(nowIso));
  const invCode = purchase.invoiceNumber || `#${purchase.id}`;

  const existingKeys = new Set(
    existingMovements
      .filter((m) => m.referenceType === 'purchase' && m.referenceId === purchase.id && m.movementType === 'purchase_in')
      .map((m) => `${m.wcProductId ?? 'custom'}:${m.productName}:${m.quantity}`),
  );

  let nextId = params.nextIdStart;
  const created: InventoryMovement[] = [];
  let skippedCount = 0;

  for (const it of purchase.items) {
    const key = `${it.wcProductId ?? 'custom'}:${it.productName}:${it.quantity}`;
    if (existingKeys.has(key)) {
      skippedCount++;
      continue;
    }
    if (it.quantity <= 0) continue;
    existingKeys.add(key);
    created.push({
      id: nextId++,
      wcProductId: it.wcProductId,
      productName: it.productName,
      sku: it.sku,
      movementType: 'purchase_in',
      direction: 'in',
      quantity: roundQty(it.quantity),
      movementDate: nowIso,
      movementDay: dayKey,
      referenceType: 'purchase',
      referenceId: purchase.id,
      referenceCode: invCode,
      reversesMovementId: null,
      status: 'posted',
      notes: params.notes?.trim() || `رسید ورود داخلی از فاکتور خرید ${invCode}`,
      version: 1,
      createdBy: actorId,
      createdByName: actorName,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
  }

  return { created, skippedCount };
}

export function buildPurchaseReversalMovements(params: {
  purchaseId: number;
  existingMovements: InventoryMovement[];
  nextIdStart: number;
  actorId: number;
  actorName: string;
  reason: string;
  nowIso?: string;
}): { updatedOriginals: InventoryMovement[]; reversals: InventoryMovement[] } {
  const nowIso = params.nowIso || new Date().toISOString();
  const dayKey = getLocalDayKey(new Date(nowIso));
  let nextId = params.nextIdStart;
  const updatedOriginals: InventoryMovement[] = [];
  const reversals: InventoryMovement[] = [];

  for (const m of params.existingMovements) {
    if (
      m.referenceType === 'purchase' &&
      m.referenceId === params.purchaseId &&
      m.movementType === 'purchase_in' &&
      m.status === 'posted'
    ) {
      reversals.push({
        id: nextId++,
        wcProductId: m.wcProductId,
        productName: m.productName,
        sku: m.sku,
        movementType: 'purchase_reversal',
        direction: 'out',
        quantity: m.quantity,
        movementDate: nowIso,
        movementDay: dayKey,
        referenceType: 'purchase',
        referenceId: params.purchaseId,
        referenceCode: m.referenceCode || `#${params.purchaseId}`,
        reversesMovementId: m.id,
        status: 'posted',
        notes: `برگشت رسید ورود بابت لغو فاکتور خرید — ${params.reason}`,
        version: 1,
        createdBy: params.actorId,
        createdByName: params.actorName,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
      updatedOriginals.push({
        ...m,
        status: 'reversed',
        version: m.version + 1,
        updatedAt: nowIso,
      });
    }
  }
  return { updatedOriginals, reversals };
}

export function buildOrderDispatchMovements(params: {
  order: Order;
  opStatus: OrderOpStatus;
  existingMovements: InventoryMovement[];
  products: Product[];
  nextIdStart: number;
  actorId: number;
  actorName: string;
  movementDateIso?: string;
  notes?: string;
}): { created: InventoryMovement[]; skippedCount: number; blockedReason?: string } {
  if (!canDispatchOrderStatus(params.opStatus)) {
    return {
      created: [],
      skippedCount: params.order.items.length,
      blockedReason:
        'ثبت خروج انبار برای سفارش‌های «جدید» یا «لغوشده» مجاز نیست. ابتدا مرحله عملیات سفارش را به بررسی یا آماده‌سازی تغییر دهید.',
    };
  }
  const nowIso = params.movementDateIso || new Date().toISOString();
  const dayKey = getLocalDayKey(new Date(nowIso));
  const alreadyDispatched = getOrderDispatchedProductIds(params.order.id, params.existingMovements);
  const skuById = new Map(params.products.map((p) => [p.id, p.sku]));
  let nextId = params.nextIdStart;
  const created: InventoryMovement[] = [];
  let skippedCount = 0;

  for (const item of params.order.items) {
    if (item.productId <= 0 || item.quantity <= 0) continue;
    if (alreadyDispatched.has(item.productId)) {
      skippedCount++;
      continue;
    }
    alreadyDispatched.add(item.productId);
    created.push({
      id: nextId++,
      wcProductId: item.productId,
      productName: item.name,
      sku: skuById.get(item.productId) ?? '',
      movementType: 'order_out',
      direction: 'out',
      quantity: roundQty(item.quantity),
      movementDate: nowIso,
      movementDay: dayKey,
      referenceType: 'order',
      referenceId: params.order.id,
      referenceCode: `#${params.order.number}`,
      reversesMovementId: null,
      status: 'posted',
      notes: params.notes?.trim() || `خروج کالا از انبار داخلی بابت سفارش #${params.order.number}`,
      version: 1,
      createdBy: params.actorId,
      createdByName: params.actorName,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
  }

  return { created, skippedCount };
}

export function buildSingleMovementReversal(params: {
  original: InventoryMovement;
  nextId: number;
  actorId: number;
  actorName: string;
  reason: string;
  nowIso?: string;
}): { updatedOriginal: InventoryMovement; reversal: InventoryMovement } {
  const { original } = params;
  const nowIso = params.nowIso || new Date().toISOString();
  const dayKey = getLocalDayKey(new Date(nowIso));
  const revDirection: InventoryMovementDirection = original.direction === 'in' ? 'out' : 'in';
  const revType: InventoryMovementType =
    original.movementType === 'purchase_in'
      ? 'purchase_reversal'
      : original.direction === 'in'
        ? 'adjustment_out'
        : 'adjustment_in';

  return {
    updatedOriginal: {
      ...original,
      status: 'reversed',
      version: original.version + 1,
      updatedAt: nowIso,
    },
    reversal: {
      id: params.nextId,
      wcProductId: original.wcProductId,
      productName: original.productName,
      sku: original.sku,
      movementType: revType,
      direction: revDirection,
      quantity: original.quantity,
      movementDate: nowIso,
      movementDay: dayKey,
      referenceType: 'correction',
      referenceId: original.id,
      referenceCode: `REV-${original.id}${original.referenceCode ? ` / ${original.referenceCode}` : ''}`,
      reversesMovementId: original.id,
      status: 'posted',
      notes: `اصلاح/برگشت گردش #${original.id} — دلیل: ${params.reason}`,
      version: 1,
      createdBy: params.actorId,
      createdByName: params.actorName,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  };
}

export function buildReconciliationRows(params: {
  products: Product[];
  movements: InventoryMovement[];
  issues: InventoryIssue[];
  orders: Order[];
  dateFrom?: string;
  dateTo?: string;
}): InventoryReconciliationRow[] {
  const { products, movements, issues, orders, dateFrom, dateTo } = params;
  const stats = new Map<
    number,
    { internal: number; inQty: number; outQty: number; waste: number; lastAt: string | null }
  >();
  for (const m of movements) {
    if (m.wcProductId === null || m.wcProductId <= 0) continue;
    const cur = stats.get(m.wcProductId) ?? {
      internal: 0,
      inQty: 0,
      outQty: 0,
      waste: 0,
      lastAt: null,
    };
    const delta = m.direction === 'in' ? m.quantity : -m.quantity;
    cur.internal = roundQty(cur.internal + delta);
    if (m.status === 'posted') {
      if (m.direction === 'in') cur.inQty = roundQty(cur.inQty + m.quantity);
      else cur.outQty = roundQty(cur.outQty + m.quantity);
      if (m.movementType === 'waste_out') cur.waste = roundQty(cur.waste + m.quantity);
    }
    if (!cur.lastAt || m.movementDate > cur.lastAt) cur.lastAt = m.movementDate;
    stats.set(m.wcProductId, cur);
  }

  const issueCounts = new Map<number, number>();
  for (const iss of issues) {
    if (iss.wcProductId === null) continue;
    issueCounts.set(iss.wcProductId, (issueCounts.get(iss.wcProductId) ?? 0) + 1);
  }

  const salesByPid = new Map<number, number>();
  for (const o of orders) {
    if (o.status === 'cancelled' || o.status === 'failed' || o.status === 'refunded') continue;
    const day = getLocalDayKey(new Date(o.dateCreated));
    if (dateFrom && day < dateFrom) continue;
    if (dateTo && day > dateTo) continue;
    for (const it of o.items) {
      salesByPid.set(it.productId, roundQty((salesByPid.get(it.productId) ?? 0) + it.quantity));
    }
  }

  return products.map((p) => {
    const st = stats.get(p.id);
    const internalStock = st?.internal ?? 0;
    const wcStock = p.stockQuantity;
    const variance = wcStock !== null ? roundQty(internalStock - wcStock) : null;
    return {
      wcProductId: p.id,
      productName: p.name,
      sku: p.sku,
      category: p.category,
      internalStock,
      wcStock,
      variance,
      totalIn: st?.inQty ?? 0,
      totalOut: st?.outQty ?? 0,
      wasteQty: st?.waste ?? 0,
      issueCount: issueCounts.get(p.id) ?? 0,
      lastMovementAt: st?.lastAt ?? null,
      salesUnitsInWindow: salesByPid.get(p.id) ?? 0,
      hasMovement: Boolean(st && (st.inQty > 0 || st.outQty > 0 || st.lastAt !== null)),
    };
  });
}

export function computeInventoryOverviewSummary(
  movements: InventoryMovement[],
  issues: InventoryIssue[],
  reconRows: InventoryReconciliationRow[],
  slowMovingThreshold = 3,
): InventoryOverviewSummary {
  let totalInQty = 0;
  let totalOutQty = 0;
  let totalWasteQty = 0;
  let totalReturnQty = 0;

  for (const m of movements) {
    if (m.status !== 'posted') continue;
    if (m.direction === 'in') totalInQty = roundQty(totalInQty + m.quantity);
    else totalOutQty = roundQty(totalOutQty + m.quantity);
    if (m.movementType === 'waste_out') totalWasteQty = roundQty(totalWasteQty + m.quantity);
    if (m.movementType === 'return_in') totalReturnQty = roundQty(totalReturnQty + m.quantity);
  }

  const discrepancyCount = reconRows.filter((r) => r.variance !== null && Math.abs(r.variance) > 0.001).length;
  const openIssueCount = issues.filter((i) => i.status === 'open' || i.status === 'investigating').length;
  const zeroMovementCount = reconRows.filter((r) => !r.hasMovement).length;
  const slowMovingCount = reconRows.filter(
    (r) => r.salesUnitsInWindow > 0 && r.salesUnitsInWindow <= slowMovingThreshold,
  ).length;

  return {
    totalInQty,
    totalOutQty,
    totalWasteQty,
    totalReturnQty,
    discrepancyCount,
    openIssueCount,
    zeroMovementCount,
    slowMovingCount,
    totalMovementsCount: movements.length,
  };
}

export function buildInventoryDailySeries(
  movements: InventoryMovement[],
  dateFrom?: string,
  dateTo?: string,
): InventoryDailyPoint[] {
  const buckets = new Map<string, InventoryDailyPoint>();
  for (const m of movements) {
    if (m.status !== 'posted') continue;
    if (dateFrom && m.movementDay < dateFrom) continue;
    if (dateTo && m.movementDay > dateTo) continue;
    const cur = buckets.get(m.movementDay) ?? {
      dateKey: m.movementDay,
      label: formatJalaliShort(m.movementDay),
      inQty: 0,
      outQty: 0,
      wasteQty: 0,
      netQty: 0,
      movementCount: 0,
    };
    if (m.direction === 'in') cur.inQty = roundQty(cur.inQty + m.quantity);
    else cur.outQty = roundQty(cur.outQty + m.quantity);
    if (m.movementType === 'waste_out') cur.wasteQty = roundQty(cur.wasteQty + m.quantity);
    cur.netQty = roundQty(cur.inQty - cur.outQty);
    cur.movementCount += 1;
    buckets.set(m.movementDay, cur);
  }
  return Array.from(buckets.values()).sort((a, b) => a.dateKey.localeCompare(b.dateKey));
}

function csvSafeCell(value: string | number | null | undefined): string {
  const str = value === null || value === undefined ? '' : String(value);
  const trimmedStart = str.replace(/^\s+/, '');
  const neutralized = /^[=+\-@\t\r]/.test(trimmedStart) ? `'${str}` : str;
  const escaped = neutralized.replace(/"/g, '""');
  return `"${escaped}"`;
}

export function generateMovementsCsv(movements: InventoryMovement[]): string {
  const header = [
    'شناسه',
    'تاریخ',
    'کد محصول',
    'نام محصول',
    'SKU',
    'نوع گردش',
    'جهت',
    'تعداد',
    'مرجع',
    'وضعیت',
    'ثبت‌کننده',
    'توضیحات',
  ].map(csvSafeCell);

  const lines = movements.map((m) =>
    [
      m.id,
      m.movementDay,
      m.wcProductId ?? '',
      m.productName,
      m.sku,
      INVENTORY_MOVEMENT_TYPE_LABELS[m.movementType],
      m.direction === 'in' ? 'ورود' : 'خروج',
      m.quantity,
      m.referenceCode,
      m.status === 'posted' ? 'ثبت‌شده' : 'اصلاح/برگشت‌خورده',
      m.createdByName,
      m.notes,
    ]
      .map(csvSafeCell)
      .join(','),
  );
  return `\uFEFF${[header.join(','), ...lines].join('\r\n')}`;
}

export function generateReconciliationCsv(rows: InventoryReconciliationRow[]): string {
  const header = [
    'شناسه محصول',
    'نام محصول',
    'SKU',
    'دسته‌بندی',
    'موجودی داخلی',
    'موجودی ووکامرس',
    'اختلاف (داخلی - ووکامرس)',
    'کل ورود',
    'کل خروج',
    'ضایعات',
    'موارد گزارش‌شده',
    'فروش دوره',
    'آخرین گردش',
  ].map(csvSafeCell);

  const lines = rows.map((r) =>
    [
      r.wcProductId,
      r.productName,
      r.sku,
      r.category,
      r.internalStock,
      r.wcStock === null ? 'نامشخص' : r.wcStock,
      r.variance === null ? 'نامشخص' : r.variance,
      r.totalIn,
      r.totalOut,
      r.wasteQty,
      r.issueCount,
      r.salesUnitsInWindow,
      r.lastMovementAt ? r.lastMovementAt.slice(0, 10) : 'بدون گردش',
    ]
      .map(csvSafeCell)
      .join(','),
  );
  return `\uFEFF${[header.join(','), ...lines].join('\r\n')}`;
}

export function generateInventoryIssuesCsv(issues: InventoryIssue[]): string {
  const header = [
    'شناسه',
    'محصول',
    'SKU',
    'نوع مشکل',
    'تعداد',
    'وضعیت',
    'ثبت‌کننده',
    'تاریخ گزارش',
    'توضیحات',
    'نتیجه رسیدگی',
  ].map(csvSafeCell);

  const lines = issues.map((i) =>
    [
      i.id,
      i.productName,
      i.sku,
      INVENTORY_ISSUE_TYPE_LABELS[i.issueType],
      i.quantity,
      INVENTORY_ISSUE_STATUS_LABELS[i.status],
      i.createdByName,
      i.reportedAt.slice(0, 10),
      i.description,
      i.resolutionNote,
    ]
      .map(csvSafeCell)
      .join(','),
  );
  return `\uFEFF${[header.join(','), ...lines].join('\r\n')}`;
}
