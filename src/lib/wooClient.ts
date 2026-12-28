import type { Order, OrderStatus, Product } from '../types';

export interface WooCredentials {
  siteUrl: string;
  consumerKey: string;
  consumerSecret: string;
  useServerEnv?: boolean;
}

export interface WooEnvStatus {
  configured: boolean;
  siteUrl?: string;
  storeName?: string;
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

interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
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

function normalizeBaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  const parsed = new URL(trimmed);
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
        `${contextLabel}: سرور پاسخ HTML برگرداند (JSON دریافت نشد). آدرس سایت، فعال بودن REST API ووکامرس یا فایروال هاست را بررسی کنید.`,
      );
    }
    throw new Error(`${contextLabel}: پاسخ دریافتی قابل پردازش نیست.`);
  }
}

async function directWooRequest(
  credentials: WooCredentials,
  endpointPath: string,
  options: {
    method?: 'GET' | 'PUT' | 'POST';
    query?: Record<string, string>;
    body?: Record<string, unknown>;
  } = {},
): Promise<unknown> {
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

  return parseJsonSafely(response, 'ووکامرس');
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
      return {
        productId: safeNumber(item.product_id, 0),
        name: safeString(item.name, 'محصول'),
        category: 'فروشگاه',
        quantity: safeNumber(item.quantity, 1),
        price: safeNumber(item.price, 0),
        total: safeNumber(item.total, 0),
      };
    }),
    notes: [],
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

  const stockQty =
    raw.stock_quantity === null || raw.stock_quantity === undefined
      ? raw.stock_status === 'outofstock'
        ? 0
        : 25
      : safeNumber(raw.stock_quantity, 0);

  return {
    id: safeNumber(raw.id, 0),
    name: safeString(raw.name, 'محصول بدون نام'),
    sku: safeString(raw.sku, `WC-${safeString(raw.id, '0')}`),
    category: firstCat ? safeString(firstCat.name, 'عمومی') : 'عمومی',
    price: safeNumber(raw.price || raw.regular_price, 0),
    stockQuantity: Math.max(0, Math.round(stockQty)),
    lowStockThreshold: 5,
    totalSales: safeNumber(raw.total_sales, 0),
    imageUrl: safeImgUrl,
  };
}

async function callProxyJson<T>(path: string, body: Record<string, unknown>): Promise<T> {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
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

export async function fetchServerEnvStatus(): Promise<WooEnvStatus> {
  if (isNativeCapacitorApp()) {
    return { configured: false };
  }
  try {
    const response = await fetch('/api/woo/env-status', { method: 'GET' });
    if (!response.ok) return { configured: false };
    const data = (await parseJsonSafely(response, 'وضعیت سرور')) as WooEnvStatus;
    return {
      configured: Boolean(data.configured),
      siteUrl: data.siteUrl,
      storeName: data.storeName,
    };
  } catch {
    return { configured: false };
  }
}

export async function wooTestConnection(
  credentials: WooCredentials,
): Promise<{ ok: boolean; message: string; siteUrl: string }> {
  if (isNativeCapacitorApp()) {
    const base = normalizeBaseUrl(credentials.siteUrl);
    await directWooRequest(credentials, 'orders', { query: { per_page: '1' } });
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
}> {
  if (isNativeCapacitorApp()) {
    const ninetyDaysAgo = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();
    const [ordersRaw, productsRaw] = await Promise.all([
      directWooRequest(credentials, 'orders', {
        query: {
          per_page: '100',
          orderby: 'date',
          order: 'desc',
          after: ninetyDaysAgo,
        },
      }),
      directWooRequest(credentials, 'products', {
        query: {
          per_page: '100',
          status: 'publish',
        },
      }),
    ]);

    const orders = Array.isArray(ordersRaw)
      ? ordersRaw.map((entry) => mapWooOrder((entry ?? {}) as Record<string, unknown>))
      : [];
    const products = Array.isArray(productsRaw)
      ? productsRaw.map((entry) => mapWooProduct((entry ?? {}) as Record<string, unknown>))
      : [];

    const categoryMap = new Map(products.map((p) => [p.id, p.category]));
    for (const order of orders) {
      for (const item of order.items) {
        const cat = categoryMap.get(item.productId);
        if (cat) item.category = cat;
      }
    }

    const firstRawOrder =
      Array.isArray(ordersRaw) && ordersRaw[0] && typeof ordersRaw[0] === 'object'
        ? (ordersRaw[0] as Record<string, unknown>)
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
    };
  }

  return callProxyJson('/api/woo/sync', {
    siteUrl: credentials.siteUrl,
    consumerKey: credentials.consumerKey,
    consumerSecret: credentials.consumerSecret,
    useServerEnv: credentials.useServerEnv,
  });
}

export async function wooUpdateOrder(
  credentials: WooCredentials,
  payload: { orderId: number; status?: OrderStatus; note?: string; customerNote?: boolean },
): Promise<void> {
  if (isNativeCapacitorApp()) {
    if (payload.status) {
      await directWooRequest(credentials, `orders/${payload.orderId}`, {
        method: 'PUT',
        body: { status: payload.status },
      });
    }
    if (payload.note) {
      await directWooRequest(credentials, `orders/${payload.orderId}/notes`, {
        method: 'POST',
        body: {
          note: payload.note.slice(0, 500),
          customer_note: Boolean(payload.customerNote),
        },
      });
    }
    return;
  }

  await callProxyJson('/api/woo/orders/update', {
    siteUrl: credentials.siteUrl,
    consumerKey: credentials.consumerKey,
    consumerSecret: credentials.consumerSecret,
    useServerEnv: credentials.useServerEnv,
    ...payload,
  });
}

export async function wooUpdateProduct(
  credentials: WooCredentials,
  payload: { productId: number; stockQuantity: number; price?: number },
): Promise<void> {
  if (isNativeCapacitorApp()) {
    const body: Record<string, unknown> = {
      manage_stock: true,
      stock_quantity: payload.stockQuantity,
      stock_status: payload.stockQuantity > 0 ? 'instock' : 'outofstock',
    };
    if (payload.price !== undefined) {
      body.regular_price = String(Math.round(payload.price));
    }
    await directWooRequest(credentials, `products/${payload.productId}`, {
      method: 'PUT',
      body,
    });
    return;
  }

  await callProxyJson('/api/woo/products/update', {
    siteUrl: credentials.siteUrl,
    consumerKey: credentials.consumerKey,
    consumerSecret: credentials.consumerSecret,
    useServerEnv: credentials.useServerEnv,
    ...payload,
  });
}
