import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ORDER_OP_STAGES,
  buildDemoOrderOpsDataset,
  canChangeFulfillmentType,
  computeOrderOpsSla,
  countItemsByOpStage,
  filterOrderOpsBoardItems,
  formatDurationMinutes,
  getAllowedNextStatuses,
  isSensitiveOrderOpTransition,
  requiresTransitionReason,
  validateIssueUpdate,
  validateOrderOpTransition,
} from './orderOps';
import type { Order, OrderOpsBoardItem } from '../types';

test('ORDER_OP_STAGES defines exact 7 approved columns without an issue stage', () => {
  assert.deepEqual(ORDER_OP_STAGES, [
    'new',
    'reviewing',
    'preparing',
    'ready',
    'out_for_delivery',
    'delivered',
    'cancelled',
  ]);
});

test('transition matrix enforces delivery vs pickup rules and mandatory reopen reason', () => {
  assert.deepEqual(getAllowedNextStatuses('ready', 'delivery'), [
    'preparing',
    'out_for_delivery',
    'cancelled',
  ]);
  assert.deepEqual(getAllowedNextStatuses('ready', 'pickup'), [
    'preparing',
    'delivered',
    'cancelled',
  ]);

  assert.equal(validateOrderOpTransition('ready', 'delivered', 'delivery').ok, false);
  assert.equal(validateOrderOpTransition('ready', 'out_for_delivery', 'pickup').ok, false);
  assert.equal(validateOrderOpTransition('ready', 'delivered', 'pickup').ok, true);
  assert.equal(validateOrderOpTransition('ready', 'out_for_delivery', 'delivery').ok, true);

  // Reopening terminal stages requires reason >= 3 chars
  const missingReason = validateOrderOpTransition('delivered', 'preparing', 'delivery', 'ok');
  assert.equal(missingReason.ok, false);
  if (!missingReason.ok) {
    assert.equal(missingReason.requiresReason, true);
  }
  assert.equal(validateOrderOpTransition('delivered', 'preparing', 'delivery', 'برگشت سفارش').ok, true);
  assert.equal(validateOrderOpTransition('cancelled', 'new', 'delivery', '').ok, false);
  assert.equal(validateOrderOpTransition('cancelled', 'new', 'delivery', 'درخواست مجدد').ok, true);

  // Switching delivery -> pickup blocked while out_for_delivery
  assert.equal(canChangeFulfillmentType('out_for_delivery', 'pickup').ok, false);
  assert.equal(canChangeFulfillmentType('ready', 'pickup').ok, true);

  assert.equal(isSensitiveOrderOpTransition('preparing', 'cancelled'), true);
  assert.equal(isSensitiveOrderOpTransition('delivered', 'ready'), true);
  assert.equal(isSensitiveOrderOpTransition('new', 'reviewing'), false);
  assert.equal(requiresTransitionReason('cancelled', 'new'), true);
  assert.equal(requiresTransitionReason('new', 'cancelled'), false);
});

test('computeOrderOpsSla respects delivery/pickup thresholds and terminal stages', () => {
  const nowMs = Date.parse('2026-12-30T12:00:00Z');
  assert.equal(
    computeOrderOpsSla('new', 'delivery', '2026-12-30T11:46:00Z', nowMs).alertLevel,
    'none',
  );
  assert.equal(
    computeOrderOpsSla('new', 'delivery', '2026-12-30T11:40:00Z', nowMs).alertLevel,
    'warning',
  );
  assert.equal(
    computeOrderOpsSla('new', 'delivery', '2026-12-30T11:25:00Z', nowMs).alertLevel,
    'overdue',
  );
  // Ready has longer threshold for pickup (120/240) than delivery (30/60)
  assert.equal(
    computeOrderOpsSla('ready', 'delivery', '2026-12-30T11:20:00Z', nowMs).alertLevel,
    'warning',
  );
  assert.equal(
    computeOrderOpsSla('ready', 'pickup', '2026-12-30T11:20:00Z', nowMs).alertLevel,
    'none',
  );
  assert.equal(
    computeOrderOpsSla('delivered', 'delivery', '2026-12-20T00:00:00Z', nowMs).alertLevel,
    'none',
  );
});

test('issue closing and reopening enforce notes and reasons', () => {
  assert.equal(validateIssueUpdate('open', 'investigating', '', '').ok, true);
  assert.equal(validateIssueUpdate('open', 'resolved', 'ا', '').ok, false);
  assert.equal(validateIssueUpdate('open', 'resolved', 'تأمین شد', '').ok, true);
  assert.equal(validateIssueUpdate('resolved', 'open', '', 'کم').ok, false);
  assert.equal(validateIssueUpdate('resolved', 'open', '', 'بروز مجدد خطا').ok, true);
});

test('filterOrderOpsBoardItems keeps old active orders visible and windows terminal orders', () => {
  const nowMs = Date.parse('2026-12-30T12:00:00Z');
  const makeOrder = (id: number, overrides: Partial<Order> = {}): Order => ({
    id,
    number: String(1000 + id),
    status: 'processing',
    dateCreated: '2026-12-01T10:00:00Z',
    total: 500000,
    shippingTotal: 0,
    discountTotal: 0,
    refundedTotal: 0,
    paymentMethodTitle: 'درگاه',
    customerName: 'مشتری تستی',
    customerEmail: '',
    customerPhone: '09123456789',
    city: 'تهران',
    address: '',
    customerId: 1,
    items: [],
    notes: [],
    ...overrides,
  });

  const ds = buildDemoOrderOpsDataset(
    [
      makeOrder(1, { status: 'processing', customerName: 'علی رضایی', city: 'شیراز' }),
      makeOrder(2, { status: 'completed', customerName: 'مریم کاظمی', city: 'اصفهان' }),
      makeOrder(3, { status: 'cancelled', customerName: 'سعید نادری', city: 'تهران' }),
    ],
    nowMs,
  );

  // Force order 1 (active) to be 40 days old, and order 2 (delivered) to be 40 days old.
  const items: OrderOpsBoardItem[] = ds.items.map((item) => {
    if (item.order.id === 1) {
      return { ...item, ops: { ...item.ops, opStatus: 'preparing', statusChangedAt: '2026-11-15T10:00:00Z' } };
    }
    if (item.order.id === 2) {
      return { ...item, ops: { ...item.ops, opStatus: 'delivered', statusChangedAt: '2026-11-15T10:00:00Z' } };
    }
    return { ...item, ops: { ...item.ops, opStatus: 'cancelled', statusChangedAt: '2026-12-28T10:00:00Z' } };
  });

  const visible = filterOrderOpsBoardItems(items, { days: 14, nowMs });
  assert.deepEqual(
    visible.map((i) => i.order.id),
    [1, 3],
  );

  const byPhone = filterOrderOpsBoardItems(items, { days: 90, search: '091234', nowMs });
  assert.equal(byPhone.length, 3);

  const byCity = filterOrderOpsBoardItems(items, { days: 90, search: 'شیراز', nowMs });
  assert.equal(byCity.length, 1);
  assert.equal(byCity[0].order.id, 1);

  const counts = countItemsByOpStage(items);
  assert.equal(counts.preparing, 1);
  assert.equal(counts.delivered, 1);
  assert.equal(counts.cancelled, 1);

  assert.equal(formatDurationMinutes(45), '۴۵ دقیقه');
  assert.equal(formatDurationMinutes(120), '۲ ساعت');
  assert.equal(formatDurationMinutes(75), '۱ ساعت و ۱۵ دقیقه');
  assert.equal(formatDurationMinutes(null), '—');
});

test('filterOrderOpsBoardItems combines assignee, fulfillment, wcStatus, hasOpenIssue, and issueType filters', () => {
  const nowMs = Date.parse('2026-12-30T12:00:00Z');
  const makeOrder = (id: number, status: Order['status']): Order => ({
    id,
    number: String(2000 + id),
    status,
    dateCreated: '2026-12-28T10:00:00Z',
    total: 400000,
    shippingTotal: 0,
    discountTotal: 0,
    refundedTotal: 0,
    paymentMethodTitle: 'درگاه',
    customerName: `مشتری ${id}`,
    customerEmail: '',
    customerPhone: '09120000000',
    city: 'تهران',
    address: '',
    customerId: id,
    items: [],
    notes: [],
  });

  const ds = buildDemoOrderOpsDataset(
    [makeOrder(10, 'processing'), makeOrder(11, 'on-hold'), makeOrder(12, 'processing')],
    nowMs,
  );
  const items: OrderOpsBoardItem[] = [
    {
      ...ds.items[0],
      ops: {
        ...ds.items[0].ops,
        opStatus: 'preparing',
        fulfillmentType: 'delivery',
        assigneeUserId: 5,
        openIssueCount: 2,
        stockShortage: true,
        priceChanged: true,
      },
    },
    {
      ...ds.items[1],
      ops: {
        ...ds.items[1].ops,
        opStatus: 'reviewing',
        fulfillmentType: 'pickup',
        assigneeUserId: null,
        openIssueCount: 1,
        stockShortage: false,
        priceChanged: false,
      },
    },
    {
      ...ds.items[2],
      ops: {
        ...ds.items[2].ops,
        opStatus: 'ready',
        fulfillmentType: 'delivery',
        assigneeUserId: 5,
        openIssueCount: 0,
        stockShortage: false,
        priceChanged: false,
      },
    },
  ];
  const openIssueTypesByOrder = {
    10: ['stock_shortage', 'price_change'] as const,
    11: ['customer_unreachable'] as const,
  };

  assert.deepEqual(
    filterOrderOpsBoardItems(items, { days: 14, hasOpenIssue: true, nowMs }).map((i) => i.order.id),
    [10, 11],
  );
  assert.deepEqual(
    filterOrderOpsBoardItems(
      items,
      { days: 14, issueType: 'price_change', nowMs },
      { 10: [...openIssueTypesByOrder[10]], 11: [...openIssueTypesByOrder[11]] },
    ).map((i) => i.order.id),
    [10],
  );
  assert.deepEqual(
    filterOrderOpsBoardItems(items, { days: 14, assigneeId: 'unassigned', nowMs }).map((i) => i.order.id),
    [11],
  );
  assert.deepEqual(
    filterOrderOpsBoardItems(items, { days: 14, assigneeId: '5', fulfillmentType: 'delivery', nowMs }).map(
      (i) => i.order.id,
    ),
    [10, 12],
  );
  assert.deepEqual(
    filterOrderOpsBoardItems(items, { days: 14, wcStatus: 'on-hold', nowMs }).map((i) => i.order.id),
    [11],
  );
});

