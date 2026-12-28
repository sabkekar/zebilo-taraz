import type {
  Order,
  OrderFulfillmentType,
  OrderIssue,
  OrderIssueFlags,
  OrderIssueSeverity,
  OrderIssueStatus,
  OrderIssueType,
  OrderOpStatus,
  OrderOps,
  OrderOpsBoard,
  OrderOpsHistory,
  OrderStatus,
  PaginationMeta,
  StorageEngineMode,
  StoreConnection,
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
    const resp = await fetch(`${base}${cleanSub}`, {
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
    const resp = await fetch(`${base}/wp-json/taraz/v1${cleanSub}`, {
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
  const resp = await fetch(`/api/taraz${cleanSub}`, {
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

