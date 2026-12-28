import type {
  Order,
  OrderNote,
  OrderStatus,
  PaginationMeta,
  Product,
  StoreCurrencyCode,
  StorePagination,
  WpUserInfo,
} from '../types';

export interface WooCredentials {
  siteUrl: string;
  consumerKey: string;
  consumerSecret: string;
  useServerEnv?: boolean;
  wpBearerToken?: string;
}

export interface WooEnvStatus {
  configured: boolean;
  authRequired?: boolean;
  siteUrl?: string;
  storeName?: string;
}

export interface WpLoginResult {
  ok: boolean;
  token: string;
  expiresAt?: string;
  siteUrl: string;
  storeName: string;
  storeCurrency?: StoreCurrencyCode;
  storeTimezone?: string;
  storeToday?: string;
  usesWpPlugin: boolean;
  hasServerWooEnv: boolean;
  user: WpUserInfo;
}

export interface TarazWpConfig {
  restUrl: string;
  nonce: string;
  siteUrl: string;
  storeName: string;
  currency?: string;
  storeTimezone?: string;
  storeToday?: string;
  version?: string;
  dbVersion?: string;
  currentUser?: WpUserInfo | null;
}

const ALLOWED_ORDER_STATUSES = new Set<OrderStatus>([
  'pending',
  'processing',
  'on-hold',
  'completed',
  'cancelled',
  'refunded',
  'failed',
]);

// Session Bearer token lives strictly in JS/React memory (never localStorage/sessionStorage).
let memoryBearerToken: string | null = null;

export function setAuthSessionToken(token: string | null): void {
  memoryBearerToken = token && token.trim() ? token.trim() : null;
}

export function getAuthSessionToken(): string | null {
  return memoryBearerToken;
}

export function generateClientRequestId(prefix = 'tz'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
}

interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
}

export function getWpPluginConfig(): TarazWpConfig | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as { TARAZ_WP_CONFIG?: TarazWpConfig };
  const cfg = win.TARAZ_WP_CONFIG;
  if (!cfg || !cfg.restUrl || !cfg.nonce) return null;
  return cfg;
}

export function isWpPluginMode(): boolean {
  return getWpPluginConfig() !== null;
}

export function isNativeCapacitorApp(): boolean {
  if (typeof window === 'undefined') return false;
  const win = window as unknown as { Capacitor?: CapacitorGlobal };
  return Boolean(win.Capacitor?.isNativePlatform?.());
}

function safeString(value: unknown, fallback = ''): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return fallback;
}

function safeNumber(value: unknown, fallback = 0): number {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function encodeBasicAuth(key: string, secret: string): string {
  const raw = `${key}:${secret}`;
  const bytes = new TextEncoder().encode(raw);
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

function normalizeBaseUrl(rawUrl: string, requireHttps = false): string {
  const trimmed = rawUrl.trim();
  const parsed = new URL(trimmed);
  if (requireHttps && parsed.protocol !== 'https:') {
    throw new Error('برای احراز هویت امن، آدرس فروشگاه باید با https:// شروع شود.');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('آدرس فروشگاه باید با https:// یا http:// شروع شود.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('آدرس فروشگاه نباید شامل نام کاربری یا رمز عبور باشد.');
  }
  parsed.search = '';
  parsed.hash = '';
  return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
}

async function parseJsonSafely(response: Response, contextLabel: string): Promise<unknown> {
  const text = await response.text();
  if (!text.trim()) {
    return {};
  }
  try {
    return JSON.parse(text);
  } catch {
    const looksHtml = text.trimStart().startsWith('<');
    if (looksHtml) {
      throw new Error(
        `${contextLabel}: سرور پاسخ HTML برگرداند (JSON دریافت نشد). آدرس سایت، فعال بودن افزونه تراز یا فایروال هاست را بررسی کنید.`,
      );
    }
    throw new Error(`${contextLabel}: پاسخ دریافتی قابل پردازش نیست.`);
  }
}

interface DirectMetaResult {
  data: unknown;
  total: number;
  totalPages: number;
}

async function directWooRequestWithMeta(
  credentials: WooCredentials,
  endpointPath: string,
  options: {
    method?: 'GET' | 'PUT' | 'POST';
    query?: Record<string, string>;
    body?: Record<string, unknown>;
  } = {},
): Promise<DirectMetaResult> {
  const base = normalizeBaseUrl(credentials.siteUrl);
  const fullUrl = new URL(`${base}/wp-json/wc/v3/${endpointPath.replace(/^\/+/, '')}`);

  if (options.query) {
    for (const [k, v] of Object.entries(options.query)) {
      fullUrl.searchParams.set(k, v);
    }
  }

  const key = credentials.consumerKey.trim();
  const secret = credentials.consumerSecret.trim();
  if (!key.startsWith('ck_') || key.length < 10) {
    throw new Error('کلید مصرف‌کننده (Consumer Key) باید با ck_ شروع شود.');
  }
  if (!secret.startsWith('cs_') || secret.length < 10) {
    throw new Error('رمز مصرف‌کننده (Consumer Secret) باید با cs_ شروع شود.');
  }

  const response = await fetch(fullUrl.toString(), {
    method: options.method ?? 'GET',
    headers: {
      Authorization: `Basic ${encodeBasicAuth(key, secret)}`,
      Accept: 'application/json',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });

  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw new Error('کلیدهای REST API ووکامرس نامعتبر است یا دسترسی خواندن/نوشتن ندارد.');
    }
    if (response.status === 404) {
      throw new Error('مسیر REST API ووکامرس یافت نشد. از فعال بودن پیوندهای یکتا و ووکامرس مطمئن شوید.');
    }
    throw new Error(`خطای سرور فروشگاه (کد ${response.status}).`);
  }

  const data = await parseJsonSafely(response, 'ووکامرس');
  const totalHeader = Number(response.headers.get('x-wp-total'));
  const totalPagesHeader = Number(response.headers.get('x-wp-totalpages'));
  const fallbackTotal = Array.isArray(data) ? data.length : 0;

  return {
    data,
    total: Number.isFinite(totalHeader) && totalHeader >= 0 ? totalHeader : fallbackTotal,
    totalPages: Number.isFinite(totalPagesHeader) && totalPagesHeader >= 1 ? totalPagesHeader : 1,
  };
}

function mapWooOrder(raw: Record<string, unknown>): Order {
  const billing =
    raw.billing && typeof raw.billing === 'object' ? (raw.billing as Record<string, unknown>) : {};
  const lineItems = Array.isArray(raw.line_items) ? raw.line_items : [];
  const refunds = Array.isArray(raw.refunds) ? raw.refunds : [];
  const firstName = safeString(billing.first_name);
  const lastName = safeString(billing.last_name);
  const customerName = `${firstName} ${lastName}`.trim() || 'مشتری مهمان';
  const rawStatus = safeString(raw.status, 'pending') as OrderStatus;
  const status: OrderStatus = ALLOWED_ORDER_STATUSES.has(rawStatus) ? rawStatus : 'pending';

  const refundedTotal = refunds.reduce((sum, item) => {
    const r = item && typeof item === 'object' ? (item as Record<string, unknown>) : {};
    return sum + Math.abs(safeNumber(r.total, 0));
  }, 0);

  return {
    id: safeNumber(raw.id, 0),
    number: safeString(raw.number, safeString(raw.id, '')),
    status,
    dateCreated: safeString(raw.date_created_gmt || raw.date_created, new Date().toISOString()),
    total: safeNumber(raw.total, 0),
    shippingTotal: safeNumber(raw.shipping_total, 0),
    discountTotal: safeNumber(raw.discount_total, 0),
    refundedTotal,
    paymentMethodTitle: safeString(raw.payment_method_title, 'درگاه پرداخت'),
    customerName,
    customerEmail: safeString(billing.email, ''),
    customerPhone: safeString(billing.phone, ''),
    city: safeString(billing.city, 'نامشخص'),
    address: safeString(billing.address_1, ''),
    customerId: safeNumber(raw.customer_id, 0),
    items: lineItems.map((entry) => {
      const item = entry && typeof entry === 'object' ? (entry as Record<string, unknown>) : {};
      const qty = Math.max(1, safeNumber(item.quantity, 1));
      const subtotal = safeNumber(item.subtotal, 0);
      const total = safeNumber(item.total, 0);
      const unitPrice =
        subtotal > 0 ? Math.round(subtotal / qty) : safeNumber(item.price, Math.round(total / qty));
      return {
        productId: safeNumber(item.product_id, 0),
        name: safeString(item.name, 'محصول'),
        category: 'فروشگاه',
        quantity: qty,
        price: unitPrice,
        subtotal,
        total,
      };
    }),
    notes: [],
    notesLoaded: false,
  };
}

function mapWooProduct(raw: Record<string, unknown>): Product {
  const images = Array.isArray(raw.images) ? raw.images : [];
  const categories = Array.isArray(raw.categories) ? raw.categories : [];
  const firstImg =
    images[0] && typeof images[0] === 'object' ? (images[0] as Record<string, unknown>) : null;
  const firstCat =
    categories[0] && typeof categories[0] === 'object'
      ? (categories[0] as Record<string, unknown>)
      : null;
  const imgSrc = firstImg ? safeString(firstImg.src, '') : '';
  const safeImgUrl =
    imgSrc.startsWith('https://') || imgSrc.startsWith('http://') ? imgSrc : undefined;

  const manageStock = raw.manage_stock === true;
  const rawStockStatus = safeString(raw.stock_status, 'instock');
  const stockStatus =
    rawStockStatus === 'outofstock' || rawStockStatus === 'onbackorder' ? rawStockStatus : 'instock';

  let stockQuantity: number | null;
  if (manageStock && raw.stock_quantity !== null && raw.stock_quantity !== undefined) {
    stockQuantity = Math.max(0, Math.round(safeNumber(raw.stock_quantity, 0)));
  } else if (stockStatus === 'outofstock') {
    stockQuantity = 0;
  } else {
    stockQuantity = null;
  }

  return {
    id: safeNumber(raw.id, 0),
    name: safeString(raw.name, 'محصول بدون نام'),
    sku: safeString(raw.sku, `WC-${safeString(raw.id, '0')}`),
    category: firstCat ? safeString(firstCat.name, 'عمومی') : 'عمومی',
    price: safeNumber(raw.price || raw.regular_price, 0),
    manageStock,
    stockStatus,
    stockQuantity,
    lowStockThreshold: 5,
    totalSales: safeNumber(raw.total_sales, 0),
    imageUrl: safeImgUrl,
  };
}

function getAuthHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...extra,
  };
  if (memoryBearerToken) {
    headers.Authorization = `Bearer ${memoryBearerToken}`;
  }
  return headers;
}

async function callProxyJson<T>(
  path: string,
  body: Record<string, unknown>,
  idempotencyKey?: string,
): Promise<T> {
  const extra: Record<string, string> = { 'Content-Type': 'application/json' };
  if (idempotencyKey) extra['X-Idempotency-Key'] = idempotencyKey;

  const response = await fetch(path, {
    method: 'POST',
    headers: getAuthHeaders(extra),
    body: JSON.stringify(body),
  });
  const data = (await parseJsonSafely(response, 'سرور واسط')) as T & {
    ok?: boolean;
    error?: string;
  };
  if (!response.ok || !data.ok) {
    throw new Error(data.error || 'خطا در ارتباط با سرور.');
  }
  return data;
}

async function wpPluginRequest<T>(
  endpointPath: string,
  options: {
    method?: 'GET' | 'POST';
    body?: Record<string, unknown>;
    siteUrlOverride?: string;
    bearerToken?: string;
    idempotencyKey?: string;
  } = {},
): Promise<T> {
  const cfg = getWpPluginConfig();
  const baseRest = cfg
    ? cfg.restUrl.replace(/\/+$/, '')
    : options.siteUrlOverride
      ? `${normalizeBaseUrl(options.siteUrlOverride)}/wp-json/taraz/v1`
      : '';

  if (!baseRest) {
    throw new Error('پیکربندی افزونه وردپرس یافت نشد.');
  }

  const url = `${baseRest}/${endpointPath.replace(/^\/+/, '')}`;
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...(options.body ? { 'Content-Type': 'application/json' } : {}),
  };
  if (cfg?.nonce) {
    headers['X-WP-Nonce'] = cfg.nonce;
  }
  const activeBearer = options.bearerToken ?? memoryBearerToken;
  if (!cfg?.nonce && activeBearer) {
    headers.Authorization = `Bearer ${activeBearer}`;
  }
  if (options.idempotencyKey) {
    headers['X-Idempotency-Key'] = options.idempotencyKey;
  }

  const response = await fetch(url, {
    method: options.method ?? 'GET',
    credentials: cfg ? 'same-origin' : 'omit',
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const data = (await parseJsonSafely(response, 'افزونه وردپرس')) as T & {
    ok?: boolean;
    error?: string;
    message?: string;
  };
  if (!response.ok || (data && data.ok === false)) {
    throw new Error(data.error || data.message || `خطا در ارتباط با وردپرس (کد ${response.status}).`);
  }
  return data;
}

export async function wpLoginWithAppPassword(params: {
  siteUrl: string;
  username: string;
  applicationPassword: string;
}): Promise<WpLoginResult> {
  const cleanUrl = normalizeBaseUrl(params.siteUrl, true);
  const cleanPass = params.applicationPassword.replace(/\s+/g, '');

  // On native Android APK, authenticate directly with the Taraz WP plugin over HTTPS.
  if (isNativeCapacitorApp()) {
    const resp = await fetch(`${cleanUrl}/wp-json/taraz/v1/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        username: params.username.trim(),
        applicationPassword: cleanPass,
        deviceName: 'Taraz Android APK',
        platform: 'android',
      }),
    });
    const data = (await parseJsonSafely(resp, 'ورود وردپرس')) as Record<string, unknown>;
    if (!resp.ok || !data.ok || typeof data.token !== 'string') {
      throw new Error(
        safeString(
          data.error,
          resp.status === 404
            ? 'افزونه تراز نسخه ۱.۱ یا بالاتر روی سایت نصب نیست. ابتدا فایل zip افزونه را به‌روزرسانی کنید.'
            : 'نام کاربری یا رمز برنامه وردپرس نامعتبر است.',
        ),
      );
    }
    const u = (data.user && typeof data.user === 'object' ? data.user : {}) as Record<string, unknown>;
    const token = data.token;
    setAuthSessionToken(token);
    return {
      ok: true,
      token,
      expiresAt: safeString(data.expiresAt, '') || undefined,
      siteUrl: cleanUrl,
      storeName: safeString(data.storeName, 'فروشگاه زبیلو'),
      storeCurrency: safeString(data.storeCurrency, '').toUpperCase() === 'IRR' ? 'IRR' : 'IRT',
      storeTimezone: safeString(data.storeTimezone, '') || undefined,
      storeToday: safeString(data.storeToday, '') || undefined,
      usesWpPlugin: true,
      hasServerWooEnv: false,
      user: {
        id: safeNumber(u.id, 0),
        displayName: safeString(u.displayName, params.username.trim()),
        username: safeString(u.username, params.username.trim()),
        role: u.role === 'owner' ? 'owner' : 'manager',
      },
    };
  }

  // On Web, authenticate through the server proxy (keeps WC_* Secrets strictly server-side).
  const data = await callProxyJson<WpLoginResult>('/api/auth/wp-login', {
    siteUrl: cleanUrl,
    username: params.username.trim(),
    applicationPassword: cleanPass,
  });
  setAuthSessionToken(data.token);
  return data;
}

export async function wpLogoutSession(siteUrl?: string): Promise<void> {
  const token = getAuthSessionToken();
  try {
    if (isNativeCapacitorApp() && siteUrl && token) {
      await wpPluginRequest('auth/logout', {
        method: 'POST',
        siteUrlOverride: siteUrl,
        bearerToken: token,
      });
    } else if (token && !isWpPluginMode()) {
      await fetch('/api/auth/logout', {
        method: 'POST',
        headers: getAuthHeaders(),
      });
    }
  } catch {
    // Best-effort revoke
  } finally {
    setAuthSessionToken(null);
  }
}

export async function fetchServerEnvStatus(): Promise<WooEnvStatus> {
  const wpCfg = getWpPluginConfig();
  if (wpCfg) {
    return {
      configured: true,
      authRequired: false,
      siteUrl: wpCfg.siteUrl,
      storeName: wpCfg.storeName,
    };
  }
  if (isNativeCapacitorApp()) {
    return { configured: false, authRequired: true };
  }
  try {
    const response = await fetch('/api/woo/env-status', { method: 'GET' });
    if (!response.ok) return { configured: false, authRequired: true };
    const data = (await parseJsonSafely(response, 'وضعیت سرور')) as WooEnvStatus;
    return {
      configured: Boolean(data.configured),
      authRequired: data.authRequired !== false,
      siteUrl: data.siteUrl,
      storeName: data.storeName,
    };
  } catch {
    return { configured: false, authRequired: true };
  }
}

function usesDirectWpPluginBearer(credentials: WooCredentials): boolean {
  return (
    isNativeCapacitorApp() &&
    Boolean(credentials.wpBearerToken || (memoryBearerToken && !credentials.consumerKey))
  );
}

export async function wooTestConnection(
  credentials: WooCredentials,
): Promise<{ ok: boolean; message: string; siteUrl: string }> {
  const wpCfg = getWpPluginConfig();
  if (wpCfg) {
    await wpPluginRequest('sync?per_page=1');
    return {
      ok: true,
      siteUrl: wpCfg.siteUrl,
      message: 'اتصال داخلی به هسته ووکامرس برقرار است.',
    };
  }
  if (usesDirectWpPluginBearer(credentials)) {
    await wpPluginRequest('sync?per_page=1', {
      siteUrlOverride: credentials.siteUrl,
      bearerToken: credentials.wpBearerToken,
    });
    return {
      ok: true,
      siteUrl: normalizeBaseUrl(credentials.siteUrl),
      message: 'اتصال امن با نشست وردپرس برقرار است.',
    };
  }
  if (isNativeCapacitorApp()) {
    const base = normalizeBaseUrl(credentials.siteUrl);
    await directWooRequestWithMeta(credentials, 'orders', { query: { per_page: '1' } });
    return {
      ok: true,
      siteUrl: base,
      message: 'اتصال مستقیم به فروشگاه ووکامرس با موفقیت برقرار شد.',
    };
  }

  return callProxyJson('/api/woo/test', {
    siteUrl: credentials.siteUrl,
    consumerKey: credentials.consumerKey,
    consumerSecret: credentials.consumerSecret,
    useServerEnv: credentials.useServerEnv,
  });
}

export async function wooSyncStore(credentials: WooCredentials): Promise<{
  ok: boolean;
  syncedAt: string;
  storeCurrency?: string;
  orders: Order[];
  products: Product[];
  pagination?: StorePagination;
}> {
  if (isWpPluginMode()) {
    return wpPluginRequest('sync?per_page=100');
  }
  if (usesDirectWpPluginBearer(credentials)) {
    return wpPluginRequest('sync?per_page=100', {
      siteUrlOverride: credentials.siteUrl,
      bearerToken: credentials.wpBearerToken,
    });
  }
  if (isNativeCapacitorApp()) {
    const ninetyDaysAgo = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();
    const [ordersRes, productsRes] = await Promise.all([
      directWooRequestWithMeta(credentials, 'orders', {
        query: {
          per_page: '100',
          page: '1',
          orderby: 'date',
          order: 'desc',
          after: ninetyDaysAgo,
        },
      }),
      directWooRequestWithMeta(credentials, 'products', {
        query: {
          per_page: '100',
          page: '1',
          status: 'publish',
        },
      }),
    ]);

    const orders = Array.isArray(ordersRes.data)
      ? ordersRes.data.map((entry) => mapWooOrder((entry ?? {}) as Record<string, unknown>))
      : [];
    const products = Array.isArray(productsRes.data)
      ? productsRes.data.map((entry) => mapWooProduct((entry ?? {}) as Record<string, unknown>))
      : [];

    const categoryMap = new Map(products.map((p) => [p.id, p.category]));
    for (const order of orders) {
      for (const item of order.items) {
        const cat = categoryMap.get(item.productId);
        if (cat) item.category = cat;
      }
    }

    const firstRawOrder =
      Array.isArray(ordersRes.data) && ordersRes.data[0] && typeof ordersRes.data[0] === 'object'
        ? (ordersRes.data[0] as Record<string, unknown>)
        : null;
    const storeCurrency = firstRawOrder
      ? safeString(firstRawOrder.currency, '').toUpperCase()
      : '';

    return {
      ok: true,
      syncedAt: new Date().toISOString(),
      storeCurrency: storeCurrency || undefined,
      orders,
      products,
      pagination: {
        orders: {
          page: 1,
          perPage: 100,
          total: ordersRes.total,
          totalPages: ordersRes.totalPages,
          hasMore: ordersRes.totalPages > 1,
        },
        products: {
          page: 1,
          perPage: 100,
          total: productsRes.total,
          totalPages: productsRes.totalPages,
          hasMore: productsRes.totalPages > 1,
        },
      },
    };
  }

  return callProxyJson('/api/woo/sync', {
    siteUrl: credentials.siteUrl,
    consumerKey: credentials.consumerKey,
    consumerSecret: credentials.consumerSecret,
    useServerEnv: credentials.useServerEnv,
  });
}

export async function wooLoadOrdersPage(
  credentials: WooCredentials,
  page: number,
  perPage = 100,
): Promise<{ ok: boolean; orders: Order[]; pagination: PaginationMeta }> {
  if (isWpPluginMode()) {
    return wpPluginRequest(`orders?page=${page}&per_page=${perPage}`);
  }
  if (usesDirectWpPluginBearer(credentials)) {
    return wpPluginRequest(`orders?page=${page}&per_page=${perPage}`, {
      siteUrlOverride: credentials.siteUrl,
      bearerToken: credentials.wpBearerToken,
    });
  }
  if (isNativeCapacitorApp()) {
    const ninetyDaysAgo = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();
    const res = await directWooRequestWithMeta(credentials, 'orders', {
      query: {
        per_page: String(perPage),
        page: String(page),
        orderby: 'date',
        order: 'desc',
        after: ninetyDaysAgo,
      },
    });
    const orders = Array.isArray(res.data)
      ? res.data.map((entry) => mapWooOrder((entry ?? {}) as Record<string, unknown>))
      : [];
    return {
      ok: true,
      orders,
      pagination: {
        page,
        perPage,
        total: res.total,
        totalPages: res.totalPages,
        hasMore: page < res.totalPages,
      },
    };
  }
  return callProxyJson('/api/woo/orders/page', {
    siteUrl: credentials.siteUrl,
    consumerKey: credentials.consumerKey,
    consumerSecret: credentials.consumerSecret,
    useServerEnv: credentials.useServerEnv,
    page,
    perPage,
  });
}

export async function wooLoadProductsPage(
  credentials: WooCredentials,
  page: number,
  perPage = 100,
): Promise<{ ok: boolean; products: Product[]; pagination: PaginationMeta }> {
  if (isWpPluginMode()) {
    return wpPluginRequest(`products?page=${page}&per_page=${perPage}`);
  }
  if (usesDirectWpPluginBearer(credentials)) {
    return wpPluginRequest(`products?page=${page}&per_page=${perPage}`, {
      siteUrlOverride: credentials.siteUrl,
      bearerToken: credentials.wpBearerToken,
    });
  }
  if (isNativeCapacitorApp()) {
    const res = await directWooRequestWithMeta(credentials, 'products', {
      query: {
        per_page: String(perPage),
        page: String(page),
        status: 'publish',
      },
    });
    const products = Array.isArray(res.data)
      ? res.data.map((entry) => mapWooProduct((entry ?? {}) as Record<string, unknown>))
      : [];
    return {
      ok: true,
      products,
      pagination: {
        page,
        perPage,
        total: res.total,
        totalPages: res.totalPages,
        hasMore: page < res.totalPages,
      },
    };
  }
  return callProxyJson('/api/woo/products/page', {
    siteUrl: credentials.siteUrl,
    consumerKey: credentials.consumerKey,
    consumerSecret: credentials.consumerSecret,
    useServerEnv: credentials.useServerEnv,
    page,
    perPage,
  });
}

export async function wooFetchOrderNotes(
  credentials: WooCredentials,
  orderId: number,
): Promise<OrderNote[]> {
  if (isWpPluginMode()) {
    const res = await wpPluginRequest<{ ok: boolean; notes: OrderNote[] }>(`orders/${orderId}/notes`);
    return Array.isArray(res.notes) ? res.notes : [];
  }
  if (usesDirectWpPluginBearer(credentials)) {
    const res = await wpPluginRequest<{ ok: boolean; notes: OrderNote[] }>(`orders/${orderId}/notes`, {
      siteUrlOverride: credentials.siteUrl,
      bearerToken: credentials.wpBearerToken,
    });
    return Array.isArray(res.notes) ? res.notes : [];
  }
  if (isNativeCapacitorApp()) {
    const res = await directWooRequestWithMeta(credentials, `orders/${orderId}/notes`, {
      query: { per_page: '30' },
    });
    return Array.isArray(res.data)
      ? res.data.map((entry) => {
          const n = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>;
          return {
            id: `wc-note-${safeString(n.id, String(Date.now()))}`,
            text: safeString(n.note, '').replace(/<[^>]*>/g, ''),
            createdAt: safeString(n.date_created_gmt || n.date_created, new Date().toISOString()),
            customerNote: Boolean(n.customer_note),
          };
        })
      : [];
  }
  const res = await callProxyJson<{ ok: boolean; notes: OrderNote[] }>('/api/woo/orders/notes', {
    siteUrl: credentials.siteUrl,
    consumerKey: credentials.consumerKey,
    consumerSecret: credentials.consumerSecret,
    useServerEnv: credentials.useServerEnv,
    orderId,
  });
  return Array.isArray(res.notes) ? res.notes : [];
}

export async function wooUpdateOrder(
  credentials: WooCredentials,
  payload: {
    orderId: number;
    status?: OrderStatus;
    note?: string;
    customerNote?: boolean;
    clientRequestId?: string;
  },
): Promise<void> {
  const idemKey = payload.clientRequestId || generateClientRequestId('ord');
  const body = { ...payload, clientRequestId: idemKey };

  if (isWpPluginMode()) {
    await wpPluginRequest('orders/update', {
      method: 'POST',
      body,
      idempotencyKey: idemKey,
    });
    return;
  }
  if (usesDirectWpPluginBearer(credentials)) {
    await wpPluginRequest('orders/update', {
      method: 'POST',
      body,
      siteUrlOverride: credentials.siteUrl,
      bearerToken: credentials.wpBearerToken,
      idempotencyKey: idemKey,
    });
    return;
  }
  if (isNativeCapacitorApp()) {
    if (payload.status) {
      await directWooRequestWithMeta(credentials, `orders/${payload.orderId}`, {
        method: 'PUT',
        body: { status: payload.status },
      });
    }
    if (payload.note) {
      await directWooRequestWithMeta(credentials, `orders/${payload.orderId}/notes`, {
        method: 'POST',
        body: {
          note: payload.note.slice(0, 500),
          customer_note: Boolean(payload.customerNote),
        },
      });
    }
    return;
  }

  await callProxyJson(
    '/api/woo/orders/update',
    {
      siteUrl: credentials.siteUrl,
      consumerKey: credentials.consumerKey,
      consumerSecret: credentials.consumerSecret,
      useServerEnv: credentials.useServerEnv,
      ...body,
    },
    idemKey,
  );
}

export async function wooUpdateProduct(
  credentials: WooCredentials,
  payload: {
    productId: number;
    stockQuantity: number | null;
    manageStock?: boolean;
    price?: number;
    clientRequestId?: string;
  },
): Promise<void> {
  const idemKey = payload.clientRequestId || generateClientRequestId('prd');
  const body = { ...payload, clientRequestId: idemKey };

  if (isWpPluginMode()) {
    await wpPluginRequest('products/update', {
      method: 'POST',
      body,
      idempotencyKey: idemKey,
    });
    return;
  }
  if (usesDirectWpPluginBearer(credentials)) {
    await wpPluginRequest('products/update', {
      method: 'POST',
      body,
      siteUrlOverride: credentials.siteUrl,
      bearerToken: credentials.wpBearerToken,
      idempotencyKey: idemKey,
    });
    return;
  }
  if (isNativeCapacitorApp()) {
    const reqBody: Record<string, unknown> = {};
    if (payload.stockQuantity !== null) {
      reqBody.manage_stock = true;
      reqBody.stock_quantity = payload.stockQuantity;
      reqBody.stock_status = payload.stockQuantity > 0 ? 'instock' : 'outofstock';
    } else if (payload.manageStock === false) {
      reqBody.manage_stock = false;
      reqBody.stock_status = 'instock';
    }
    if (payload.price !== undefined) {
      reqBody.regular_price = String(Math.round(payload.price));
    }
    await directWooRequestWithMeta(credentials, `products/${payload.productId}`, {
      method: 'PUT',
      body: reqBody,
    });
    return;
  }

  await callProxyJson(
    '/api/woo/products/update',
    {
      siteUrl: credentials.siteUrl,
      consumerKey: credentials.consumerKey,
      consumerSecret: credentials.consumerSecret,
      useServerEnv: credentials.useServerEnv,
      ...body,
    },
    idemKey,
  );
}
