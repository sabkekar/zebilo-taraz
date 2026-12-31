import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildInventoryDailySeries,
  buildOrderDispatchMovements,
  buildPurchaseReceiptMovements,
  buildPurchaseReversalMovements,
  buildReconciliationRows,
  buildSingleMovementReversal,
  computeInternalStockMap,
  computeInventoryOverviewSummary,
  generateInventoryIssuesCsv,
  generateMovementsCsv,
  generateReconciliationCsv,
} from './inventory';
import { buildDemoProcurementDataset } from '../data/demoProcurement';
import { buildDemoInventoryDataset } from '../data/demoInventory';
import { DEMO_PRODUCTS } from '../data/demoData';
import type { Order } from '../types';

test('computeInternalStockMap computes net ledger balance and cancels reversed entries accurately', () => {
  const { movements } = buildDemoInventoryDataset();
  const baseMap = computeInternalStockMap(movements);
  // Product 101: +12 (PO-101) -2 (order #5448) +1 (return #5448) = 11
  assert.equal(baseMap.get(101), 11);
  // Product 102: +8 (AVA-882) -1 (waste ISS-1) = 7
  assert.equal(baseMap.get(102), 7);
  // Product 104: +7 (open) -2 (waste ISS-2) = 5
  assert.equal(baseMap.get(104), 5);
  // Product 106 has no movements
  assert.equal(baseMap.get(106), undefined);

  // Reverse movement #1 (+12 on product 101)
  const orig = movements.find((m) => m.id === 1)!;
  const { updatedOriginal, reversal } = buildSingleMovementReversal({
    original: orig,
    nextId: 99,
    actorId: 1,
    actorName: 'احمد',
    reason: 'اشتباه در شماره فاکتور',
  });
  const afterRev = movements.map((m) => (m.id === 1 ? updatedOriginal : m)).concat(reversal);
  const revMap = computeInternalStockMap(afterRev);
  assert.equal(revMap.get(101), -1); // 11 - 12 = -1
  assert.equal(updatedOriginal.status, 'reversed');
  assert.equal(reversal.reversesMovementId, 1);
  assert.equal(reversal.movementType, 'purchase_reversal');
});

test('purchase receipt prevents duplicate inflows and cancellation reversal cancels cleanly', () => {
  const proc = buildDemoProcurementDataset();
  const confirmed = proc.purchases.find((p) => p.status === 'confirmed')!;
  assert.ok(confirmed);

  const first = buildPurchaseReceiptMovements({
    purchase: confirmed,
    existingMovements: [],
    nextIdStart: 100,
    actorId: 1,
    actorName: 'احمد',
  });
  assert.equal(first.created.length, confirmed.items.length);
  assert.equal(first.skippedCount, 0);

  // Duplicate attempt must skip all items
  const second = buildPurchaseReceiptMovements({
    purchase: confirmed,
    existingMovements: first.created,
    nextIdStart: 200,
    actorId: 1,
    actorName: 'احمد',
  });
  assert.equal(second.created.length, 0);
  assert.equal(second.skippedCount, confirmed.items.length);

  // Reversal creates matching opposite purchase_reversal rows and zeros stock
  const rev = buildPurchaseReversalMovements({
    purchaseId: confirmed.id,
    existingMovements: first.created,
    nextIdStart: 300,
    actorId: 1,
    actorName: 'احمد',
    reason: 'لغو فاکتور',
  });
  assert.equal(rev.reversals.length, first.created.length);
  const combined = [...rev.updatedOriginals, ...rev.reversals];
  const stockMap = computeInternalStockMap(combined);
  for (const item of confirmed.items) {
    if (item.wcProductId !== null) {
      assert.equal(stockMap.get(item.wcProductId), 0);
    }
  }
});

test('draft purchase invoices cannot generate warehouse receipts', () => {
  const proc = buildDemoProcurementDataset();
  const draft = proc.purchases.find((p) => p.status === 'draft')!;
  assert.ok(draft);
  const res = buildPurchaseReceiptMovements({
    purchase: draft,
    existingMovements: [],
    nextIdStart: 1,
    actorId: 1,
    actorName: 'احمد',
  });
  assert.equal(res.created.length, 0);
});

test('order dispatch blocks new/cancelled stages and prevents duplicate dispatch per product', () => {
  const sampleOrder: Order = {
    id: 9001,
    number: '9001',
    status: 'processing',
    dateCreated: new Date().toISOString(),
    total: 500000,
    shippingTotal: 0,
    discountTotal: 0,
    refundedTotal: 0,
    paymentMethodTitle: 'آنلاین',
    customerName: 'مشتری تست',
    customerEmail: 'a@b.ir',
    customerPhone: '09120000000',
    city: 'تهران',
    address: 'تهران',
    customerId: 10,
    items: [
      { productId: 101, name: 'اسپرسوساز نوا', category: 'قهوه', quantity: 2, price: 250000, total: 500000 },
    ],
    notes: [],
  };

  // Blocked on 'new' and 'cancelled'
  const blockedNew = buildOrderDispatchMovements({
    order: sampleOrder,
    opStatus: 'new',
    existingMovements: [],
    products: DEMO_PRODUCTS,
    nextIdStart: 1,
    actorId: 1,
    actorName: 'مدیر',
  });
  assert.equal(blockedNew.created.length, 0);
  assert.ok(blockedNew.blockedReason);

  const blockedCancel = buildOrderDispatchMovements({
    order: sampleOrder,
    opStatus: 'cancelled',
    existingMovements: [],
    products: DEMO_PRODUCTS,
    nextIdStart: 1,
    actorId: 1,
    actorName: 'مدیر',
  });
  assert.equal(blockedCancel.created.length, 0);
  assert.ok(blockedCancel.blockedReason);

  // Allowed on 'preparing'
  const first = buildOrderDispatchMovements({
    order: sampleOrder,
    opStatus: 'preparing',
    existingMovements: [],
    products: DEMO_PRODUCTS,
    nextIdStart: 10,
    actorId: 1,
    actorName: 'مدیر',
  });
  assert.equal(first.created.length, 1);
  assert.equal(first.created[0].direction, 'out');
  assert.equal(first.created[0].referenceCode, '#9001');

  // Advancing to 'ready' or 'delivered' must NOT double-dispatch
  const second = buildOrderDispatchMovements({
    order: sampleOrder,
    opStatus: 'ready',
    existingMovements: first.created,
    products: DEMO_PRODUCTS,
    nextIdStart: 20,
    actorId: 1,
    actorName: 'مدیر',
  });
  assert.equal(second.created.length, 0);
  assert.equal(second.skippedCount, 1);
});

test('reconciliation computes exact variance vs WC stock without mutating WC values', () => {
  const { movements, issues, lastOkalaRun } = buildDemoInventoryDataset();
  // Demo mode must NEVER fabricate Okala timestamps
  assert.equal(lastOkalaRun, null);

  const rows = buildReconciliationRows({
    products: DEMO_PRODUCTS,
    movements,
    issues,
    orders: [],
  });
  const espresso = rows.find((r) => r.wcProductId === 101)!;
  assert.equal(espresso.internalStock, 11);
  assert.equal(espresso.wcStock, 14);
  assert.equal(espresso.variance, -3);
  assert.equal(espresso.hasMovement, true);

  const speaker = rows.find((r) => r.wcProductId === 106)!;
  assert.equal(speaker.internalStock, 0);
  assert.equal(speaker.hasMovement, false);

  const summary = computeInventoryOverviewSummary(movements, issues, rows);
  assert.equal(summary.totalWasteQty, 3); // 1 headphone + 2 mugs
  assert.equal(summary.openIssueCount, 2); // #2 investigating + #3 open
  assert.ok(summary.zeroMovementCount >= 3); // 106, 108, 110
  assert.ok(summary.discrepancyCount >= 1);

  const daily = buildInventoryDailySeries(movements);
  assert.ok(daily.length > 0);
});

test('CSV exports include UTF-8 BOM and neutralize formula injection prefixes', () => {
  const { movements, issues } = buildDemoInventoryDataset();
  const dirtyMovements = [
    {
      ...movements[0],
      notes: '=SUM(A1:A5)',
      productName: '+CMD|test',
    },
  ];
  const mCsv = generateMovementsCsv(dirtyMovements);
  assert.ok(mCsv.startsWith('\uFEFF'));
  assert.ok(mCsv.includes(`"'=SUM(A1:A5)"`));
  assert.ok(mCsv.includes(`"'+CMD|test"`));

  const rCsv = generateReconciliationCsv([
    {
      wcProductId: 101,
      productName: '@evil',
      sku: 'SKU-1',
      category: 'قهوه',
      internalStock: 10,
      wcStock: 12,
      variance: -2,
      totalIn: 12,
      totalOut: 2,
      wasteQty: 0,
      issueCount: 1,
      lastMovementAt: null,
      salesUnitsInWindow: 1,
      hasMovement: true,
    },
  ]);
  assert.ok(rCsv.startsWith('\uFEFF'));
  assert.ok(rCsv.includes(`"'@evil"`));

  const iCsv = generateInventoryIssuesCsv(issues);
  assert.ok(iCsv.startsWith('\uFEFF'));
});
