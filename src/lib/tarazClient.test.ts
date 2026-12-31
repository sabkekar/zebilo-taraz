import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TarazApiError,
  applyPurchaseCostsToOrders,
  changePurchaseStatus,
  createFinanceExpense,
  createFinanceMiscIncome,
  createOrderIssue,
  createPurchase,
  createSupplier,
  createSupplierPayment,
  deleteFinanceExpense,
  deleteFinanceMiscIncome,
  deleteSupplierPayment,
  fetchFinanceExpenseHistory,
  fetchFinanceExpenses,
  fetchFinanceItemCosts,
  fetchFinanceMiscIncome,
  fetchFinanceSummary,
  fetchOrderCosts,
  fetchOrderDetail,
  fetchOrderIssues,
  fetchOrderOpsBoard,
  fetchOrderOpsHistory,
  fetchProductCostHistory,
  fetchPurchase,
  fetchPurchaseHistory,
  fetchPurchases,
  fetchSupplierHistory,
  fetchSupplierPayments,
  fetchSuppliers,
  fetchTasksList,
  isIdempotencyConflictError,
  isRequestInProgressError,
  isVersionConflictError,
  restoreFinanceExpense,
  restoreFinanceMiscIncome,
  saveOrderCosts,
  updateFinanceExpense,
  createInventoryIssue,
  createInventoryMovement,
  dispatchOrderFromWarehouse,
  fetchInventoryIssueHistory,
  fetchInventoryIssues,
  fetchInventoryMovementHistory,
  fetchInventoryMovements,
  fetchInventoryReconciliation,
  fetchOkalaRuns,
  receivePurchaseToWarehouse,
  returnOrderItemToWarehouse,
  reverseInventoryMovement,
  reversePurchaseReceiptInWarehouse,
  updateInventoryIssue,
  updateOrderIssue,
  updateOrderOps,
  updatePurchase,
  updateSupplier,
  uploadInventoryIssueImage,
} from '../lib/tarazClient';
import { setAuthSessionToken } from '../lib/wooClient';
import type {
  OrderIssue,
  OrderOps,
  OrderOpsBoard,
  OrderOpsHistory,
  OrderOpsSla,
  StoreConnection,
} from '../types';

const mockConnection: StoreConnection = {
  mode: 'live',
  authMode: 'wp-session',
  siteUrl: 'https://zebilo.ir',
  consumerKey: '',
  consumerSecret: '',
  storeName: 'زبیلو',
  storeCurrencyCode: 'IRT',
  usesWpPlugin: true,
  pushSecret: '',
  rememberOnDevice: false,
  lastSyncedAt: null,
};

const sampleSla: OrderOpsSla = {
  stageEnteredAt: '2026-12-28T10:00:00+00:00',
  stageElapsedMinutes: 20,
  alertLevel: 'warning',
  alertThresholds: { warning: 15, overdue: 30 },
};

const sampleOps: OrderOps = {
  ...sampleSla,
  orderId: 501,
  persisted: true,
  opStatus: 'reviewing',
  fulfillmentType: 'delivery',
  assigneeUserId: 2,
  assigneeName: 'مدیر داخلی',
  prepMinutes: null,
  deliveryMinutes: null,
  cancelReason: '',
  stockShortage: false,
  priceChanged: false,
  notes: '',
  opStartedAt: '2026-12-28T10:00:00+00:00',
  opReadyAt: null,
  opOutForDeliveryAt: null,
  opDeliveredAt: null,
  opCancelledAt: null,
  statusChangedAt: '2026-12-28T10:00:00+00:00',
  version: 2,
  updatedBy: 2,
  updatedByName: 'مدیر داخلی',
  updatedAt: '2026-12-28T10:00:00+00:00',
  openIssueCount: 0,
  linkedTaskCount: 1,
  linkedOpenTaskCount: 1,
};

const sampleIssue: OrderIssue = {
  id: 17,
  orderId: 501,
  issueType: 'stock_shortage',
  severity: 'high',
  description: 'یک قلم کالا ناموجود است',
  status: 'open',
  resolutionNote: '',
  createdBy: 2,
  createdByName: 'مدیر داخلی',
  resolvedBy: null,
  resolvedByName: null,
  resolvedAt: null,
  version: 1,
  createdAt: '2026-12-28T10:05:00+00:00',
  updatedAt: '2026-12-28T10:05:00+00:00',
};

interface RecordedCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: Record<string, unknown> | null;
}

function withMockFetch(
  handler: (call: RecordedCall) => Response,
  fn: (calls: RecordedCall[]) => Promise<void>,
): Promise<void> {
  const originalFetch = globalThis.fetch;
  const calls: RecordedCall[] = [];
  setAuthSessionToken('tzweb_test_token_1234567890');
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const rawHeaders = (init?.headers ?? {}) as Record<string, string>;
    const body =
      typeof init?.body === 'string' && init.body.trim()
        ? (JSON.parse(init.body) as Record<string, unknown>)
        : null;
    const call: RecordedCall = {
      url,
      method: (init?.method ?? 'GET').toUpperCase(),
      headers: rawHeaders,
      body,
    };
    calls.push(call);
    return handler(call);
  }) as typeof fetch;

  return fn(calls).finally(() => {
    globalThis.fetch = originalFetch;
    setAuthSessionToken(null);
  });
}

test('tarazClient calls all 7 order-ops endpoints and tasks linked_order_id filter accurately', async () => {
  await withMockFetch(
    (call) => {
      if (call.url.startsWith('/api/taraz/orders/501')) {
        return new Response(JSON.stringify({ ok: true, order: { id: 501 }, ops: sampleOps }), { status: 200 });
      }
      if (call.url.startsWith('/api/taraz/order-ops/board')) {
        const board: OrderOpsBoard = {
          ok: true,
          storeTimezone: 'Asia/Tehran',
          serverTime: '2026-12-28T10:20:00+00:00',
          window: { days: 14, dateFrom: null, dateTo: null },
          columns: {
            new: 0,
            reviewing: 1,
            preparing: 0,
            ready: 0,
            out_for_delivery: 0,
            delivered: 0,
            cancelled: 0,
          },
          total: 1,
          items: [],
        };
        return new Response(JSON.stringify(board), { status: 200 });
      }
      if (call.url === '/api/taraz/order-ops/501' && call.method === 'POST') {
        return new Response(
          JSON.stringify({ ok: true, storageEngineMode: 'transactional', auditWarning: false, ops: sampleOps }),
          { status: 200 },
        );
      }
      if (call.url === '/api/taraz/order-ops/501/history') {
        const hist: OrderOpsHistory = { ok: true, orderId: 501, history: [] };
        return new Response(JSON.stringify(hist), { status: 200 });
      }
      if (call.url.startsWith('/api/taraz/order-ops/501/issues') && call.method === 'GET') {
        return new Response(JSON.stringify({ ok: true, orderId: 501, issues: [sampleIssue] }), { status: 200 });
      }
      if (call.url === '/api/taraz/order-ops/501/issues' && call.method === 'POST') {
        return new Response(
          JSON.stringify({
            ok: true,
            storageEngineMode: 'transactional',
            issue: sampleIssue,
            flags: { stockShortage: true, priceChanged: false },
          }),
          { status: 200 },
        );
      }
      if (call.url === '/api/taraz/order-ops/issues/17' && call.method === 'POST') {
        return new Response(
          JSON.stringify({
            ok: true,
            storageEngineMode: 'transactional',
            issue: { ...sampleIssue, status: 'resolved', version: 2 },
            flags: { stockShortage: false, priceChanged: false },
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          ok: true,
          storeTimezone: 'Asia/Tehran',
          storeToday: '2026-12-28',
          storeTomorrow: '2026-12-29',
          tasks: [],
          counts: { active: 0, today: 0, todayDone: 0, overdue: 0, todo: 0, inProgress: 0, done: 0, cancelled: 0, deleted: 0 },
          pagination: { page: 1, perPage: 50, total: 0, totalPages: 1, hasMore: false },
        }),
        { status: 200 },
      );
    },
    async (calls) => {
      const detail = await fetchOrderDetail(mockConnection, 501);
      assert.equal(detail.ops.orderId, 501);

      const board = await fetchOrderOpsBoard(mockConnection, {
        days: 7,
        fulfillmentType: 'delivery',
        hasOpenIssue: true,
        search: 'احمد',
      });
      assert.equal(board.columns.reviewing, 1);

      await updateOrderOps(
        mockConnection,
        501,
        { expectedVersion: 2, opStatus: 'preparing' },
        'ops_custom_key_1234',
      );
      await fetchOrderOpsHistory(mockConnection, 501);
      await fetchOrderIssues(mockConnection, 501, 'open');
      await createOrderIssue(
        mockConnection,
        501,
        { issueType: 'stock_shortage', severity: 'high', description: 'کسری موجودی' },
        'iss_custom_key_1234',
      );
      await updateOrderIssue(
        mockConnection,
        17,
        { expectedVersion: 1, status: 'resolved', resolutionNote: 'تأمین شد' },
        'issu_custom_key_1234',
      );
      await fetchTasksList(mockConnection, { linkedOrderId: 501 });

      assert.equal(calls[0].url, '/api/taraz/orders/501');
      assert.equal(calls[0].method, 'GET');
      assert.ok(calls[1].url.includes('days=7'));
      assert.ok(calls[1].url.includes('fulfillment_type=delivery'));
      assert.ok(calls[1].url.includes('has_open_issue=1'));
      assert.equal(calls[2].headers['X-Idempotency-Key'], 'ops_custom_key_1234');
      assert.equal(calls[2].body?.expectedVersion, 2);
      assert.equal(calls[4].url, '/api/taraz/order-ops/501/issues?status=open');
      assert.equal(calls[5].headers['X-Idempotency-Key'], 'iss_custom_key_1234');
      assert.equal(calls[6].headers['X-Idempotency-Key'], 'issu_custom_key_1234');
      assert.equal(calls[6].body?.expectedVersion, 1);
      assert.ok(calls[7].url.includes('linked_order_id=501'));
    },
  );
});

test('tarazClient parses 400, 403, 404, and all 409 conflict variants into TarazApiError', async () => {
  const cases = [
    { status: 400, body: { ok: false, error: 'ورودی نامعتبر' }, retryAfter: null },
    { status: 403, body: { ok: false, error: 'عدم دسترسی' }, retryAfter: null },
    { status: 404, body: { ok: false, error: 'سفارش یافت نشد' }, retryAfter: null },
    {
      status: 409,
      body: { ok: false, code: 'version_conflict', error: 'تعارض نسخه', currentOps: sampleOps },
      retryAfter: null,
    },
    {
      status: 409,
      body: { ok: false, code: 'version_conflict', error: 'تعارض نسخه مشکل', currentIssue: sampleIssue },
      retryAfter: null,
    },
    {
      status: 409,
      body: { ok: false, code: 'request_in_progress', error: 'در حال پردازش' },
      retryAfter: '2',
    },
    {
      status: 409,
      body: { ok: false, code: 'idempotency_key_conflict', error: 'تداخل کلید یکتایی' },
      retryAfter: null,
    },
  ];

  let idx = 0;
  await withMockFetch(
    () => {
      const c = cases[idx++];
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (c.retryAfter) headers['Retry-After'] = c.retryAfter;
      return new Response(JSON.stringify(c.body), { status: c.status, headers });
    },
    async () => {
      await assert.rejects(() => updateOrderOps(mockConnection, 501, { opStatus: 'ready' }), (err: unknown) => {
        assert.ok(err instanceof TarazApiError);
        assert.equal(err.status, 400);
        return true;
      });
      await assert.rejects(() => fetchOrderDetail(mockConnection, 501), (err: unknown) => {
        assert.ok(err instanceof TarazApiError);
        assert.equal(err.status, 403);
        return true;
      });
      await assert.rejects(() => fetchOrderDetail(mockConnection, 501), (err: unknown) => {
        assert.ok(err instanceof TarazApiError);
        assert.equal(err.status, 404);
        return true;
      });
      await assert.rejects(() => updateOrderOps(mockConnection, 501, { expectedVersion: 1 }), (err: unknown) => {
        assert.equal(isVersionConflictError(err), true);
        assert.equal((err as TarazApiError).currentOps?.version, 2);
        return true;
      });
      await assert.rejects(() => updateOrderIssue(mockConnection, 17, { expectedVersion: 0 }), (err: unknown) => {
        assert.equal(isVersionConflictError(err), true);
        assert.equal((err as TarazApiError).currentIssue?.id, 17);
        return true;
      });
      await assert.rejects(() => updateOrderOps(mockConnection, 501, { opStatus: 'ready' }), (err: unknown) => {
        assert.equal(isRequestInProgressError(err), true);
        assert.equal((err as TarazApiError).retryAfter, 2);
        return true;
      });
      await assert.rejects(() => updateOrderOps(mockConnection, 501, { opStatus: 'ready' }), (err: unknown) => {
        assert.equal(isIdempotencyConflictError(err), true);
        return true;
      });
    },
  );
});

test('tarazClient validates positive integer IDs locally with status 400', async () => {
  await assert.rejects(() => fetchOrderDetail(mockConnection, 0), (err: unknown) => {
    assert.ok(err instanceof TarazApiError);
    assert.equal(err.status, 400);
    return true;
  });
  await assert.rejects(() => updateOrderIssue(mockConnection, -3, {}), (err: unknown) => {
    assert.ok(err instanceof TarazApiError);
    assert.equal(err.status, 400);
    return true;
  });
});

test('tarazClient forwards issue_type filter and never touches WooCommerce order status endpoints during ops workflow', async () => {
  await withMockFetch(
    (call) => {
      if (call.url.startsWith('/api/taraz/order-ops/board')) {
        return new Response(
          JSON.stringify({
            ok: true,
            storeTimezone: 'Asia/Tehran',
            serverTime: '2026-12-30T10:00:00+00:00',
            window: { days: 14, dateFrom: null, dateTo: null },
            columns: { new: 0, reviewing: 1, preparing: 0, ready: 0, out_for_delivery: 0, delivered: 0, cancelled: 0 },
            total: 1,
            items: [],
          }),
          { status: 200 },
        );
      }
      if (call.url === '/api/taraz/order-ops/501/issues' && call.method === 'POST') {
        return new Response(
          JSON.stringify({
            ok: true,
            storageEngineMode: 'transactional',
            issue: sampleIssue,
            flags: { stockShortage: true, priceChanged: false },
          }),
          { status: 200 },
        );
      }
      if (call.url === '/api/taraz/order-ops/issues/17' && call.method === 'POST') {
        return new Response(
          JSON.stringify({
            ok: true,
            storageEngineMode: 'transactional',
            issue: { ...sampleIssue, status: 'resolved', resolutionNote: 'تأمین شد', version: 2 },
            flags: { stockShortage: false, priceChanged: false },
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({ ok: true, storageEngineMode: 'transactional', auditWarning: false, ops: sampleOps }),
        { status: 200 },
      );
    },
    async (calls) => {
      await fetchOrderOpsBoard(mockConnection, { days: 14, issueType: 'stock_shortage', hasOpenIssue: true });
      await updateOrderOps(mockConnection, 501, { expectedVersion: 2, opStatus: 'preparing' });
      await updateOrderOps(mockConnection, 501, { expectedVersion: 3, assigneeUserId: 7 });
      await updateOrderOps(mockConnection, 501, { expectedVersion: 4, fulfillmentType: 'pickup' });
      await createOrderIssue(mockConnection, 501, {
        issueType: 'stock_shortage',
        severity: 'high',
        description: 'ناموجودی موقت',
      });
      await updateOrderIssue(mockConnection, 17, {
        expectedVersion: 1,
        status: 'resolved',
        resolutionNote: 'تأمین شد',
      });
      await updateOrderOps(mockConnection, 501, {
        expectedVersion: 5,
        opStatus: 'reviewing',
        reason: 'نیاز به بررسی مجدد',
      });

      assert.ok(calls[0].url.includes('issue_type=stock_shortage'));
      assert.ok(calls[0].url.includes('has_open_issue=1'));
      assert.equal(calls[6].body?.reason, 'نیاز به بررسی مجدد');
      for (const call of calls) {
        assert.ok(
          call.url.startsWith('/api/taraz/'),
          `Expected only /api/taraz/* endpoints, got ${call.url}`,
        );
      }
    },
  );
});

test('tarazClient maps network errors and timeouts to clean Persian TarazApiError', async () => {
  const originalFetch = globalThis.fetch;
  setAuthSessionToken('tzweb_test_token_1234567890');
  try {
    globalThis.fetch = (async () => {
      throw new TypeError('Failed to fetch');
    }) as typeof fetch;

    await assert.rejects(() => fetchOrderOpsBoard(mockConnection, { days: 14 }), (err: unknown) => {
      assert.ok(err instanceof TarazApiError);
      assert.equal(err.status, 0);
      assert.equal(err.code, 'network_error');
      assert.ok(!err.message.includes('Failed to fetch'));
      return true;
    });

    globalThis.fetch = (async () => {
      const abortErr = new Error('The operation was aborted.');
      abortErr.name = 'TimeoutError';
      throw abortErr;
    }) as typeof fetch;

    await assert.rejects(() => fetchOrderDetail(mockConnection, 501), (err: unknown) => {
      assert.ok(err instanceof TarazApiError);
      assert.equal(err.status, 504);
      assert.equal(err.code, 'timeout');
      assert.ok(!err.message.includes('aborted'));
      return true;
    });
  } finally {
    globalThis.fetch = originalFetch;
    setAuthSessionToken(null);
  }
});

test('tarazClient detects 409 version_conflict even when server omits currentOps/currentIssue', async () => {
  let step = 0;
  await withMockFetch(
    () => {
      step += 1;
      return new Response(
        JSON.stringify({
          ok: false,
          code: 'version_conflict',
          error: step === 1 ? 'تعارض نسخه بدون currentOps' : 'تعارض نسخه بدون currentIssue',
        }),
        { status: 409, headers: { 'Content-Type': 'application/json' } },
      );
    },
    async () => {
      await assert.rejects(
        () => updateOrderOps(mockConnection, 501, { expectedVersion: 1, opStatus: 'ready' }),
        (err: unknown) => {
          assert.equal(isVersionConflictError(err), true);
          assert.equal((err as TarazApiError).currentOps, undefined);
          return true;
        },
      );
      await assert.rejects(
        () => updateOrderIssue(mockConnection, 17, { expectedVersion: 1, status: 'investigating' }),
        (err: unknown) => {
          assert.equal(isVersionConflictError(err), true);
          assert.equal((err as TarazApiError).currentIssue, undefined);
          return true;
        },
      );
    },
  );
});

test('tarazClient supports Stage 3 finance endpoints, idempotency, 403 RBAC, and 409 conflicts', async () => {
  let step = 0;
  await withMockFetch(
    (call) => {
      step += 1;
      if (call.url === '/api/taraz/finance/expenses/9' && call.method === 'POST') {
        return new Response(
          JSON.stringify({ ok: false, code: 'version_conflict', error: 'نسخه هزینه تغییر کرده است.' }),
          { status: 409, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (call.url === '/api/taraz/finance/expenses' && call.method === 'POST' && call.body?.category === 'payroll') {
        return new Response(
          JSON.stringify({ ok: false, code: 'forbidden', error: 'ثبت حقوق فقط برای مالک مجاز است.' }),
          { status: 403, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (call.url.startsWith('/api/taraz/finance/misc-income?') && call.method === 'GET') {
        return new Response(
          JSON.stringify({ ok: true, miscIncome: [{ id: 12, title: 'درآمد جانبی', amount: 50000, version: 1, deletedAt: null }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (call.url === '/api/taraz/finance/misc-income' && call.method === 'POST') {
        return new Response(
          JSON.stringify({ ok: true, income: { id: 13, title: 'درآمد جانبی', amount: 50000, version: 1, deletedAt: null } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (call.url === '/api/taraz/finance/misc-income/13/delete' && call.method === 'POST') {
        return new Response(
          JSON.stringify({ ok: true, income: { id: 13, title: 'درآمد جانبی', amount: 50000, version: 2, deletedAt: '2026-05-10 12:00:00' } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (call.url === '/api/taraz/finance/misc-income/13/restore' && call.method === 'POST') {
        return new Response(
          JSON.stringify({ ok: true, income: { id: 13, title: 'درآمد جانبی', amount: 50000, version: 3, deletedAt: null } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({ ok: true, expenses: [], miscIncome: [], itemCosts: [], orderExtraCosts: {}, history: [] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    },
    async (calls) => {
      await fetchFinanceSummary(mockConnection, '2026-05-01', '2026-05-10');
      await fetchFinanceExpenses(mockConnection, { category: 'advertising', includeDeleted: true });
      await createFinanceExpense(
        mockConnection,
        { title: 'تبلیغات', amount: 100000, expenseDate: '2026-05-10', category: 'advertising' },
        'exp_custom_key_1',
      );
      await fetchFinanceExpenseHistory(mockConnection, 9);
      await deleteFinanceExpense(mockConnection, 9, 1);
      await restoreFinanceExpense(mockConnection, 9, 2);
      const listInc = await fetchFinanceMiscIncome(mockConnection, { category: 'side_income' });
      assert.equal(listInc.items.length, 1);
      assert.equal(listInc.items[0].id, 12);
      const createdInc = await createFinanceMiscIncome(mockConnection, {
        title: 'درآمد جانبی',
        amount: 50000,
        incomeDate: '2026-05-10',
        category: 'side_income',
      });
      assert.equal(createdInc.item.id, 13);
      const deletedInc = await deleteFinanceMiscIncome(mockConnection, 13, 1);
      assert.equal(deletedInc.item.id, 13);
      assert.ok(deletedInc.item.deletedAt);
      const restoredInc = await restoreFinanceMiscIncome(mockConnection, 13, 2);
      assert.equal(restoredInc.item.id, 13);
      assert.equal(restoredInc.item.deletedAt, null);
      await assert.rejects(
        () => updateFinanceExpense(mockConnection, 9, { expectedVersion: 1, title: 'تغییر' }),
        (err: unknown) => {
          assert.equal(isVersionConflictError(err), true);
          return true;
        },
      );
      await assert.rejects(
        () =>
          createFinanceExpense(mockConnection, {
            title: 'حقوق',
            amount: 5000000,
            expenseDate: '2026-05-10',
            category: 'payroll',
          }),
        (err: unknown) => {
          assert.ok(err instanceof TarazApiError);
          assert.equal(err.status, 403);
          return true;
        },
      );
      await fetchFinanceItemCosts(mockConnection, [101, 102]);
      await fetchOrderCosts(mockConnection, 101);
      await saveOrderCosts(mockConnection, 101, {
        items: [{ productId: 10, quantity: 2, unitPurchaseCost: 120000 }],
        packagingCost: 10000,
      });

      assert.equal(calls[0].url, '/api/taraz/finance/summary?date_from=2026-05-01&date_to=2026-05-10');
      assert.ok(calls[1].url.includes('category=advertising'));
      assert.ok(calls[1].url.includes('include_deleted=1'));
      assert.equal(calls[2].headers['X-Idempotency-Key'], 'exp_custom_key_1');
      assert.equal(calls[3].url, '/api/taraz/finance/expenses/9/history');
      assert.equal(calls[4].url, '/api/taraz/finance/expenses/9/delete');
      assert.equal(calls[5].url, '/api/taraz/finance/expenses/9/restore');
      assert.equal(calls[8].url, '/api/taraz/finance/misc-income/13/delete');
      assert.equal(calls[9].url, '/api/taraz/finance/misc-income/13/restore');
      assert.equal(calls[12].url, '/api/taraz/finance/item-costs?order_ids=101%2C102');
      assert.equal(calls[13].url, '/api/taraz/finance/orders/101/costs');
      assert.equal(calls[14].method, 'POST');
    },
  );
});

test('tarazClient supports Stage 4 procurement endpoints, idempotency, 403 RBAC, and 409 conflicts', async () => {
  await withMockFetch(
    (call) => {
      if (call.url === '/api/taraz/procurement/purchases/12/status' && call.body?.status === 'cancelled') {
        return new Response(
          JSON.stringify({ ok: false, code: 'forbidden', error: 'لغو فاکتور فقط برای مالک مجاز است.' }),
          { status: 403, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (call.url === '/api/taraz/procurement/purchases/12' && call.method === 'POST' && call.body?.expectedVersion === 1) {
        return new Response(
          JSON.stringify({ ok: false, code: 'version_conflict', error: 'نسخه فاکتور تغییر کرده است.' }),
          { status: 409, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          ok: true,
          suppliers: [],
          purchases: [],
          payments: [],
          history: [],
          updatedCount: 3,
          supplier: { id: 1 },
          purchase: { id: 12 },
          payment: { id: 7 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    },
    async (calls) => {
      await fetchSuppliers(mockConnection, 'سپهر');
      await createSupplier(mockConnection, { name: 'تأمین‌کننده ۱' }, 'sup_custom_key_1');
      await updateSupplier(mockConnection, 1, { expectedVersion: 1, phone: '021' });
      await fetchSupplierHistory(mockConnection, 1);
      await fetchPurchases(mockConnection, { supplierId: 1, status: 'confirmed' });
      await fetchPurchase(mockConnection, 12);
      await createPurchase(
        mockConnection,
        {
          supplierId: 1,
          purchaseDate: '2026-05-10',
          items: [{ wcProductId: 101, productName: 'اسپرسو', quantity: 2, unitPrice: 5000000 }],
        },
        'pur_custom_key_1',
      );
      await assert.rejects(
        () =>
          updatePurchase(mockConnection, 12, {
            expectedVersion: 1,
            items: [{ productName: 'اسپرسو', quantity: 2, unitPrice: 5000000 }],
          }),
        (err: unknown) => {
          assert.equal(isVersionConflictError(err), true);
          return true;
        },
      );
      await assert.rejects(
        () => changePurchaseStatus(mockConnection, 12, 'cancelled', 2),
        (err: unknown) => {
          assert.ok(err instanceof TarazApiError);
          assert.equal(err.status, 403);
          return true;
        },
      );
      await fetchPurchaseHistory(mockConnection, 12);
      await fetchSupplierPayments(mockConnection, { purchaseId: 12 });
      await createSupplierPayment(
        mockConnection,
        12,
        { amount: 2000000, paymentDate: '2026-05-10', paymentMethod: 'card_to_card' },
        'spay_custom_key_1',
      );
      await deleteSupplierPayment(mockConnection, 7);
      await fetchProductCostHistory(mockConnection);
      const syncRes = await applyPurchaseCostsToOrders(mockConnection);

      assert.equal(syncRes.updatedCount, 3);
      assert.ok(calls[0].url.includes('/procurement/suppliers?search='));
      assert.equal(calls[1].headers['X-Idempotency-Key'], 'sup_custom_key_1');
      assert.equal(calls[6].headers['X-Idempotency-Key'], 'pur_custom_key_1');
      assert.equal(calls[11].headers['X-Idempotency-Key'], 'spay_custom_key_1');
      assert.equal(calls[12].url, '/api/taraz/procurement/payments/7/delete');
      assert.equal(calls[14].url, '/api/taraz/procurement/apply-costs-to-orders');
    },
  );
});

test('tarazClient supports Stage 5 inventory endpoints, read-only okala runs, 403 RBAC, and 409 conflicts', async () => {
  await withMockFetch(
    (call) => {
      if (call.url === '/api/taraz/inventory/purchases/12/reverse') {
        return new Response(
          JSON.stringify({ ok: false, code: 'forbidden', error: 'فقط مالک فروشگاه مجاز است.' }),
          { status: 403, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (call.url === '/api/taraz/inventory/issues/7' && call.body?.expectedVersion === 1) {
        return new Response(
          JSON.stringify({ ok: false, code: 'version_conflict', error: 'نسخه رکورد تغییر کرده است.' }),
          { status: 409, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (call.url.startsWith('/api/taraz/okala/runs')) {
        return new Response(
          JSON.stringify({
            ok: true,
            runs: [
              {
                id: 3,
                status: 'ok',
                started_at: '2026-12-30T09:00:00Z',
                finished_at: '2026-12-30T09:01:20Z',
                next_expected_at: '2026-12-30T12:00:00Z',
                checked_count: 150,
                updated_count: 12,
                stock_changed_count: 4,
                error_count: 0,
                summary_text: 'بدون خطا',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          ok: true,
          movements: [],
          issues: [],
          history: [],
          items: [],
          observedAt: '2026-12-30T10:00:00Z',
          lastOkalaRun: null,
          movement: { id: 1 },
          original: { id: 1 },
          reversal: { id: 2 },
          issue: { id: 7 },
          purchaseId: 12,
          orderId: 5448,
          createdCount: 2,
          alreadyReceivedCount: 0,
          alreadyDispatchedCount: 0,
          attachmentId: 45,
          attachmentUrl: 'https://zebilo.ir/wp-content/uploads/test.webp',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    },
    async (calls) => {
      await fetchInventoryMovements(mockConnection, { productId: 101, movementType: 'purchase_in' });
      await createInventoryMovement(
        mockConnection,
        {
          wcProductId: 101,
          productName: 'اسپرسو',
          movementType: 'adjustment_in',
          quantity: 2,
        },
        'invm_custom_1',
      );
      await reverseInventoryMovement(mockConnection, 1, 'ثبت اشتباه', 1, 'invrev_custom_1');
      await fetchInventoryMovementHistory(mockConnection, 1);
      await receivePurchaseToWarehouse(mockConnection, 12, { notes: 'رسید' }, 'invpur_custom_1');
      await assert.rejects(
        () => reversePurchaseReceiptInWarehouse(mockConnection, 12, 'لغو فاکتور'),
        (err: unknown) => {
          assert.ok(err instanceof TarazApiError);
          assert.equal(err.status, 403);
          return true;
        },
      );
      await dispatchOrderFromWarehouse(mockConnection, 5448, { notes: 'خروج' }, 'invord_custom_1');
      await returnOrderItemToWarehouse(
        mockConnection,
        5448,
        { wcProductId: 101, productName: 'اسپرسو', quantity: 1 },
        'invret_custom_1',
      );
      await fetchInventoryIssues(mockConnection, { status: 'open' });
      await createInventoryIssue(
        mockConnection,
        {
          wcProductId: 101,
          productName: 'اسپرسو',
          issueType: 'damaged',
          quantity: 1,
          description: 'آسیب بسته‌بندی',
        },
        'invis_custom_1',
      );
      await assert.rejects(
        () => updateInventoryIssue(mockConnection, 7, { expectedVersion: 1, status: 'resolved' }),
        (err: unknown) => {
          assert.equal(isVersionConflictError(err), true);
          return true;
        },
      );
      await fetchInventoryIssueHistory(mockConnection, 7);
      const up = await uploadInventoryIssueImage(mockConnection, 'data:image/png;base64,iVBORw0KGgo=');
      assert.equal(up.attachmentId, 45);
      const recon = await fetchInventoryReconciliation(mockConnection);
      assert.equal(recon.lastOkalaRun, null);
      const runs = await fetchOkalaRuns(mockConnection, 5);
      assert.equal(runs.length, 1);
      assert.equal(runs[0].stockChangedCount, 4);

      assert.ok(calls[0].url.includes('/inventory/movements?product_id=101'));
      assert.equal(calls[1].headers['X-Idempotency-Key'], 'invm_custom_1');
      assert.equal(calls[2].headers['X-Idempotency-Key'], 'invrev_custom_1');
      assert.equal(calls[4].headers['X-Idempotency-Key'], 'invpur_custom_1');
      assert.equal(calls[6].headers['X-Idempotency-Key'], 'invord_custom_1');
      assert.equal(calls[7].headers['X-Idempotency-Key'], 'invret_custom_1');
      assert.equal(calls[9].headers['X-Idempotency-Key'], 'invis_custom_1');
      assert.equal(calls[12].url, '/api/taraz/inventory/issues/upload');
      assert.equal(calls[13].url, '/api/taraz/inventory/reconciliation');
      assert.equal(calls[14].url, '/api/taraz/okala/runs?limit=5');
    },
  );
});

