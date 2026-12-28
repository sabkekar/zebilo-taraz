import express from 'express';
import dns from 'node:dns/promises';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const REQUEST_TIMEOUT_MS = 12_000;

const ALLOWED_ORDER_STATUSES = new Set([
  'pending',
  'processing',
  'on-hold',
  'completed',
  'cancelled',
  'refunded',
  'failed',
]);

interface WooCredentials {
  siteUrl: string;
  consumerKey: string;
  consumerSecret: string;
}

function isPrivateOrBlockedIp(ip: string): boolean {
  const normalized = ip.toLowerCase();

  // IPv4-mapped IPv6 addresses like ::ffff:127.0.0.1
  if (normalized.startsWith('::ffff:')) {
    const mapped = normalized.slice(7);
    if (net.isIPv4(mapped)) {
      return isPrivateOrBlockedIp(mapped);
    }
  }

  if (net.isIPv4(normalized)) {
    const parts = normalized.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }

  if (net.isIPv6(normalized)) {
    if (
      normalized === '::' ||
      normalized === '::1' ||
      normalized.startsWith('fc') ||
      normalized.startsWith('fd') ||
      normalized.startsWith('fe80') ||
      normalized.startsWith('ff')
    ) {
      return true;
    }
    return false;
  }

  return true;
}

async function validateAndNormalizeStoreUrl(rawUrl: unknown): Promise<URL> {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw new Error('آدرس فروشگاه وارد نشده است.');
  }

  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('فرمت آدرس فروشگاه نامعتبر است. مثال: https://shop.example.com');
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('آدرس فروشگاه باید با https:// یا http:// شروع شود.');
  }

  if (parsed.username || parsed.password) {
    throw new Error('آدرس فروشگاه نباید شامل نام کاربری یا رمز عبور باشد.');
  }

  const hostname = parsed.hostname.toLowerCase();
  if (
    !hostname ||
    hostname === 'localhost' ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname.endsWith('.localhost')
  ) {
    throw new Error('امکان اتصال به آدرس‌های داخلی یا لوکال وجود ندارد.');
  }

  if (net.isIP(hostname) !== 0) {
    if (isPrivateOrBlockedIp(hostname)) {
      throw new Error('امکان اتصال به آدرس‌های IP خصوصی وجود ندارد.');
    }
  } else {
    try {
      const addresses = await dns.lookup(hostname, { all: true });
      if (!addresses.length || addresses.some((entry) => isPrivateOrBlockedIp(entry.address))) {
        throw new Error('دامنه وارد شده به آدرس غیرمجاز یا داخلی اشاره می‌کند.');
      }
    } catch (err) {
      if (err instanceof Error && err.message.includes('غیرمجاز')) {
        throw err;
      }
      throw new Error('نام دامنه فروشگاه پیدا نشد. لطفاً آدرس را بررسی کنید.');
    }
  }

  // Strip trailing slashes, query, and hash
  parsed.search = '';
  parsed.hash = '';
  parsed.pathname = parsed.pathname.replace(/\/+$/, '');
  return parsed;
}

function getServerEnvCredentials(): (WooCredentials & { storeName: string; pushSecret: string }) | null {
  const siteUrl = (process.env.WC_SITE_URL ?? '').trim();
  const consumerKey = (process.env.WC_CONSUMER_KEY ?? '').trim();
  const consumerSecret = (process.env.WC_CONSUMER_SECRET ?? '').trim();
  if (!siteUrl || !consumerKey.startsWith('ck_') || !consumerSecret.startsWith('cs_')) {
    return null;
  }
  return {
    siteUrl,
    consumerKey,
    consumerSecret,
    storeName: (process.env.WC_STORE_NAME ?? '').trim() || 'فروشگاه زبیلو',
    pushSecret: (process.env.WC_PUSH_SECRET ?? '').trim(),
  };
}

function parseCredentials(body: unknown): WooCredentials {
  if (!body || typeof body !== 'object') {
    throw new Error('اطلاعات ارسالی نامعتبر است.');
  }
  const obj = body as Record<string, unknown>;
  if (obj.useServerEnv === true) {
    const envCreds = getServerEnvCredentials();
    if (!envCreds) {
      throw new Error('متغیرهای اتصال ووکامرس در بخش Secrets سرور تنظیم نشده‌اند.');
    }
    return {
      siteUrl: envCreds.siteUrl,
      consumerKey: envCreds.consumerKey,
      consumerSecret: envCreds.consumerSecret,
    };
  }
  const siteUrl = typeof obj.siteUrl === 'string' ? obj.siteUrl.trim() : '';
  const consumerKey = typeof obj.consumerKey === 'string' ? obj.consumerKey.trim() : '';
  const consumerSecret = typeof obj.consumerSecret === 'string' ? obj.consumerSecret.trim() : '';

  if (!siteUrl || !consumerKey || !consumerSecret) {
    throw new Error('آدرس سایت، کلید مصرف‌کننده و رمز مصرف‌کننده الزامی هستند.');
  }
  if (!consumerKey.startsWith('ck_') || consumerKey.length < 10) {
    throw new Error('کلید مصرف‌کننده (Consumer Key) باید با ck_ شروع شود.');
  }
  if (!consumerSecret.startsWith('cs_') || consumerSecret.length < 10) {
    throw new Error('رمز مصرف‌کننده (Consumer Secret) باید با cs_ شروع شود.');
  }

  return { siteUrl, consumerKey, consumerSecret };
}

async function wooRequest(
  baseUrl: URL,
  credentials: WooCredentials,
  endpointPath: string,
  options: {
    method?: 'GET' | 'PUT' | 'POST';
    query?: Record<string, string>;
    body?: Record<string, unknown>;
  } = {},
): Promise<unknown> {
  const fullUrl = new URL(baseUrl.toString());
  const normalizedBase = fullUrl.pathname.replace(/\/+$/, '');
  fullUrl.pathname = `${normalizedBase}/wp-json/wc/v3/${endpointPath.replace(/^\/+/, '')}`;

  if (options.query) {
    for (const [k, v] of Object.entries(options.query)) {
      fullUrl.searchParams.set(k, v);
    }
  }

  const authHeader = Buffer.from(
    `${credentials.consumerKey}:${credentials.consumerSecret}`,
    'utf8',
  ).toString('base64');

  const response = await fetch(fullUrl.toString(), {
    method: options.method ?? 'GET',
    redirect: 'error',
    headers: {
      Authorization: `Basic ${authHeader}`,
      Accept: 'application/json',
      'User-Agent': 'Taraz-WooCommerce-Manager/1.0',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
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

  return response.json();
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

function mapWooOrder(raw: Record<string, unknown>) {
  const billing = (raw.billing && typeof raw.billing === 'object' ? raw.billing : {}) as Record<string, unknown>;
  const lineItems = Array.isArray(raw.line_items) ? raw.line_items : [];
  const refunds = Array.isArray(raw.refunds) ? raw.refunds : [];
  const firstName = safeString(billing.first_name);
  const lastName = safeString(billing.last_name);
  const customerName = `${firstName} ${lastName}`.trim() || 'مشتری مهمان';
  const rawStatus = safeString(raw.status, 'pending');
  const status = ALLOWED_ORDER_STATUSES.has(rawStatus) ? rawStatus : 'pending';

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

function mapWooProduct(raw: Record<string, unknown>) {
  const images = Array.isArray(raw.images) ? raw.images : [];
  const categories = Array.isArray(raw.categories) ? raw.categories : [];
  const firstImg = images[0] && typeof images[0] === 'object' ? (images[0] as Record<string, unknown>) : null;
  const firstCat = categories[0] && typeof categories[0] === 'object' ? (categories[0] as Record<string, unknown>) : null;
  const imgSrc = firstImg ? safeString(firstImg.src, '') : '';
  const safeImgUrl = imgSrc.startsWith('https://') || imgSrc.startsWith('http://') ? imgSrc : undefined;

  const stockQty = raw.stock_quantity === null || raw.stock_quantity === undefined
    ? (raw.stock_status === 'outofstock' ? 0 : 25)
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

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/woo/env-status', (_req, res) => {
    const envCreds = getServerEnvCredentials();
    if (!envCreds) {
      res.json({ configured: false });
      return;
    }
    // Never return consumerKey, consumerSecret, or pushSecret to the client.
    res.json({
      configured: true,
      siteUrl: envCreds.siteUrl,
      storeName: envCreds.storeName,
    });
  });

  app.post('/api/woo/test', async (req, res) => {
    try {
      const credentials = parseCredentials(req.body);
      const baseUrl = await validateAndNormalizeStoreUrl(credentials.siteUrl);
      await wooRequest(baseUrl, credentials, 'orders', {
        query: { per_page: '1' },
      });

      res.json({
        ok: true,
        siteUrl: baseUrl.toString().replace(/\/+$/, ''),
        message: 'اتصال به فروشگاه ووکامرس با موفقیت برقرار شد.',
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'خطا در برقراری ارتباط با فروشگاه.';
      res.status(400).json({ ok: false, error: message });
    }
  });

  app.post('/api/woo/sync', async (req, res) => {
    try {
      const credentials = parseCredentials(req.body);
      const baseUrl = await validateAndNormalizeStoreUrl(credentials.siteUrl);

      const ninetyDaysAgo = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();

      const [ordersRaw, productsRaw] = await Promise.all([
        wooRequest(baseUrl, credentials, 'orders', {
          query: {
            per_page: '100',
            orderby: 'date',
            order: 'desc',
            after: ninetyDaysAgo,
          },
        }),
        wooRequest(baseUrl, credentials, 'products', {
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

      const firstRawOrder = Array.isArray(ordersRaw) && ordersRaw[0] && typeof ordersRaw[0] === 'object'
        ? (ordersRaw[0] as Record<string, unknown>)
        : null;
      const storeCurrency = firstRawOrder ? safeString(firstRawOrder.currency, '').toUpperCase() : '';

      res.json({
        ok: true,
        syncedAt: new Date().toISOString(),
        storeCurrency: storeCurrency || undefined,
        orders,
        products,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'خطا در دریافت اطلاعات فروشگاه.';
      res.status(400).json({ ok: false, error: message });
    }
  });

  app.post('/api/woo/orders/update', async (req, res) => {
    try {
      const credentials = parseCredentials(req.body);
      const baseUrl = await validateAndNormalizeStoreUrl(credentials.siteUrl);
      const body = req.body as Record<string, unknown>;
      const orderId = Number(body.orderId);

      if (!Number.isInteger(orderId) || orderId <= 0) {
        res.status(400).json({ ok: false, error: 'شناسه سفارش نامعتبر است.' });
        return;
      }

      const status = typeof body.status === 'string' ? body.status.trim() : '';
      const note = typeof body.note === 'string' ? body.note.trim() : '';
      const customerNote = body.customerNote === true;

      if (!status && !note) {
        res.status(400).json({ ok: false, error: 'وضعیت یا یادداشت جدید مشخص نشده است.' });
        return;
      }

      if (status) {
        if (!ALLOWED_ORDER_STATUSES.has(status)) {
          res.status(400).json({ ok: false, error: 'وضعیت سفارش مجاز نیست.' });
          return;
        }
        await wooRequest(baseUrl, credentials, `orders/${orderId}`, {
          method: 'PUT',
          body: { status },
        });
      }

      if (note) {
        await wooRequest(baseUrl, credentials, `orders/${orderId}/notes`, {
          method: 'POST',
          body: { note: note.slice(0, 500), customer_note: customerNote },
        });
      }

      res.json({ ok: true, orderId, status: status || undefined });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'خطا در به‌روزرسانی سفارش.';
      res.status(400).json({ ok: false, error: message });
    }
  });

  app.post('/api/woo/push/register', async (req, res) => {
    try {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const envCreds = getServerEnvCredentials();
      const siteUrlInput = safeString(body.siteUrl).trim() || envCreds?.siteUrl || '';
      const baseUrl = await validateAndNormalizeStoreUrl(siteUrlInput);
      const fcmToken = safeString(body.fcm_token).trim();
      const deviceId = safeString(body.device_id).trim();
      const appSecret = safeString(body.appSecret).trim() || envCreds?.pushSecret || '';

      if (!fcmToken || fcmToken.length < 10) {
        res.status(400).json({ ok: false, error: 'توکن دستگاه (fcm_token) نامعتبر است.' });
        return;
      }

      const fullUrl = new URL(baseUrl.toString());
      const normalizedBase = fullUrl.pathname.replace(/\/+$/, '');
      fullUrl.pathname = `${normalizedBase}/wp-json/zabilo/v1/push/register`;

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'User-Agent': 'Taraz-WooCommerce-Manager/1.0',
      };
      if (appSecret) {
        headers['X-App-Secret'] = appSecret;
      }

      const response = await fetch(fullUrl.toString(), {
        method: 'POST',
        redirect: 'error',
        headers,
        body: JSON.stringify({
          fcm_token: fcmToken,
          device_id: deviceId || 'taraz-manager-device',
          platform: 'android',
          app_version: '1.0.0',
          topic: 'zabilo_admin_orders',
        }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });

      if (!response.ok) {
        res.status(400).json({
          ok: false,
          error: `افزونه zebilo-push پاسخ نداد (کد ${response.status}). مسیر /wp-json/zabilo/v1/push/register را بررسی کنید.`,
        });
        return;
      }

      res.json({ ok: true, message: 'دستگاه با موفقیت در افزونه zebilo-push ثبت شد.' });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'خطا در ثبت دستگاه اعلان.';
      res.status(400).json({ ok: false, error: message });
    }
  });

  app.post('/api/woo/products/update', async (req, res) => {
    try {
      const credentials = parseCredentials(req.body);
      const baseUrl = await validateAndNormalizeStoreUrl(credentials.siteUrl);
      const body = req.body as Record<string, unknown>;
      const productId = Number(body.productId);
      const stockQuantity = Number(body.stockQuantity);
      const price = body.price !== undefined ? Number(body.price) : undefined;

      if (!Number.isInteger(productId) || productId <= 0) {
        res.status(400).json({ ok: false, error: 'شناسه محصول نامعتبر است.' });
        return;
      }
      if (!Number.isInteger(stockQuantity) || stockQuantity < 0 || stockQuantity > 1_000_000) {
        res.status(400).json({ ok: false, error: 'تعداد موجودی باید یک عدد صحیح غیرمنفی باشد.' });
        return;
      }

      const payload: Record<string, unknown> = {
        manage_stock: true,
        stock_quantity: stockQuantity,
        stock_status: stockQuantity > 0 ? 'instock' : 'outofstock',
      };

      if (price !== undefined) {
        if (!Number.isFinite(price) || price < 0) {
          res.status(400).json({ ok: false, error: 'قیمت وارد شده نامعتبر است.' });
          return;
        }
        payload.regular_price = String(Math.round(price));
      }

      await wooRequest(baseUrl, credentials, `products/${productId}`, {
        method: 'PUT',
        body: payload,
      });

      res.json({ ok: true, productId, stockQuantity, price });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'خطا در به‌روزرسانی موجودی محصول.';
      res.status(400).json({ ok: false, error: message });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get(/^(?!\/api\/).*/, (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Taraz server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
