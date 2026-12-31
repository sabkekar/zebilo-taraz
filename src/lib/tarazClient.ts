import type {
  ExpenseCategory,
  FinanceExpense,
  FinanceHistoryEntry,
  FinanceMiscIncome,
  FinancePeriodSummary,
  InventoryIssue,
  InventoryIssueStatus,
  InventoryIssueType,
  InventoryMovement,
  InventoryMovementDirection,
  InventoryMovementType,
  InventoryReconciliationRow,
  InventoryReferenceType,
  MiscIncomeCategory,
  OkalaSyncRun,
  Order,
  OrderExtraCosts,
  OrderFulfillmentType,
  OrderIssue,
  OrderIssueFlags,
  OrderIssueSeverity,
  OrderIssueStatus,
  OrderIssueType,
  OrderItemCostRecord,
  OrderOpStatus,
  OrderOps,
  OrderOpsBoard,
  OrderOpsHistory,
  OrderStatus,
  PaginationMeta,
  ProductPurchaseHistoryEntry,
  PurchaseInvoice,
  PurchaseItemInput,
  PurchaseStatus,
  StorageEngineMode,
  StoreConnection,
  StoreCurrencyCode,
  Supplier,
  SupplierPayment,
  SupplierPaymentMethod,
  TaskCategory,
  TaskCounts,
  TaskHistoryEntry,
  TaskItem,
  TaskPriority,
  TaskRecurrenceRule,
  TaskStatus,
  TasksMeta,
} from '../types';
import {
  generateClientRequestId,
  getAuthSessionToken,
  getWpPluginConfig,
  isNativeCapacitorApp,
  isWpPluginMode,
} from './wooClient';

export interface TasksListQuery {
  page?: number;
  perPage?: number;
  status?: TaskStatus | 'all';
  priority?: TaskPriority | 'all';
  category?: string;
  assigneeId?: string; // 'all' | 'unassigned' | numeric string
  linkedOrderId?: number | null;
  overdue?: boolean;
  date?: string;
  dateFrom?: string;
  dateTo?: string;
  search?: string;
  onlyDeleted?: boolean;
}

export interface TasksListResponse {
  ok: boolean;
  storeTimezone: string;
  storeToday: string;
  storeTomorrow: string;
  tasks: TaskItem[];
  counts: TaskCounts;
  pagination: PaginationMeta;
}

export interface TaskUpsertPayload {
  title: string;
  notes?: string;
  taskDate: string;
  dueTime?: string | null;
  priority: TaskPriority;
  category: string;
  status?: TaskStatus;
  assigneeUserId?: number | null;
  completionNote?: string;
  linkedOrderId?: number | null;
  recurrenceRule?: TaskRecurrenceRule;
}

export interface OrderOpsBoardQuery {
  days?: number;
  dateFrom?: string;
  dateTo?: string;
  opStatus?: OrderOpStatus | 'all';
  wcStatus?: OrderStatus | 'all';
  fulfillmentType?: OrderFulfillmentType | 'all';
  assigneeId?: string; // 'all' | 'unassigned' | numeric string
  hasOpenIssue?: boolean;
  issueType?: OrderIssueType | 'all';
  search?: string;
}

export interface OrderDetailResponse {
  ok: boolean;
  order: Order;
  ops: OrderOps;
}

export interface OrderOpsUpdatePayload {
  expectedVersion?: number;
  opStatus?: OrderOpStatus;
  fulfillmentType?: OrderFulfillmentType;
  assigneeUserId?: number | null;
  notes?: string;
  reason?: string;
  cancelReason?: string;
}

export interface OrderOpsMutationResponse {
  ok: boolean;
  noOp?: boolean;
  storageEngineMode: StorageEngineMode;
  auditWarning?: boolean;
  ops: OrderOps;
}

export interface OrderIssuesListResponse {
  ok: boolean;
  orderId: number;
  issues: OrderIssue[];
}

export interface OrderIssueCreatePayload {
  issueType: OrderIssueType;
  severity?: OrderIssueSeverity;
  description: string;
}

export interface OrderIssueUpdatePayload {
  expectedVersion?: number;
  status?: OrderIssueStatus;
  severity?: OrderIssueSeverity;
  description?: string;
  resolutionNote?: string;
  reason?: string;
}

export interface OrderIssueMutationResponse {
  ok: boolean;
  noOp?: boolean;
  storageEngineMode: StorageEngineMode;
  auditWarning?: boolean;
  issue: OrderIssue;
  flags: OrderIssueFlags;
}

/**
 * Structured API error preserving HTTP status codes (400, 403, 404, 409, etc.),
 * machine-readable error code, Retry-After header, and conflict payloads (`currentOps`, `currentIssue`).
 */
export class TarazApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly currentOps?: OrderOps;
  readonly currentIssue?: OrderIssue;
  readonly retryAfter: number | null;
  readonly payload: Record<string, unknown>;

  constructor(
    message: string,
    options: {
      status: number;
      code?: string;
      currentOps?: OrderOps;
      currentIssue?: OrderIssue;
      retryAfter?: number | null;
      payload?: Record<string, unknown>;
    },
  ) {
    super(message);
    this.name = 'TarazApiError';
    this.status = options.status;
    this.code = options.code;
    this.currentOps = options.currentOps;
    this.currentIssue = options.currentIssue;
    this.retryAfter = options.retryAfter ?? null;
    this.payload = options.payload ?? {};
  }
}

export function isTarazApiError(err: unknown): err is TarazApiError {
  return err instanceof TarazApiError;
}

export function isVersionConflictError(err: unknown): err is TarazApiError {
  return isTarazApiError(err) && err.status === 409 && err.code === 'version_conflict';
}

export function isRequestInProgressError(err: unknown): err is TarazApiError {
  return isTarazApiError(err) && err.status === 409 && err.code === 'request_in_progress';
}

export function isIdempotencyConflictError(err: unknown): err is TarazApiError {
  return isTarazApiError(err) && err.status === 409 && err.code === 'idempotency_key_conflict';
}

function defaultHttpErrorMessage(status: number, code?: string): string {
  if (status === 400) return 'درخواست نامعتبر است. مقادیر ورودی را بررسی کنید.';
  if (status === 403) return 'دسترسی لازم برای انجام این عملیات وجود ندارد.';
  if (status === 404) return 'رکورد یا مسیر درخواستی یافت نشد.';
  if (status === 409) {
    if (code === 'version_conflict') {
      return 'این رکورد توسط نشست یا کاربر دیگری تغییر کرده است. لطفاً اطلاعات را تازه‌سازی کنید.';
    }
    if (code === 'request_in_progress') {
      return 'این درخواست هم‌اکنون در حال پردازش است. چند لحظه دیگر دوباره تلاش کنید.';
    }
    if (code === 'idempotency_key_conflict') {
      return 'تداخل در کلید یکتایی درخواست رخ داد.';
    }
    return 'تداخل هم‌زمانی رخ داد. لطفاً اطلاعات را تازه‌سازی کنید.';
  }
  return `خطا در ارتباط با سرور (کد ${status}).`;
}

function parseRetryAfterHeader(resp: Response): number | null {
  if (!resp.headers || typeof resp.headers.get !== 'function') return null;
  const raw = resp.headers.get('retry-after');
  if (!raw) return null;
  const parsed = Number(raw.trim());
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function assertPositiveId(value: number, label: string): number {
  if (!Number.isInteger(value) || value <= 0) {
    throw new TarazApiError(`شناسه ${label} نامعتبر است.`, { status: 400, code: 'invalid_id' });
  }
  return value;
}

async function parseTarazJson<T>(resp: Response): Promise<T> {
  const text = await resp.text();
  let parsed: Record<string, unknown> = {};
  if (text.trim()) {
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      throw new TarazApiError(
        text.trimStart().startsWith('<')
          ? 'پاسخ HTML از سرور دریافت شد. از نصب و فعال بودن افزونه تراز نسخه ۱.۳ مطمئن شوید.'
          : 'پاسخ دریافتی از سرور قابل پردازش نیست.',
        { status: resp.status || 500 },
      );
    }
  }
  if (!resp.ok || parsed.ok === false) {
    const code = typeof parsed.code === 'string' && parsed.code ? parsed.code : undefined;
    const errMsg =
      typeof parsed.error === 'string' && parsed.error
        ? parsed.error
        : typeof parsed.message === 'string' && parsed.message
          ? parsed.message
          : defaultHttpErrorMessage(resp.status, code);
    const currentOps =
      parsed.currentOps && typeof parsed.currentOps === 'object' && !Array.isArray(parsed.currentOps)
        ? (parsed.currentOps as OrderOps)
        : undefined;
    const currentIssue =
      parsed.currentIssue && typeof parsed.currentIssue === 'object' && !Array.isArray(parsed.currentIssue)
        ? (parsed.currentIssue as OrderIssue)
        : undefined;

    throw new TarazApiError(errMsg, {
      status: resp.status,
      code,
      currentOps,
      currentIssue,
      retryAfter: parseRetryAfterHeader(resp),
      payload: parsed,
    });
  }
  return parsed as unknown as T;
}

function buildQueryString(params: Record<string, string | number | boolean | undefined>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === '' || v === false) continue;
    sp.set(k, v === true ? '1' : String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : '';
}

async function safeTarazFetch(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (err) {
    if (err instanceof TarazApiError) throw err;
    const isTimeout =
      err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError');
    if (isTimeout) {
      throw new TarazApiError('زمان انتظار برای پاسخ سرور به پایان رسید. لطفاً دوباره تلاش کنید.', {
        status: 504,
        code: 'timeout',
      });
    }
    throw new TarazApiError('ارتباط با سرور برقرار نشد. اتصال اینترنت را بررسی و دوباره تلاش کنید.', {
      status: 0,
      code: 'network_error',
    });
  }
}

async function tarazApiRequest<T>(
  connection: StoreConnection,
  subPath: string,
  options: {
    method?: 'GET' | 'POST';
    body?: Record<string, unknown>;
    idempotencyKey?: string;
  } = {},
): Promise<T> {
  const method = options.method ?? 'GET';
  const cleanSub = subPath.startsWith('/') ? subPath : `/${subPath}`;
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    ...(options.idempotencyKey ? { 'X-Idempotency-Key': options.idempotencyKey } : {}),
  };

  // 1) Inside wp-admin plugin iframe: same-origin cookie + wp_rest nonce
  const wpCfg = getWpPluginConfig();
  if (wpCfg) {
    headers['X-WP-Nonce'] = wpCfg.nonce;
    const base = wpCfg.restUrl.replace(/\/+$/, '');
    const resp = await safeTarazFetch(`${base}${cleanSub}`, {
      method,
      credentials: 'same-origin',
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
    return parseTarazJson<T>(resp);
  }

  // 2) Native Android APK: direct CapacitorHttp to WordPress plugin with Bearer token
  const token = getAuthSessionToken();
  if (isNativeCapacitorApp()) {
    if (!connection.siteUrl || !token) {
      throw new Error('ابتدا با حساب مدیر وردپرس وارد شوید.');
    }
    headers.Authorization = `Bearer ${token}`;
    const base = connection.siteUrl.replace(/\/+$/, '');
    const resp = await safeTarazFetch(`${base}/wp-json/taraz/v1${cleanSub}`, {
      method,
      credentials: 'omit',
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
    return parseTarazJson<T>(resp);
  }

  // 3) Web app: authenticated Express proxy (/api/taraz/*)
  if (!token) {
    throw new Error('برای دسترسی به مدیریت وظایف، ابتدا با حساب وردپرس وارد شوید.');
  }
  headers.Authorization = `Bearer ${token}`;
  const resp = await safeTarazFetch(`/api/taraz${cleanSub}`, {
    method,
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  return parseTarazJson<T>(resp);
}

export function canUseTarazBackend(connection: StoreConnection): boolean {
  if (isWpPluginMode()) return true;
  if (connection.mode !== 'live') return false;
  if (connection.authMode !== 'wp-session') return false;
  return Boolean(connection.usesWpPlugin && getAuthSessionToken());
}

export async function fetchTasksMeta(connection: StoreConnection): Promise<TasksMeta> {
  return tarazApiRequest<TasksMeta>(connection, '/tasks/meta');
}

export async function fetchTasksList(
  connection: StoreConnection,
  query: TasksListQuery = {},
): Promise<TasksListResponse> {
  const qs = buildQueryString({
    page: query.page ?? 1,
    per_page: query.perPage ?? 50,
    status: query.status && query.status !== 'all' ? query.status : undefined,
    priority: query.priority && query.priority !== 'all' ? query.priority : undefined,
    category: query.category && query.category !== 'all' ? query.category : undefined,
    assignee_id: query.assigneeId && query.assigneeId !== 'all' ? query.assigneeId : undefined,
    linked_order_id:
      typeof query.linkedOrderId === 'number' && Number.isInteger(query.linkedOrderId) && query.linkedOrderId > 0
        ? query.linkedOrderId
        : undefined,
    overdue: query.overdue,
    date: query.date,
    date_from: query.dateFrom,
    date_to: query.dateTo,
    search: query.search?.trim() || undefined,
    only_deleted: query.onlyDeleted,
  });
  return tarazApiRequest<TasksListResponse>(connection, `/tasks${qs}`);
}

export async function createTask(
  connection: StoreConnection,
  payload: TaskUpsertPayload,
  clientRequestId?: string,
): Promise<{ ok: boolean; task: TaskItem }> {
  const idem = clientRequestId || generateClientRequestId('tsk');
  return tarazApiRequest(connection, '/tasks', {
    method: 'POST',
    idempotencyKey: idem,
    body: { ...payload, clientRequestId: idem },
  });
}

export async function updateTask(
  connection: StoreConnection,
  taskId: number,
  payload: Partial<TaskUpsertPayload>,
  clientRequestId?: string,
): Promise<{ ok: boolean; task: TaskItem }> {
  const idem = clientRequestId || generateClientRequestId('tsku');
  return tarazApiRequest(connection, `/tasks/${taskId}`, {
    method: 'POST',
    idempotencyKey: idem,
    body: { ...payload, clientRequestId: idem },
  });
}

export async function postponeTask(
  connection: StoreConnection,
  taskId: number,
  targetDate: string,
  reason = '',
  clientRequestId?: string,
): Promise<{ ok: boolean; task: TaskItem }> {
  const idem = clientRequestId || generateClientRequestId('tskp');
  return tarazApiRequest(connection, `/tasks/${taskId}/postpone`, {
    method: 'POST',
    idempotencyKey: idem,
    body: { targetDate, reason, clientRequestId: idem },
  });
}

export async function deleteTaskSoft(
  connection: StoreConnection,
  taskId: number,
): Promise<{ ok: boolean; taskId: number }> {
  return tarazApiRequest(connection, `/tasks/${taskId}/delete`, {
    method: 'POST',
    body: {},
  });
}

export async function fetchTaskHistory(
  connection: StoreConnection,
  taskId: number,
): Promise<TaskHistoryEntry[]> {
  const res = await tarazApiRequest<{ ok: boolean; history: TaskHistoryEntry[] }>(
    connection,
    `/tasks/${taskId}/history`,
  );
  return Array.isArray(res.history) ? res.history : [];
}

export async function materializeRecurringTasks(
  connection: StoreConnection,
  targetDate?: string,
): Promise<{ ok: boolean; created: number; targetDate: string }> {
  return tarazApiRequest(connection, '/tasks/materialize-recurring', {
    method: 'POST',
    body: targetDate ? { targetDate } : {},
  });
}

export async function addCustomTaskCategory(
  connection: StoreConnection,
  label: string,
): Promise<{ ok: boolean; categories: TaskCategory[] }> {
  return tarazApiRequest(connection, '/tasks/categories', {
    method: 'POST',
    body: { label },
  });
}

// --- Stage 2.2: Order Operations & Issues API Client ---

export async function fetchOrderDetail(
  connection: StoreConnection,
  orderId: number,
): Promise<OrderDetailResponse> {
  const safeId = assertPositiveId(orderId, 'سفارش');
  return tarazApiRequest<OrderDetailResponse>(connection, `/orders/${safeId}`);
}

export async function fetchOrderOpsBoard(
  connection: StoreConnection,
  query: OrderOpsBoardQuery = {},
): Promise<OrderOpsBoard> {
  const qs = buildQueryString({
    days: query.days,
    date_from: query.dateFrom,
    date_to: query.dateTo,
    op_status: query.opStatus && query.opStatus !== 'all' ? query.opStatus : undefined,
    wc_status: query.wcStatus && query.wcStatus !== 'all' ? query.wcStatus : undefined,
    fulfillment_type:
      query.fulfillmentType && query.fulfillmentType !== 'all' ? query.fulfillmentType : undefined,
    assignee_id: query.assigneeId && query.assigneeId !== 'all' ? query.assigneeId : undefined,
    has_open_issue: query.hasOpenIssue,
    issue_type: query.issueType && query.issueType !== 'all' ? query.issueType : undefined,
    search: query.search?.trim() || undefined,
  });
  return tarazApiRequest<OrderOpsBoard>(connection, `/order-ops/board${qs}`);
}

export async function updateOrderOps(
  connection: StoreConnection,
  orderId: number,
  payload: OrderOpsUpdatePayload,
  idempotencyKey?: string,
): Promise<OrderOpsMutationResponse> {
  const safeId = assertPositiveId(orderId, 'سفارش');
  const idem = idempotencyKey || generateClientRequestId('ops');
  return tarazApiRequest<OrderOpsMutationResponse>(connection, `/order-ops/${safeId}`, {
    method: 'POST',
    idempotencyKey: idem,
    body: { ...payload, clientRequestId: idem },
  });
}

export async function fetchOrderOpsHistory(
  connection: StoreConnection,
  orderId: number,
): Promise<OrderOpsHistory> {
  const safeId = assertPositiveId(orderId, 'سفارش');
  return tarazApiRequest<OrderOpsHistory>(connection, `/order-ops/${safeId}/history`);
}

export async function fetchOrderIssues(
  connection: StoreConnection,
  orderId: number,
  status?: OrderIssueStatus | 'all',
): Promise<OrderIssuesListResponse> {
  const safeId = assertPositiveId(orderId, 'سفارش');
  const qs = buildQueryString({
    status: status && status !== 'all' ? status : undefined,
  });
  return tarazApiRequest<OrderIssuesListResponse>(connection, `/order-ops/${safeId}/issues${qs}`);
}

export async function createOrderIssue(
  connection: StoreConnection,
  orderId: number,
  payload: OrderIssueCreatePayload,
  idempotencyKey?: string,
): Promise<OrderIssueMutationResponse> {
  const safeId = assertPositiveId(orderId, 'سفارش');
  const idem = idempotencyKey || generateClientRequestId('iss');
  return tarazApiRequest<OrderIssueMutationResponse>(connection, `/order-ops/${safeId}/issues`, {
    method: 'POST',
    idempotencyKey: idem,
    body: { ...payload, clientRequestId: idem },
  });
}

export async function updateOrderIssue(
  connection: StoreConnection,
  issueId: number,
  payload: OrderIssueUpdatePayload,
  idempotencyKey?: string,
): Promise<OrderIssueMutationResponse> {
  const safeId = assertPositiveId(issueId, 'مشکل');
  const idem = idempotencyKey || generateClientRequestId('issu');
  return tarazApiRequest<OrderIssueMutationResponse>(connection, `/order-ops/issues/${safeId}`, {
    method: 'POST',
    idempotencyKey: idem,
    body: { ...payload, clientRequestId: idem },
  });
}

// --- Stage 3: Financial Management & Profit API Client ---

export interface FinanceSummaryResponse {
  ok: boolean;
  currency: StoreCurrencyCode;
  storeTimezone: string;
  currentRole: 'owner' | 'manager';
  current: FinancePeriodSummary;
  previous: FinancePeriodSummary;
}

export interface FinanceExpensesQuery {
  dateFrom?: string;
  dateTo?: string;
  category?: ExpenseCategory | 'all';
  orderId?: number;
  search?: string;
  includeDeleted?: boolean;
}

export interface FinanceExpenseUpsertPayload {
  expectedVersion?: number;
  title?: string;
  amount?: number;
  expenseDate?: string;
  category?: ExpenseCategory;
  orderId?: number | null;
  referenceCode?: string;
  notes?: string;
}

export interface FinanceMiscIncomeQuery {
  dateFrom?: string;
  dateTo?: string;
  category?: MiscIncomeCategory | 'all';
  search?: string;
  includeDeleted?: boolean;
}

export interface FinanceMiscIncomeUpsertPayload {
  expectedVersion?: number;
  title?: string;
  amount?: number;
  incomeDate?: string;
  category?: MiscIncomeCategory;
  referenceCode?: string;
  notes?: string;
}

export interface FinanceItemCostsBatchResponse {
  ok: boolean;
  itemCosts: OrderItemCostRecord[];
  orderExtraCosts: Record<string, OrderExtraCosts>;
}

export interface FinanceOrderCostsResponse {
  ok: boolean;
  orderId: number;
  itemCosts: OrderItemCostRecord[];
  extraCosts: OrderExtraCosts;
  expenses: FinanceExpense[];
}

export interface FinanceOrderCostsSavePayload {
  items: Array<{
    productId: number;
    orderItemId?: number | null;
    quantity: number;
    unitPurchaseCost: number | null;
  }>;
  packagingCost?: number | null;
  shippingCost?: number | null;
  extraCost?: number | null;
}

export async function fetchFinanceSummary(
  connection: StoreConnection,
  dateFrom: string,
  dateTo: string,
): Promise<FinanceSummaryResponse> {
  const qs = buildQueryString({ date_from: dateFrom, date_to: dateTo });
  return tarazApiRequest<FinanceSummaryResponse>(connection, `/finance/summary${qs}`);
}

export async function fetchFinanceExpenses(
  connection: StoreConnection,
  query: FinanceExpensesQuery = {},
): Promise<{ ok: boolean; expenses: FinanceExpense[]; currentRole: 'owner' | 'manager' }> {
  const qs = buildQueryString({
    date_from: query.dateFrom,
    date_to: query.dateTo,
    category: query.category && query.category !== 'all' ? query.category : undefined,
    order_id: query.orderId,
    search: query.search?.trim() || undefined,
    include_deleted: query.includeDeleted,
  });
  return tarazApiRequest(connection, `/finance/expenses${qs}`);
}

export async function createFinanceExpense(
  connection: StoreConnection,
  payload: Required<Pick<FinanceExpenseUpsertPayload, 'title' | 'amount' | 'expenseDate' | 'category'>> &
    Omit<FinanceExpenseUpsertPayload, 'expectedVersion'>,
  idempotencyKey?: string,
): Promise<{ ok: boolean; expense: FinanceExpense }> {
  const idem = idempotencyKey || generateClientRequestId('exp');
  return tarazApiRequest(connection, '/finance/expenses', {
    method: 'POST',
    idempotencyKey: idem,
    body: { ...payload, clientRequestId: idem },
  });
}

export async function updateFinanceExpense(
  connection: StoreConnection,
  expenseId: number,
  payload: FinanceExpenseUpsertPayload,
  idempotencyKey?: string,
): Promise<{ ok: boolean; expense: FinanceExpense }> {
  const safeId = assertPositiveId(expenseId, 'هزینه');
  const idem = idempotencyKey || generateClientRequestId('expu');
  return tarazApiRequest(connection, `/finance/expenses/${safeId}`, {
    method: 'POST',
    idempotencyKey: idem,
    body: { ...payload, clientRequestId: idem },
  });
}

export async function deleteFinanceExpense(
  connection: StoreConnection,
  expenseId: number,
  expectedVersion?: number,
): Promise<{ ok: boolean; expense: FinanceExpense }> {
  const safeId = assertPositiveId(expenseId, 'هزینه');
  const idem = generateClientRequestId('expd');
  return tarazApiRequest(connection, `/finance/expenses/${safeId}/delete`, {
    method: 'POST',
    idempotencyKey: idem,
    body: { ...(expectedVersion ? { expectedVersion } : {}), clientRequestId: idem },
  });
}

export async function restoreFinanceExpense(
  connection: StoreConnection,
  expenseId: number,
  expectedVersion?: number,
): Promise<{ ok: boolean; expense: FinanceExpense }> {
  const safeId = assertPositiveId(expenseId, 'هزینه');
  const idem = generateClientRequestId('expr');
  return tarazApiRequest(connection, `/finance/expenses/${safeId}/restore`, {
    method: 'POST',
    idempotencyKey: idem,
    body: { ...(expectedVersion ? { expectedVersion } : {}), clientRequestId: idem },
  });
}

export async function fetchFinanceExpenseHistory(
  connection: StoreConnection,
  expenseId: number,
): Promise<FinanceHistoryEntry[]> {
  const safeId = assertPositiveId(expenseId, 'هزینه');
  const res = await tarazApiRequest<{ ok: boolean; history: FinanceHistoryEntry[] }>(
    connection,
    `/finance/expenses/${safeId}/history`,
  );
  return Array.isArray(res.history) ? res.history : [];
}

export async function fetchFinanceMiscIncome(
  connection: StoreConnection,
  query: FinanceMiscIncomeQuery = {},
): Promise<{ ok: boolean; items: FinanceMiscIncome[]; currentRole: 'owner' | 'manager' }> {
  const qs = buildQueryString({
    date_from: query.dateFrom,
    date_to: query.dateTo,
    category: query.category && query.category !== 'all' ? query.category : undefined,
    search: query.search?.trim() || undefined,
    include_deleted: query.includeDeleted,
  });
  const res = await tarazApiRequest<{
    ok: boolean;
    items?: FinanceMiscIncome[];
    miscIncome?: FinanceMiscIncome[];
    currentRole?: 'owner' | 'manager';
  }>(connection, `/finance/misc-income${qs}`);
  const items = Array.isArray(res.miscIncome)
    ? res.miscIncome
    : Array.isArray(res.items)
      ? res.items
      : [];
  return {
    ok: Boolean(res.ok),
    items,
    currentRole: res.currentRole ?? 'owner',
  };
}

function normalizeMiscIncomeResponse(res: {
  ok: boolean;
  item?: FinanceMiscIncome;
  income?: FinanceMiscIncome;
}): { ok: boolean; item: FinanceMiscIncome } {
  const item = (res.income ?? res.item) as FinanceMiscIncome;
  return { ok: Boolean(res.ok), item };
}

export async function createFinanceMiscIncome(
  connection: StoreConnection,
  payload: Required<Pick<FinanceMiscIncomeUpsertPayload, 'title' | 'amount' | 'incomeDate' | 'category'>> &
    Omit<FinanceMiscIncomeUpsertPayload, 'expectedVersion'>,
  idempotencyKey?: string,
): Promise<{ ok: boolean; item: FinanceMiscIncome }> {
  const idem = idempotencyKey || generateClientRequestId('inc');
  const res = await tarazApiRequest<{ ok: boolean; item?: FinanceMiscIncome; income?: FinanceMiscIncome }>(
    connection,
    '/finance/misc-income',
    {
      method: 'POST',
      idempotencyKey: idem,
      body: { ...payload, clientRequestId: idem },
    },
  );
  return normalizeMiscIncomeResponse(res);
}

export async function updateFinanceMiscIncome(
  connection: StoreConnection,
  incomeId: number,
  payload: FinanceMiscIncomeUpsertPayload,
  idempotencyKey?: string,
): Promise<{ ok: boolean; item: FinanceMiscIncome }> {
  const safeId = assertPositiveId(incomeId, 'درآمد');
  const idem = idempotencyKey || generateClientRequestId('incu');
  const res = await tarazApiRequest<{ ok: boolean; item?: FinanceMiscIncome; income?: FinanceMiscIncome }>(
    connection,
    `/finance/misc-income/${safeId}`,
    {
      method: 'POST',
      idempotencyKey: idem,
      body: { ...payload, clientRequestId: idem },
    },
  );
  return normalizeMiscIncomeResponse(res);
}

export async function deleteFinanceMiscIncome(
  connection: StoreConnection,
  incomeId: number,
  expectedVersion?: number,
): Promise<{ ok: boolean; item: FinanceMiscIncome }> {
  const safeId = assertPositiveId(incomeId, 'درآمد');
  const idem = generateClientRequestId('incd');
  const res = await tarazApiRequest<{ ok: boolean; item?: FinanceMiscIncome; income?: FinanceMiscIncome }>(
    connection,
    `/finance/misc-income/${safeId}/delete`,
    {
      method: 'POST',
      idempotencyKey: idem,
      body: { ...(expectedVersion ? { expectedVersion } : {}), clientRequestId: idem },
    },
  );
  return normalizeMiscIncomeResponse(res);
}

export async function restoreFinanceMiscIncome(
  connection: StoreConnection,
  incomeId: number,
  expectedVersion?: number,
): Promise<{ ok: boolean; item: FinanceMiscIncome }> {
  const safeId = assertPositiveId(incomeId, 'درآمد');
  const idem = generateClientRequestId('incr');
  const res = await tarazApiRequest<{ ok: boolean; item?: FinanceMiscIncome; income?: FinanceMiscIncome }>(
    connection,
    `/finance/misc-income/${safeId}/restore`,
    {
      method: 'POST',
      idempotencyKey: idem,
      body: { ...(expectedVersion ? { expectedVersion } : {}), clientRequestId: idem },
    },
  );
  return normalizeMiscIncomeResponse(res);
}

export async function fetchFinanceMiscIncomeHistory(
  connection: StoreConnection,
  incomeId: number,
): Promise<FinanceHistoryEntry[]> {
  const safeId = assertPositiveId(incomeId, 'درآمد');
  const res = await tarazApiRequest<{ ok: boolean; history: FinanceHistoryEntry[] }>(
    connection,
    `/finance/misc-income/${safeId}/history`,
  );
  return Array.isArray(res.history) ? res.history : [];
}

export async function fetchFinanceItemCosts(
  connection: StoreConnection,
  orderIds?: number[],
): Promise<FinanceItemCostsBatchResponse> {
  const qs =
    orderIds && orderIds.length > 0
      ? buildQueryString({ order_ids: orderIds.slice(0, 250).join(',') })
      : '';
  return tarazApiRequest<FinanceItemCostsBatchResponse>(connection, `/finance/item-costs${qs}`);
}

export async function fetchOrderCosts(
  connection: StoreConnection,
  orderId: number,
): Promise<FinanceOrderCostsResponse> {
  const safeId = assertPositiveId(orderId, 'سفارش');
  return tarazApiRequest<FinanceOrderCostsResponse>(connection, `/finance/orders/${safeId}/costs`);
}

export async function saveOrderCosts(
  connection: StoreConnection,
  orderId: number,
  payload: FinanceOrderCostsSavePayload,
  idempotencyKey?: string,
): Promise<FinanceOrderCostsResponse> {
  const safeId = assertPositiveId(orderId, 'سفارش');
  const idem = idempotencyKey || generateClientRequestId('cost');
  return tarazApiRequest<FinanceOrderCostsResponse>(connection, `/finance/orders/${safeId}/costs`, {
    method: 'POST',
    idempotencyKey: idem,
    body: { ...payload, clientRequestId: idem },
  });
}

// --- Stage 4: Procurement, Suppliers, Purchase Invoices & Payments API Client ---

export interface SupplierUpsertPayload {
  expectedVersion?: number;
  name: string;
  contactName?: string;
  phone?: string;
  address?: string;
  notes?: string;
  isActive?: boolean;
}

export interface PurchasesQuery {
  supplierId?: number;
  status?: PurchaseStatus | 'all';
  dateFrom?: string;
  dateTo?: string;
  search?: string;
}

export interface PurchaseCreatePayload {
  supplierId: number;
  invoiceNumber?: string;
  purchaseDate: string;
  status?: 'draft' | 'confirmed' | 'paid';
  discountTotal?: number;
  shippingCost?: number;
  otherCosts?: number;
  paidAmount?: number;
  paymentMethod?: SupplierPaymentMethod;
  paymentReference?: string;
  notes?: string;
  items: PurchaseItemInput[];
}

export interface PurchaseUpdatePayload {
  expectedVersion?: number;
  supplierId?: number;
  invoiceNumber?: string;
  purchaseDate?: string;
  discountTotal?: number;
  shippingCost?: number;
  otherCosts?: number;
  notes?: string;
  items: PurchaseItemInput[];
}

export interface SupplierPaymentCreatePayload {
  amount: number;
  paymentDate: string;
  paymentMethod: SupplierPaymentMethod;
  referenceCode?: string;
  notes?: string;
}

export async function fetchSuppliers(
  connection: StoreConnection,
  search?: string,
): Promise<Supplier[]> {
  const qs = buildQueryString({ search: search?.trim() || undefined });
  const res = await tarazApiRequest<{ ok: boolean; suppliers: Supplier[] }>(
    connection,
    `/procurement/suppliers${qs}`,
  );
  return Array.isArray(res.suppliers) ? res.suppliers : [];
}

export async function createSupplier(
  connection: StoreConnection,
  payload: Omit<SupplierUpsertPayload, 'expectedVersion'>,
  idempotencyKey?: string,
): Promise<{ ok: boolean; supplier: Supplier }> {
  const idem = idempotencyKey || generateClientRequestId('sup');
  return tarazApiRequest(connection, '/procurement/suppliers', {
    method: 'POST',
    idempotencyKey: idem,
    body: { ...payload, clientRequestId: idem },
  });
}

export async function updateSupplier(
  connection: StoreConnection,
  supplierId: number,
  payload: Partial<SupplierUpsertPayload>,
  idempotencyKey?: string,
): Promise<{ ok: boolean; supplier: Supplier }> {
  const safeId = assertPositiveId(supplierId, 'تأمین‌کننده');
  const idem = idempotencyKey || generateClientRequestId('supu');
  return tarazApiRequest(connection, `/procurement/suppliers/${safeId}`, {
    method: 'POST',
    idempotencyKey: idem,
    body: { ...payload, clientRequestId: idem },
  });
}

export async function fetchSupplierHistory(
  connection: StoreConnection,
  supplierId: number,
): Promise<FinanceHistoryEntry[]> {
  const safeId = assertPositiveId(supplierId, 'تأمین‌کننده');
  const res = await tarazApiRequest<{ ok: boolean; history: FinanceHistoryEntry[] }>(
    connection,
    `/procurement/suppliers/${safeId}/history`,
  );
  return Array.isArray(res.history) ? res.history : [];
}

export async function fetchPurchases(
  connection: StoreConnection,
  query: PurchasesQuery = {},
): Promise<PurchaseInvoice[]> {
  const qs = buildQueryString({
    supplier_id: query.supplierId,
    status: query.status && query.status !== 'all' ? query.status : undefined,
    date_from: query.dateFrom,
    date_to: query.dateTo,
    search: query.search?.trim() || undefined,
  });
  const res = await tarazApiRequest<{ ok: boolean; purchases: PurchaseInvoice[] }>(
    connection,
    `/procurement/purchases${qs}`,
  );
  return Array.isArray(res.purchases) ? res.purchases : [];
}

export async function fetchPurchase(
  connection: StoreConnection,
  purchaseId: number,
): Promise<PurchaseInvoice> {
  const safeId = assertPositiveId(purchaseId, 'فاکتور خرید');
  const res = await tarazApiRequest<{ ok: boolean; purchase: PurchaseInvoice }>(
    connection,
    `/procurement/purchases/${safeId}`,
  );
  return res.purchase;
}

export async function createPurchase(
  connection: StoreConnection,
  payload: PurchaseCreatePayload,
  idempotencyKey?: string,
): Promise<{ ok: boolean; purchase: PurchaseInvoice }> {
  const idem = idempotencyKey || generateClientRequestId('pur');
  return tarazApiRequest(connection, '/procurement/purchases', {
    method: 'POST',
    idempotencyKey: idem,
    body: { ...payload, clientRequestId: idem },
  });
}

export async function updatePurchase(
  connection: StoreConnection,
  purchaseId: number,
  payload: PurchaseUpdatePayload,
  idempotencyKey?: string,
): Promise<{ ok: boolean; purchase: PurchaseInvoice }> {
  const safeId = assertPositiveId(purchaseId, 'فاکتور خرید');
  const idem = idempotencyKey || generateClientRequestId('puru');
  return tarazApiRequest(connection, `/procurement/purchases/${safeId}`, {
    method: 'POST',
    idempotencyKey: idem,
    body: { ...payload, clientRequestId: idem },
  });
}

export async function changePurchaseStatus(
  connection: StoreConnection,
  purchaseId: number,
  status: PurchaseStatus,
  expectedVersion?: number,
): Promise<{ ok: boolean; purchase: PurchaseInvoice }> {
  const safeId = assertPositiveId(purchaseId, 'فاکتور خرید');
  const idem = generateClientRequestId('purs');
  return tarazApiRequest(connection, `/procurement/purchases/${safeId}/status`, {
    method: 'POST',
    idempotencyKey: idem,
    body: { status, ...(expectedVersion ? { expectedVersion } : {}), clientRequestId: idem },
  });
}

export async function fetchPurchaseHistory(
  connection: StoreConnection,
  purchaseId: number,
): Promise<FinanceHistoryEntry[]> {
  const safeId = assertPositiveId(purchaseId, 'فاکتور خرید');
  const res = await tarazApiRequest<{ ok: boolean; history: FinanceHistoryEntry[] }>(
    connection,
    `/procurement/purchases/${safeId}/history`,
  );
  return Array.isArray(res.history) ? res.history : [];
}

export async function fetchSupplierPayments(
  connection: StoreConnection,
  filter: { supplierId?: number; purchaseId?: number } = {},
): Promise<SupplierPayment[]> {
  const qs = buildQueryString({
    supplier_id: filter.supplierId,
    purchase_id: filter.purchaseId,
  });
  const res = await tarazApiRequest<{ ok: boolean; payments: SupplierPayment[] }>(
    connection,
    `/procurement/payments${qs}`,
  );
  return Array.isArray(res.payments) ? res.payments : [];
}

export async function createSupplierPayment(
  connection: StoreConnection,
  purchaseId: number,
  payload: SupplierPaymentCreatePayload,
  idempotencyKey?: string,
): Promise<{ ok: boolean; payment: SupplierPayment; purchase: PurchaseInvoice }> {
  const safeId = assertPositiveId(purchaseId, 'فاکتور خرید');
  const idem = idempotencyKey || generateClientRequestId('spay');
  return tarazApiRequest(connection, `/procurement/purchases/${safeId}/payments`, {
    method: 'POST',
    idempotencyKey: idem,
    body: { ...payload, clientRequestId: idem },
  });
}

export async function deleteSupplierPayment(
  connection: StoreConnection,
  paymentId: number,
): Promise<{ ok: boolean; paymentId: number; purchaseId: number }> {
  const safeId = assertPositiveId(paymentId, 'پرداخت');
  const idem = generateClientRequestId('spayd');
  return tarazApiRequest(connection, `/procurement/payments/${safeId}/delete`, {
    method: 'POST',
    idempotencyKey: idem,
    body: { clientRequestId: idem },
  });
}

export async function fetchProductCostHistory(
  connection: StoreConnection,
): Promise<ProductPurchaseHistoryEntry[]> {
  const res = await tarazApiRequest<{ ok: boolean; history: ProductPurchaseHistoryEntry[] }>(
    connection,
    '/procurement/product-cost-history',
  );
  return Array.isArray(res.history) ? res.history : [];
}

export async function applyPurchaseCostsToOrders(
  connection: StoreConnection,
): Promise<{ ok: boolean; updatedCount: number }> {
  const idem = generateClientRequestId('papply');
  return tarazApiRequest(connection, '/procurement/apply-costs-to-orders', {
    method: 'POST',
    idempotencyKey: idem,
    body: { clientRequestId: idem },
  });
}

// --- Stage 5: Internal Warehouse Ledger, Waste/Discrepancies & Reconciliation Client ---

export interface InventoryMovementsQuery {
  productId?: number;
  movementType?: InventoryMovementType | 'all';
  direction?: InventoryMovementDirection | 'all';
  referenceType?: InventoryReferenceType | 'all';
  referenceId?: number;
  dateFrom?: string;
  dateTo?: string;
  search?: string;
  limit?: number;
}

export interface InventoryMovementCreatePayload {
  wcProductId?: number | null;
  productName: string;
  sku?: string;
  movementType: Exclude<InventoryMovementType, 'purchase_reversal'>;
  quantity: number;
  movementDate?: string;
  referenceType?: InventoryReferenceType;
  referenceId?: number | null;
  referenceCode?: string;
  notes?: string;
}

export interface InventoryIssueCreatePayload {
  wcProductId?: number | null;
  productName: string;
  sku?: string;
  issueType: InventoryIssueType;
  quantity: number;
  description: string;
  attachmentId?: number | null;
  attachmentUrl?: string;
  adjustmentMovementType?: 'waste_out' | 'adjustment_out' | 'adjustment_in' | '';
}

export interface InventoryIssueUpdatePayload {
  expectedVersion?: number;
  status?: InventoryIssueStatus;
  resolutionNote?: string;
  adjustmentMovementType?: 'waste_out' | 'adjustment_out' | 'adjustment_in' | '';
}

export interface InventoryReconciliationResponse {
  ok: boolean;
  observedAt: string;
  lastOkalaRun: OkalaSyncRun | null;
  items: Array<{
    wcProductId: number;
    productName: string;
    sku: string;
    internalStock: number;
    wcStock: number | null;
    variance: number | null;
    totalIn: number;
    totalOut: number;
    wasteQty: number;
    issueCount: number;
    lastMovementAt: string | null;
  }>;
}

export async function fetchInventoryMovements(
  connection: StoreConnection,
  query: InventoryMovementsQuery = {},
): Promise<InventoryMovement[]> {
  const qs = buildQueryString({
    product_id: query.productId,
    movement_type: query.movementType && query.movementType !== 'all' ? query.movementType : undefined,
    direction: query.direction && query.direction !== 'all' ? query.direction : undefined,
    reference_type: query.referenceType && query.referenceType !== 'all' ? query.referenceType : undefined,
    reference_id: query.referenceId,
    date_from: query.dateFrom,
    date_to: query.dateTo,
    search: query.search?.trim() || undefined,
    limit: query.limit,
  });
  const res = await tarazApiRequest<{ ok: boolean; movements: InventoryMovement[] }>(
    connection,
    `/inventory/movements${qs}`,
  );
  return Array.isArray(res.movements) ? res.movements : [];
}

export async function createInventoryMovement(
  connection: StoreConnection,
  payload: InventoryMovementCreatePayload,
  idempotencyKey?: string,
): Promise<{ ok: boolean; movement: InventoryMovement }> {
  const idem = idempotencyKey || generateClientRequestId('invm');
  return tarazApiRequest(connection, '/inventory/movements', {
    method: 'POST',
    idempotencyKey: idem,
    body: { ...payload, clientRequestId: idem },
  });
}

export async function reverseInventoryMovement(
  connection: StoreConnection,
  movementId: number,
  reason: string,
  expectedVersion?: number,
  idempotencyKey?: string,
): Promise<{ ok: boolean; original: InventoryMovement; reversal: InventoryMovement }> {
  const safeId = assertPositiveId(movementId, 'گردش انبار');
  const idem = idempotencyKey || generateClientRequestId('invrev');
  return tarazApiRequest(connection, `/inventory/movements/${safeId}/reverse`, {
    method: 'POST',
    idempotencyKey: idem,
    body: {
      reason,
      ...(expectedVersion ? { expectedVersion } : {}),
      clientRequestId: idem,
    },
  });
}

export async function fetchInventoryMovementHistory(
  connection: StoreConnection,
  movementId: number,
): Promise<FinanceHistoryEntry[]> {
  const safeId = assertPositiveId(movementId, 'گردش انبار');
  const res = await tarazApiRequest<{ ok: boolean; history: FinanceHistoryEntry[] }>(
    connection,
    `/inventory/movements/${safeId}/history`,
  );
  return Array.isArray(res.history) ? res.history : [];
}

export async function receivePurchaseToWarehouse(
  connection: StoreConnection,
  purchaseId: number,
  payload: { movementDate?: string; notes?: string } = {},
  idempotencyKey?: string,
): Promise<{
  ok: boolean;
  purchaseId: number;
  createdCount: number;
  alreadyReceivedCount: number;
  movements: InventoryMovement[];
}> {
  const safeId = assertPositiveId(purchaseId, 'فاکتور خرید');
  const idem = idempotencyKey || generateClientRequestId('invpur');
  return tarazApiRequest(connection, `/inventory/purchases/${safeId}/receive`, {
    method: 'POST',
    idempotencyKey: idem,
    body: { ...payload, clientRequestId: idem },
  });
}

export async function reversePurchaseReceiptInWarehouse(
  connection: StoreConnection,
  purchaseId: number,
  reason: string,
): Promise<{ ok: boolean; reversedCount: number; movements: InventoryMovement[] }> {
  const safeId = assertPositiveId(purchaseId, 'فاکتور خرید');
  const idem = generateClientRequestId('invprev');
  return tarazApiRequest(connection, `/inventory/purchases/${safeId}/reverse`, {
    method: 'POST',
    idempotencyKey: idem,
    body: { reason, clientRequestId: idem },
  });
}

export async function dispatchOrderFromWarehouse(
  connection: StoreConnection,
  orderId: number,
  payload: { movementDate?: string; notes?: string } = {},
  idempotencyKey?: string,
): Promise<{
  ok: boolean;
  orderId: number;
  createdCount: number;
  alreadyDispatchedCount: number;
  movements: InventoryMovement[];
}> {
  const safeId = assertPositiveId(orderId, 'سفارش');
  const idem = idempotencyKey || generateClientRequestId('invord');
  return tarazApiRequest(connection, `/inventory/orders/${safeId}/dispatch`, {
    method: 'POST',
    idempotencyKey: idem,
    body: { ...payload, clientRequestId: idem },
  });
}

export async function returnOrderItemToWarehouse(
  connection: StoreConnection,
  orderId: number,
  payload: { wcProductId?: number | null; productName: string; sku?: string; quantity: number; notes?: string },
  idempotencyKey?: string,
): Promise<{ ok: boolean; movement: InventoryMovement }> {
  const safeId = assertPositiveId(orderId, 'سفارش');
  const idem = idempotencyKey || generateClientRequestId('invret');
  return tarazApiRequest(connection, `/inventory/orders/${safeId}/return`, {
    method: 'POST',
    idempotencyKey: idem,
    body: { ...payload, clientRequestId: idem },
  });
}

export async function fetchInventoryIssues(
  connection: StoreConnection,
  query: { status?: InventoryIssueStatus | 'all'; issueType?: InventoryIssueType | 'all'; productId?: number } = {},
): Promise<InventoryIssue[]> {
  const qs = buildQueryString({
    status: query.status && query.status !== 'all' ? query.status : undefined,
    issue_type: query.issueType && query.issueType !== 'all' ? query.issueType : undefined,
    product_id: query.productId,
  });
  const res = await tarazApiRequest<{ ok: boolean; issues: InventoryIssue[] }>(
    connection,
    `/inventory/issues${qs}`,
  );
  return Array.isArray(res.issues) ? res.issues : [];
}

export async function createInventoryIssue(
  connection: StoreConnection,
  payload: InventoryIssueCreatePayload,
  idempotencyKey?: string,
): Promise<{ ok: boolean; issue: InventoryIssue }> {
  const idem = idempotencyKey || generateClientRequestId('invis');
  return tarazApiRequest(connection, '/inventory/issues', {
    method: 'POST',
    idempotencyKey: idem,
    body: { ...payload, clientRequestId: idem },
  });
}

export async function updateInventoryIssue(
  connection: StoreConnection,
  issueId: number,
  payload: InventoryIssueUpdatePayload,
): Promise<{ ok: boolean; issue: InventoryIssue }> {
  const safeId = assertPositiveId(issueId, 'مورد ضایعات');
  const idem = generateClientRequestId('invisu');
  return tarazApiRequest(connection, `/inventory/issues/${safeId}`, {
    method: 'POST',
    idempotencyKey: idem,
    body: { ...payload, clientRequestId: idem },
  });
}

export async function fetchInventoryIssueHistory(
  connection: StoreConnection,
  issueId: number,
): Promise<FinanceHistoryEntry[]> {
  const safeId = assertPositiveId(issueId, 'مورد ضایعات');
  const res = await tarazApiRequest<{ ok: boolean; history: FinanceHistoryEntry[] }>(
    connection,
    `/inventory/issues/${safeId}/history`,
  );
  return Array.isArray(res.history) ? res.history : [];
}

export async function uploadInventoryIssueImage(
  connection: StoreConnection,
  dataUrl: string,
): Promise<{ ok: boolean; attachmentId: number; attachmentUrl: string }> {
  return tarazApiRequest(connection, '/inventory/issues/upload', {
    method: 'POST',
    body: { dataUrl },
  });
}

export async function fetchInventoryReconciliation(
  connection: StoreConnection,
): Promise<InventoryReconciliationResponse> {
  return tarazApiRequest<InventoryReconciliationResponse>(connection, '/inventory/reconciliation');
}

export async function fetchOkalaRuns(
  connection: StoreConnection,
  limit = 10,
): Promise<OkalaSyncRun[]> {
  const res = await tarazApiRequest<{ ok: boolean; runs: Array<Record<string, unknown>> }>(
    connection,
    `/okala/runs?limit=${Math.max(1, Math.min(50, Math.floor(limit)))}`,
  );
  if (!Array.isArray(res.runs)) return [];
  return res.runs.map((r) => ({
    id: Number(r.id) || 0,
    status: String(r.status ?? 'unknown'),
    startedAt: String(r.started_at ?? r.startedAt ?? ''),
    finishedAt: r.finished_at || r.finishedAt ? String(r.finished_at ?? r.finishedAt) : null,
    nextExpectedAt:
      r.next_expected_at || r.nextExpectedAt ? String(r.next_expected_at ?? r.nextExpectedAt) : null,
    checkedCount: Number(r.checked_count ?? r.checkedCount) || 0,
    updatedCount: Number(r.updated_count ?? r.updatedCount) || 0,
    stockChangedCount: Number(r.stock_changed_count ?? r.stockChangedCount) || 0,
    errorCount: Number(r.error_count ?? r.errorCount) || 0,
    summaryText: String(r.summary_text ?? r.summaryText ?? ''),
  }));
}

export type { InventoryReconciliationRow };

