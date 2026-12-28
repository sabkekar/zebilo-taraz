import type {
  PaginationMeta,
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

async function parseTarazJson<T>(resp: Response): Promise<T> {
  const text = await resp.text();
  let parsed: Record<string, unknown> = {};
  if (text.trim()) {
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      throw new Error(
        text.trimStart().startsWith('<')
          ? 'پاسخ HTML از سرور دریافت شد. از نصب و فعال بودن افزونه تراز نسخه ۱.۲ مطمئن شوید.'
          : 'پاسخ دریافتی از سرور قابل پردازش نیست.',
      );
    }
  }
  if (!resp.ok || parsed.ok === false) {
    const errMsg =
      typeof parsed.error === 'string' && parsed.error
        ? parsed.error
        : typeof parsed.message === 'string' && parsed.message
          ? parsed.message
          : `خطا در ارتباط با سرور (کد ${resp.status}).`;
    throw new Error(errMsg);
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
