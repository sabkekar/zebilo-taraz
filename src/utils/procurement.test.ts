import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyLatestPurchaseCostsToOrderCosts,
  buildProductPurchaseHistory,
  buildProductPurchaseSummaries,
  buildSupplierDebtSummaries,
  calculatePurchaseInvoiceTotals,
  computeProcurementSummary,
  generateProductCostReportCsv,
  generatePurchasesCsv,
  generateSupplierDebtCsv,
  recalculatePurchasePaymentState,
  syncPurchaseLinkedExpense,
} from './procurement';
import { computeFinancePeriodSummary } from './finance';
import type { FinanceExpense, Order, OrderItemCostRecord, PurchaseInvoice, SupplierPayment } from '../types';

test('calculatePurchaseInvoiceTotals allocates discount, shipping, and other costs proportionally with exact remainder reconciliation', () => {
  const result = calculatePurchaseInvoiceTotals(
    [
      { wcProductId: 101, productName: 'اسپرسوساز', quantity: 2, unitPrice: 100_000, discountAmount: 20_000 },
      { wcProductId: 102, productName: 'آسیاب', quantity: 3, unitPrice: 40_000, discountAmount: 0 },
      { wcProductId: null, productName: 'پیمانه جدید', quantity: 1, unitPrice: 100_000, discountAmount: 0 },
    ],
    40_000, // invoice discount
    100_000, // shipping
    17_000, // other costs (deliberately odd for remainder testing)
    42,
  );

  // Line net values: 180k, 120k, 100k => sum = 400k
  assert.equal(result.subtotal, 420_000);
  assert.equal(result.discountTotal, 60_000); // 20k line + 40k invoice
  assert.equal(result.grandTotal, 400_000 - 40_000 + 100_000 + 17_000);

  // Exact allocation reconciliation
  const sumShip = result.items.reduce((s, x) => s + x.allocatedShipping, 0);
  const sumOther = result.items.reduce((s, x) => s + x.allocatedOtherCosts, 0);
  assert.equal(Math.round(sumShip * 100) / 100, 100_000);
  assert.equal(Math.round(sumOther * 100) / 100, 17_000);

  // Total landed cost across lines should match grandTotal within rounding cent
  const totalLanded = result.items.reduce((s, x) => s + x.landedUnitCost * x.quantity, 0);
  assert.ok(Math.abs(totalLanded - result.grandTotal) <= 0.05, `Expected ${totalLanded} ~= ${result.grandTotal}`);
  assert.equal(result.items[2].wcProductId, null);
});

test('recalculatePurchasePaymentState handles partial installments and confirmed <-> paid transitions', () => {
  const base: PurchaseInvoice = {
    id: 1,
    supplierId: 10,
    supplierName: 'تأمین‌کننده تست',
    invoiceNumber: 'PO-1',
    purchaseDate: '2026-05-01',
    status: 'confirmed',
    subtotal: 1_000_000,
    discountTotal: 0,
    shippingCost: 0,
    otherCosts: 0,
    grandTotal: 1_000_000,
    paidAmount: 0,
    balanceDue: 1_000_000,
    currency: 'IRT',
    notes: '',
    linkedExpenseId: null,
    deletedAt: null,
    version: 1,
    createdBy: 1,
    createdByName: 'مالک',
    items: [],
    createdAt: '2026-05-01T00:00:00Z',
    updatedAt: '2026-05-01T00:00:00Z',
  };

  const p1: SupplierPayment = {
    id: 1,
    purchaseId: 1,
    supplierId: 10,
    supplierName: 'تأمین‌کننده تست',
    invoiceNumber: 'PO-1',
    amount: 400_000,
    paymentDate: '2026-05-01',
    paymentMethod: 'card_to_card',
    referenceCode: 'REF-1',
    notes: '',
    deletedAt: null,
    version: 1,
    createdBy: 1,
    createdByName: 'مالک',
    createdAt: '2026-05-01T00:00:00Z',
  };

  const afterPartial = recalculatePurchasePaymentState(base, [p1]);
  assert.equal(afterPartial.paidAmount, 400_000);
  assert.equal(afterPartial.balanceDue, 600_000);
  assert.equal(afterPartial.status, 'confirmed');

  const p2: SupplierPayment = { ...p1, id: 2, amount: 600_000, referenceCode: 'REF-2' };
  const afterFull = recalculatePurchasePaymentState(afterPartial, [p1, p2]);
  assert.equal(afterFull.paidAmount, 1_000_000);
  assert.equal(afterFull.balanceDue, 0);
  assert.equal(afterFull.status, 'paid');

  // Soft-deleting second payment reverts status back to confirmed and restores balance due
  const afterDelete = recalculatePurchasePaymentState(afterFull, [
    p1,
    { ...p2, deletedAt: '2026-05-02T00:00:00Z' },
  ]);
  assert.equal(afterDelete.paidAmount, 400_000);
  assert.equal(afterDelete.balanceDue, 600_000);
  assert.equal(afterDelete.status, 'confirmed');
});

test('syncPurchaseLinkedExpense isolates inventory purchases from Stage 3 operating expenses with zero double-counting', () => {
  const purchase: PurchaseInvoice = {
    id: 50,
    supplierId: 2,
    supplierName: 'آوا',
    invoiceNumber: 'AVA-50',
    purchaseDate: '2026-05-10',
    status: 'confirmed',
    subtotal: 2_000_000,
    discountTotal: 0,
    shippingCost: 100_000,
    otherCosts: 0,
    grandTotal: 2_100_000,
    paidAmount: 500_000,
    balanceDue: 1_600_000,
    currency: 'IRT',
    notes: '',
    linkedExpenseId: null,
    deletedAt: null,
    version: 1,
    createdBy: 1,
    createdByName: 'مالک',
    items: [],
    createdAt: '2026-05-10T00:00:00Z',
    updatedAt: '2026-05-10T00:00:00Z',
  };

  const opExpense: FinanceExpense = {
    id: 10,
    title: 'تبلیغات',
    amount: 300_000,
    currency: 'IRT',
    expenseDate: '2026-05-10',
    category: 'advertising',
    orderId: null,
    referenceCode: '',
    notes: '',
    version: 1,
    createdBy: 1,
    createdByName: 'مالک',
    updatedBy: null,
    deletedAt: null,
    createdAt: '2026-05-10T00:00:00Z',
    updatedAt: '2026-05-10T00:00:00Z',
  };

  const synced = syncPurchaseLinkedExpense([opExpense], purchase, 'مالک', 1);
  assert.equal(synced.expenses.length, 2);
  assert.ok(synced.linkedExpenseId !== null);

  const summary = computeFinancePeriodSummary({
    orders: [],
    expenses: synced.expenses,
    miscIncome: [],
    itemCosts: [],
    dateFrom: '2026-05-01',
    dateTo: '2026-05-31',
    isOwner: true,
  });

  // Inventory purchase stays strictly isolated from operating expenses
  assert.equal(summary.inventoryPurchaseTotal, 2_100_000);
  assert.equal(summary.nonInventoryExpenses, 300_000);
  assert.equal(summary.estimatedNetProfit, -300_000);

  // Cancelling invoice soft-deletes the linked expense
  const cancelled = syncPurchaseLinkedExpense(
    synced.expenses,
    { ...purchase, linkedExpenseId: synced.linkedExpenseId, status: 'cancelled' },
    'مالک',
    1,
  );
  const cancelledRow = cancelled.expenses.find((e) => e.id === synced.linkedExpenseId);
  assert.ok(cancelledRow?.deletedAt !== null);
});

test('applyLatestPurchaseCostsToOrderCosts fills ONLY missing costs and preserves manual overrides', () => {
  const orders: Order[] = [
    {
      id: 901,
      number: '901',
      status: 'completed',
      dateCreated: '2026-05-10T10:00:00Z',
      total: 1_000_000,
      shippingTotal: 0,
      discountTotal: 0,
      refundedTotal: 0,
      paymentMethodTitle: 'آنلاین',
      customerName: 'مشتری',
      customerEmail: '',
      customerPhone: '',
      city: 'تهران',
      address: '',
      customerId: 1,
      items: [
        { productId: 101, name: 'کالا ۱', category: '', quantity: 2, price: 300_000, total: 600_000 },
        { productId: 102, name: 'کالا ۲', category: '', quantity: 1, price: 400_000, total: 400_000 },
      ],
      notes: [],
    },
  ];

  const existingCosts: OrderItemCostRecord[] = [
    {
      id: 1,
      orderId: 901,
      productId: 101,
      orderItemId: null,
      unitPurchaseCost: 150_000, // manual override MUST be preserved
      quantity: 2,
      currency: 'IRT',
      source: 'manual',
      updatedAt: '2026-05-10T00:00:00Z',
    },
  ];

  const olderPurchase: PurchaseInvoice = {
    id: 1,
    supplierId: 1,
    supplierName: 'A',
    invoiceNumber: 'PO-1',
    purchaseDate: '2026-05-01',
    status: 'paid',
    subtotal: 0,
    discountTotal: 0,
    shippingCost: 0,
    otherCosts: 0,
    grandTotal: 0,
    paidAmount: 0,
    balanceDue: 0,
    currency: 'IRT',
    notes: '',
    linkedExpenseId: null,
    deletedAt: null,
    version: 1,
    createdBy: 1,
    createdByName: '',
    items: [
      { id: 1, purchaseId: 1, wcProductId: 101, productName: 'کالا ۱', sku: '', quantity: 1, unitPrice: 190_000, discountAmount: 0, lineTotal: 190_000, allocatedShipping: 0, allocatedOtherCosts: 0, landedUnitCost: 195_000 },
      { id: 2, purchaseId: 1, wcProductId: 102, productName: 'کالا ۲', sku: '', quantity: 1, unitPrice: 200_000, discountAmount: 0, lineTotal: 200_000, allocatedShipping: 0, allocatedOtherCosts: 0, landedUnitCost: 210_000 },
    ],
    createdAt: '',
    updatedAt: '',
  };

  const newerPurchase: PurchaseInvoice = {
    ...olderPurchase,
    id: 2,
    purchaseDate: '2026-05-09',
    items: [
      { id: 3, purchaseId: 2, wcProductId: 102, productName: 'کالا ۲', sku: '', quantity: 1, unitPrice: 230_000, discountAmount: 0, lineTotal: 230_000, allocatedShipping: 0, allocatedOtherCosts: 0, landedUnitCost: 240_000 },
    ],
  };

  const result = applyLatestPurchaseCostsToOrderCosts(orders, existingCosts, [olderPurchase, newerPurchase]);
  assert.equal(result.updatedCount, 1);
  const manual = result.nextCosts.find((c) => c.productId === 101);
  const filled = result.nextCosts.find((c) => c.productId === 102);
  assert.equal(manual?.unitPurchaseCost, 150_000);
  assert.equal(manual?.source, 'manual');
  assert.equal(filled?.unitPurchaseCost, 240_000);
  assert.equal(filled?.source, 'purchase_invoice');
});

test('procurement summaries, price change comparisons, and UTF-8 BOM CSV exports neutralize formula injection', () => {
  const older: PurchaseInvoice = {
    id: 1,
    supplierId: 1,
    supplierName: '=SUM(A1)',
    invoiceNumber: '+PO-1',
    purchaseDate: '2026-05-01',
    status: 'paid',
    subtotal: 200_000,
    discountTotal: 0,
    shippingCost: 10_000,
    otherCosts: 0,
    grandTotal: 210_000,
    paidAmount: 210_000,
    balanceDue: 0,
    currency: 'IRT',
    notes: '',
    linkedExpenseId: null,
    deletedAt: null,
    version: 1,
    createdBy: 1,
    createdByName: '',
    items: [
      { id: 1, purchaseId: 1, wcProductId: 101, productName: 'کالا', sku: 'S1', quantity: 2, unitPrice: 100_000, discountAmount: 0, lineTotal: 200_000, allocatedShipping: 10_000, allocatedOtherCosts: 0, landedUnitCost: 105_000 },
    ],
    createdAt: '',
    updatedAt: '',
  };
  const newer: PurchaseInvoice = {
    ...older,
    id: 2,
    invoiceNumber: 'PO-2',
    purchaseDate: '2026-05-10',
    status: 'confirmed',
    grandTotal: 260_000,
    paidAmount: 100_000,
    balanceDue: 160_000,
    items: [
      { id: 2, purchaseId: 2, wcProductId: 101, productName: 'کالا', sku: 'S1', quantity: 2, unitPrice: 120_000, discountAmount: 0, lineTotal: 240_000, allocatedShipping: 20_000, allocatedOtherCosts: 0, landedUnitCost: 130_000 },
    ],
  };

  const summary = computeProcurementSummary([older, newer], [{ id: 1, name: 'A', contactName: '', phone: '', address: '', notes: '', isActive: true, version: 1, invoiceCount: 0, totalPurchased: 0, totalPaid: 0, totalBalanceDue: 0, createdAt: '', updatedAt: '' }]);
  assert.equal(summary.totalPurchases, 470_000);
  assert.equal(summary.totalBalanceDue, 160_000);
  assert.equal(summary.unsettledInvoiceCount, 1);

  const hist = buildProductPurchaseHistory([older, newer]);
  const prodStats = buildProductPurchaseSummaries(hist);
  assert.equal(prodStats[0].latestLandedCost, 130_000);
  assert.equal(prodStats[0].previousLandedCost, 105_000);
  assert.equal(prodStats[0].priceChangePct, 23.8);

  const debts = buildSupplierDebtSummaries([older, newer]);
  assert.equal(debts[0].totalBalanceDue, 160_000);

  const csv1 = generatePurchasesCsv([older]);
  assert.ok(csv1.startsWith('\uFEFF'));
  assert.ok(csv1.includes("'+PO-1"));
  assert.ok(csv1.includes("'=SUM(A1)"));
  assert.ok(generateProductCostReportCsv(prodStats).startsWith('\uFEFF'));
  assert.ok(generateSupplierDebtCsv(debts).startsWith('\uFEFF'));
});
