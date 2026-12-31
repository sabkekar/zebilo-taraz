/**
 * Pure allowlist and forwarding helpers for the Express `/api/taraz/*` proxy.
 * Strictly separates Stage 2.2 order-ops routes and read-only `GET /orders/{id}`
 * from unauthorized WordPress endpoints and disallowed HTTP methods.
 */

export type AllowedProxyMethod = 'GET' | 'POST';

export interface TarazProxyRouteMatch {
  allowed: true;
  group: 'tasks' | 'orders' | 'order-ops' | 'finance' | 'procurement';
  method: AllowedProxyMethod;
  subPath: string;
}

export interface TarazProxyRouteRejected {
  allowed: false;
  reason: string;
}

export type TarazProxyMatchResult = TarazProxyRouteMatch | TarazProxyRouteRejected;

const POSITIVE_ID_RE = '[1-9]\\d*';
const ORDER_GET_RE = new RegExp(`^/orders/${POSITIVE_ID_RE}$`);
const ORDER_OPS_BOARD_RE = /^\/order-ops\/board$/;
const ORDER_OPS_UPDATE_RE = new RegExp(`^/order-ops/${POSITIVE_ID_RE}$`);
const ORDER_OPS_HISTORY_RE = new RegExp(`^/order-ops/${POSITIVE_ID_RE}/history$`);
const ORDER_OPS_ISSUES_RE = new RegExp(`^/order-ops/${POSITIVE_ID_RE}/issues$`);
const ORDER_OPS_ISSUE_UPDATE_RE = new RegExp(`^/order-ops/issues/${POSITIVE_ID_RE}$`);

const FINANCE_SUMMARY_RE = /^\/finance\/summary$/;
const FINANCE_EXPENSES_RE = /^\/finance\/expenses$/;
const FINANCE_EXPENSE_ID_RE = new RegExp(`^/finance/expenses/${POSITIVE_ID_RE}$`);
const FINANCE_EXPENSE_ACTION_RE = new RegExp(`^/finance/expenses/${POSITIVE_ID_RE}/(?:delete|restore)$`);
const FINANCE_EXPENSE_HISTORY_RE = new RegExp(`^/finance/expenses/${POSITIVE_ID_RE}/history$`);
const FINANCE_INCOME_RE = /^\/finance\/misc-income$/;
const FINANCE_INCOME_ID_RE = new RegExp(`^/finance/misc-income/${POSITIVE_ID_RE}$`);
const FINANCE_INCOME_ACTION_RE = new RegExp(`^/finance/misc-income/${POSITIVE_ID_RE}/(?:delete|restore)$`);
const FINANCE_INCOME_HISTORY_RE = new RegExp(`^/finance/misc-income/${POSITIVE_ID_RE}/history$`);
const FINANCE_ITEM_COSTS_RE = /^\/finance\/item-costs$/;
const FINANCE_ORDER_COSTS_RE = new RegExp(`^/finance/orders/${POSITIVE_ID_RE}/costs$`);

const PROC_SUPPLIERS_RE = /^\/procurement\/suppliers$/;
const PROC_SUPPLIER_ID_RE = new RegExp(`^/procurement/suppliers/${POSITIVE_ID_RE}$`);
const PROC_SUPPLIER_HISTORY_RE = new RegExp(`^/procurement/suppliers/${POSITIVE_ID_RE}/history$`);
const PROC_PURCHASES_RE = /^\/procurement\/purchases$/;
const PROC_PURCHASE_ID_RE = new RegExp(`^/procurement/purchases/${POSITIVE_ID_RE}$`);
const PROC_PURCHASE_STATUS_RE = new RegExp(`^/procurement/purchases/${POSITIVE_ID_RE}/status$`);
const PROC_PURCHASE_HISTORY_RE = new RegExp(`^/procurement/purchases/${POSITIVE_ID_RE}/history$`);
const PROC_PURCHASE_PAYMENTS_RE = new RegExp(`^/procurement/purchases/${POSITIVE_ID_RE}/payments$`);
const PROC_PAYMENTS_RE = /^\/procurement\/payments$/;
const PROC_PAYMENT_DELETE_RE = new RegExp(`^/procurement/payments/${POSITIVE_ID_RE}/delete$`);
const PROC_COST_HISTORY_RE = /^\/procurement\/product-cost-history$/;
const PROC_APPLY_COSTS_RE = /^\/procurement\/apply-costs-to-orders$/;

const UNSAFE_PATH_RE = /(?:\.\.|\\|%|\s|\/\/|\?|#|\0)/;

/**
 * Validate whether an incoming Express proxy request `(method, subPath)` is allowed
 * to be forwarded to `/wp-json/taraz/v1{subPath}`.
 */
export function matchTarazProxyRoute(rawMethod: string, rawSubPath: string): TarazProxyMatchResult {
  const method = String(rawMethod || '').trim().toUpperCase();
  const subPath = String(rawSubPath || '');

  if (method !== 'GET' && method !== 'POST') {
    return { allowed: false, reason: 'method_not_allowed' };
  }

  if (!subPath || !subPath.startsWith('/') || UNSAFE_PATH_RE.test(subPath)) {
    return { allowed: false, reason: 'unsafe_or_empty_path' };
  }

  // Existing Stage 2.1 task routes (backward compatible for GET/POST under /tasks).
  if (subPath === '/tasks' || subPath.startsWith('/tasks/')) {
    return { allowed: true, group: 'tasks', method, subPath };
  }

  // Strict read-only single order endpoint: GET /orders/{positive-int} ONLY.
  if (ORDER_GET_RE.test(subPath)) {
    if (method !== 'GET') {
      return { allowed: false, reason: 'order_detail_read_only' };
    }
    return { allowed: true, group: 'orders', method: 'GET', subPath };
  }

  // Strict Stage 2.2 order-ops endpoints (exact route & method matching).
  if (ORDER_OPS_BOARD_RE.test(subPath)) {
    return method === 'GET'
      ? { allowed: true, group: 'order-ops', method: 'GET', subPath }
      : { allowed: false, reason: 'method_not_allowed' };
  }

  if (ORDER_OPS_HISTORY_RE.test(subPath)) {
    return method === 'GET'
      ? { allowed: true, group: 'order-ops', method: 'GET', subPath }
      : { allowed: false, reason: 'method_not_allowed' };
  }

  if (ORDER_OPS_ISSUES_RE.test(subPath)) {
    return { allowed: true, group: 'order-ops', method, subPath };
  }

  if (ORDER_OPS_UPDATE_RE.test(subPath) || ORDER_OPS_ISSUE_UPDATE_RE.test(subPath)) {
    return method === 'POST'
      ? { allowed: true, group: 'order-ops', method: 'POST', subPath }
      : { allowed: false, reason: 'method_not_allowed' };
  }

  // Strict Stage 3 finance endpoints (exact route & method matching).
  if (
    FINANCE_SUMMARY_RE.test(subPath) ||
    FINANCE_EXPENSE_HISTORY_RE.test(subPath) ||
    FINANCE_INCOME_HISTORY_RE.test(subPath) ||
    FINANCE_ITEM_COSTS_RE.test(subPath)
  ) {
    return method === 'GET'
      ? { allowed: true, group: 'finance', method: 'GET', subPath }
      : { allowed: false, reason: 'method_not_allowed' };
  }

  if (
    FINANCE_EXPENSES_RE.test(subPath) ||
    FINANCE_INCOME_RE.test(subPath) ||
    FINANCE_ORDER_COSTS_RE.test(subPath)
  ) {
    return { allowed: true, group: 'finance', method, subPath };
  }

  if (
    FINANCE_EXPENSE_ID_RE.test(subPath) ||
    FINANCE_EXPENSE_ACTION_RE.test(subPath) ||
    FINANCE_INCOME_ID_RE.test(subPath) ||
    FINANCE_INCOME_ACTION_RE.test(subPath)
  ) {
    return method === 'POST'
      ? { allowed: true, group: 'finance', method: 'POST', subPath }
      : { allowed: false, reason: 'method_not_allowed' };
  }

  // Strict Stage 4 procurement endpoints (exact route & method matching).
  if (
    PROC_SUPPLIER_HISTORY_RE.test(subPath) ||
    PROC_PURCHASE_HISTORY_RE.test(subPath) ||
    PROC_PAYMENTS_RE.test(subPath) ||
    PROC_COST_HISTORY_RE.test(subPath)
  ) {
    return method === 'GET'
      ? { allowed: true, group: 'procurement', method: 'GET', subPath }
      : { allowed: false, reason: 'method_not_allowed' };
  }

  if (
    PROC_SUPPLIERS_RE.test(subPath) ||
    PROC_PURCHASES_RE.test(subPath) ||
    PROC_PURCHASE_ID_RE.test(subPath)
  ) {
    return { allowed: true, group: 'procurement', method, subPath };
  }

  if (
    PROC_SUPPLIER_ID_RE.test(subPath) ||
    PROC_PURCHASE_STATUS_RE.test(subPath) ||
    PROC_PURCHASE_PAYMENTS_RE.test(subPath) ||
    PROC_PAYMENT_DELETE_RE.test(subPath) ||
    PROC_APPLY_COSTS_RE.test(subPath)
  ) {
    return method === 'POST'
      ? { allowed: true, group: 'procurement', method: 'POST', subPath }
      : { allowed: false, reason: 'method_not_allowed' };
  }

  return { allowed: false, reason: 'path_not_allowlisted' };
}

/**
 * Safely extract and sanitize `X-Idempotency-Key` from header (preferred) or `body.clientRequestId`.
 * Matches the WordPress plugin's sanitization rule (`[a-zA-Z0-9_\-:.]`, min 8, max 100 chars).
 */
export function extractTarazIdempotencyKey(
  headerValue: string | string[] | undefined,
  body?: unknown,
): string {
  const fromHeader = Array.isArray(headerValue) ? headerValue[0] : headerValue;
  const raw =
    typeof fromHeader === 'string' && fromHeader.trim()
      ? fromHeader.trim()
      : body &&
          typeof body === 'object' &&
          typeof (body as Record<string, unknown>).clientRequestId === 'string'
        ? String((body as Record<string, unknown>).clientRequestId).trim()
        : '';

  if (!raw) return '';
  const clean = raw.replace(/[^a-zA-Z0-9_\-:.]/g, '');
  return clean.length >= 8 ? clean.slice(0, 100) : '';
}

/**
 * Build upstream HTTP headers for `/wp-json/taraz/v1/*` requests.
 */
export function buildTarazUpstreamHeaders(options: {
  bearerToken: string;
  method: AllowedProxyMethod;
  idempotencyKey?: string;
  userAgent?: string;
}): Record<string, string> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${options.bearerToken}`,
    Accept: 'application/json',
    'User-Agent': options.userAgent ?? 'Taraz-WooCommerce-Manager/1.3',
  };
  if (options.idempotencyKey) {
    headers['X-Idempotency-Key'] = options.idempotencyKey;
  }
  if (options.method === 'POST') {
    headers['Content-Type'] = 'application/json';
  }
  return headers;
}

/**
 * Parse an upstream Taraz JSON body without modifying any fields (preserves 409 payloads verbatim).
 */
export function parseTarazUpstreamBody(status: number, text: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return { ok: status >= 200 && status < 300, data: parsed };
  } catch {
    return { ok: false, error: `پاسخ نامعتبر از افزونه وردپرس (کد ${status}).` };
  }
}
