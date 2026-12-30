import express from 'express';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import {
  buildTarazUpstreamHeaders,
  extractTarazIdempotencyKey,
  matchTarazProxyRoute,
  parseTarazUpstreamBody,
} from './src/utils/tarazProxy';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const REQUEST_TIMEOUT_MS = 12_000;
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const IDEMPOTENCY_TTL_MS = 10 * 60 * 1000;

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

interface ServerSession {
  token: string;
  siteUrl: string;
  storeName: string;
  storeCurrency?: string;
  user: {
    id: number;
    displayName: string;
    username: string;
    role: 'owner' | 'manager';
  };
  storeTimezone?: string;
  storeToday?: string;
  wpPluginToken?: string;
  usesWpPlugin: boolean;
  expiresAtMs: number;
}

interface IdempotencyEntry {
  endpoint: string;
  actorScope: string;
  response: Record<string, unknown>;
  expiresAtMs: number;
}

interface LoginThrottleEntry {
  count: number;
  resetAtMs: number;
}

const activeSessions = new Map<string, ServerSession>();
const idempotencyCache = new Map<string, IdempotencyEntry>();
const loginThrottle = new Map<string, LoginThrottleEntry>();
const LOGIN_THROTTLE_MAX = 10;
const LOGIN_THROTTLE_WINDOW_MS = 15 * 60 * 1000;

function pruneExpiredMaps() {
  const now = Date.now();
  for (const [k, s] of activeSessions.entries()) {
    if (s.expiresAtMs <= now) activeSessions.delete(k);
  }
  for (const [k, e] of idempotencyCache.entries()) {
    if (e.expiresAtMs <= now) idempotencyCache.delete(k);
  }
  for (const [k, t] of loginThrottle.entries()) {
    if (t.resetAtMs <= now) loginThrottle.delete(k);
  }
}

function getIdempotencyActorScope(req: express.Request, credentials: WooCredentials): string {
  const session = getAuthenticatedSession(req);
  if (session) {
    return `wp:${session.user.id}:${session.siteUrl}`;
  }
  const digest = crypto
    .createHash('sha256')
    .update(`${credentials.siteUrl}|${credentials.consumerKey}`)
    .digest('hex')
    .slice(0, 16);
  return `key:${digest}`;
}

function getBearerTokenFromReq(req: express.Request): string {
  const auth = req.headers.authorization;
  if (typeof auth !== 'string') return '';
  const m = auth.match(/^\s*Bearer\s+(\S+)\s*$/i);
  return m ? m[1].trim() : '';
}

function getAuthenticatedSession(req: express.Request): ServerSession | null {
  pruneExpiredMaps();
  const token = getBearerTokenFromReq(req);
  if (!token) return null;
  const session = activeSessions.get(token);
  if (!session) return null;
  if (session.expiresAtMs <= Date.now()) {
    activeSessions.delete(token);
    return null;
  }
  return session;
}

function extractIdempotencyKey(req: express.Request): string {
  const headerVal = req.headers['x-idempotency-key'];
  const raw =
    typeof headerVal === 'string' && headerVal.trim()
      ? headerVal.trim()
      : req.body && typeof req.body === 'object' && typeof (req.body as Record<string, unknown>).clientRequestId === 'string'
        ? String((req.body as Record<string, unknown>).clientRequestId).trim()
        : '';
  const clean = raw.replace(/[^a-zA-Z0-9_\-:.]/g, '');
  return clean.length >= 8 ? clean.slice(0, 100) : '';
}

function getCachedIdempotency(
  key: string,
  endpoint: string,
  actorScope: string,
): Record<string, unknown> | null {
  if (!key) return null;
  pruneExpiredMaps();
  const scopedKey = `${actorScope}|${endpoint}|${key}`;
  const entry = idempotencyCache.get(scopedKey);
  if (!entry || entry.endpoint !== endpoint || entry.actorScope !== actorScope || entry.expiresAtMs <= Date.now()) {
    return null;
  }
  return entry.response;
}

function setCachedIdempotency(
  key: string,
  endpoint: string,
  actorScope: string,
  response: Record<string, unknown>,
) {
  if (!key) return;
  if (idempotencyCache.size > 500) {
    pruneExpiredMaps();
  }
  const scopedKey = `${actorScope}|${endpoint}|${key}`;
  idempotencyCache.set(scopedKey, {
    endpoint,
    actorScope,
    response,
    expiresAtMs: Date.now() + IDEMPOTENCY_TTL_MS,
  });
}

function isPrivateOrBlockedIp(ip: string): boolean {
  const normalized = ip.toLowerCase();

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

async function validateAndNormalizeStoreUrl(rawUrl: unknown, requireHttps = false): Promise<URL> {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw new Error('آدرس فروشگاه وارد نشده است.');
  }

  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('فرمت آدرس فروشگاه نامعتبر است. مثال: https://zebilo.ir');
  }

  if (requireHttps && parsed.protocol !== 'https:') {
    throw new Error('برای احراز هویت امن، آدرس فروشگاه باید با https:// شروع شود.');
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

function parseCredentials(req: express.Request): WooCredentials {
  const body = req.body;
  if (!body || typeof body !== 'object') {
    throw new Error('اطلاعات ارسالی نامعتبر است.');
  }
  const obj = body as Record<string, unknown>;
  if (obj.useServerEnv === true) {
    const session = getAuthenticatedSession(req);
    if (!session) {
      const err = new Error('برای دسترسی به اطلاعات زنده فروشگاه، ابتدا با حساب مدیر وردپرس وارد شوید.') as Error & { statusCode?: number };
      err.statusCode = 401;
      throw err;
    }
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

function getHttpStatus(err: unknown): number {
  if (err && typeof err === 'object' && 'statusCode' in err) {
    const code = Number((err as { statusCode?: unknown }).statusCode);
    if (code >= 400 && code < 600) return code;
  }
  return 400;
}

interface WooResponseMeta {
  data: unknown;
  total: number;
  totalPages: number;
}

async function wooRequestWithMeta(
  baseUrl: URL,
  credentials: WooCredentials,
  endpointPath: string,
  options: {
    method?: 'GET' | 'PUT' | 'POST';
    query?: Record<string, string>;
    body?: Record<string, unknown>;
  } = {},
): Promise<WooResponseMeta> {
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
      'User-Agent': 'Taraz-WooCommerce-Manager/1.1',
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

  const data = await response.json();
  const totalHeader = Number(response.headers.get('x-wp-total'));
  const totalPagesHeader = Number(response.headers.get('x-wp-totalpages'));
  const fallbackTotal = Array.isArray(data) ? data.length : 0;

  return {
    data,
    total: Number.isFinite(totalHeader) && totalHeader >= 0 ? totalHeader : fallbackTotal,
    totalPages: Number.isFinite(totalPagesHeader) && totalPagesHeader >= 1 ? totalPagesHeader : 1,
  };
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
  const res = await wooRequestWithMeta(baseUrl, credentials, endpointPath, options);
  return res.data;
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

function mapWooProduct(raw: Record<string, unknown>) {
  const images = Array.isArray(raw.images) ? raw.images : [];
  const categories = Array.isArray(raw.categories) ? raw.categories : [];
  const firstImg = images[0] && typeof images[0] === 'object' ? (images[0] as Record<string, unknown>) : null;
  const firstCat = categories[0] && typeof categories[0] === 'object' ? (categories[0] as Record<string, unknown>) : null;
  const imgSrc = firstImg ? safeString(firstImg.src, '') : '';
  const safeImgUrl = imgSrc.startsWith('https://') || imgSrc.startsWith('http://') ? imgSrc : undefined;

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

async function fetchStoreCurrencyViaApi(baseUrl: URL, credentials: WooCredentials): Promise<string | undefined> {
  try {
    const raw = await wooRequest(baseUrl, credentials, 'settings/general/woocommerce_currency');
    if (raw && typeof raw === 'object') {
      const value = safeString((raw as Record<string, unknown>).value, '').toUpperCase();
      if (value === 'IRT' || value === 'IRR') return value;
    }
  } catch {
    // Fallback to order currency if settings endpoint is restricted
  }
  return undefined;
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/woo/env-status', (_req, res) => {
    const envCreds = getServerEnvCredentials();
    if (!envCreds) {
      res.json({ configured: false, authRequired: true });
      return;
    }
    // Never return consumerKey, consumerSecret, or pushSecret to the client.
    res.json({
      configured: true,
      authRequired: true,
      siteUrl: envCreds.siteUrl,
      storeName: envCreds.storeName,
    });
  });

  // WordPress-based manager login (Application Password -> revocable in-memory Bearer token).
  app.post('/api/auth/wp-login', async (req, res) => {
    try {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const envCreds = getServerEnvCredentials();
      const siteUrlInput = safeString(body.siteUrl).trim() || envCreds?.siteUrl || '';
      const username = safeString(body.username).trim();
      const applicationPassword = safeString(body.applicationPassword).replace(/\s+/g, '');

      if (!username || !applicationPassword) {
        res.status(400).json({
          ok: false,
          error: 'نام کاربری وردپرس و رمز برنامه (Application Password) الزامی هستند.',
        });
        return;
      }

      const baseUrl = await validateAndNormalizeStoreUrl(siteUrlInput, true);
      const normalizedBase = baseUrl.pathname.replace(/\/+$/, '');

      pruneExpiredMaps();
      const throttleKey = crypto
        .createHash('sha256')
        .update(`${req.ip || 'unknown'}|${username.toLowerCase()}`)
        .digest('hex');
      const throttleEntry = loginThrottle.get(throttleKey);
      if (throttleEntry && throttleEntry.resetAtMs > Date.now() && throttleEntry.count >= LOGIN_THROTTLE_MAX) {
        res.status(429).json({
          ok: false,
          error: 'تعداد تلاش‌های ناموفق زیاد بوده است. لطفاً ۱۵ دقیقه دیگر دوباره امتحان کنید.',
        });
        return;
      }
      const recordLoginFailure = () => {
        const now = Date.now();
        const prev = loginThrottle.get(throttleKey);
        if (!prev || prev.resetAtMs <= now) {
          loginThrottle.set(throttleKey, { count: 1, resetAtMs: now + LOGIN_THROTTLE_WINDOW_MS });
        } else {
          loginThrottle.set(throttleKey, { count: prev.count + 1, resetAtMs: prev.resetAtMs });
        }
      };

      // 1) Prefer upgraded Taraz WP plugin auth endpoint (/wp-json/taraz/v1/auth/login)
      let wpPluginToken: string | undefined;
      let usesWpPlugin = false;
      let storeName = envCreds?.storeName || 'فروشگاه زبیلو';
      let storeCurrency: string | undefined;
      let storeTimezone: string | undefined;
      let storeToday: string | undefined;
      let userObj: { id: number; displayName: string; username: string; role: 'owner' | 'manager' } | null = null;

      try {
        const pluginLoginUrl = new URL(baseUrl.toString());
        pluginLoginUrl.pathname = `${normalizedBase}/wp-json/taraz/v1/auth/login`;
        const pluginResp = await fetch(pluginLoginUrl.toString(), {
          method: 'POST',
          redirect: 'error',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'User-Agent': 'Taraz-WooCommerce-Manager/1.2',
          },
          body: JSON.stringify({
            username,
            applicationPassword,
            deviceName: 'Taraz Web Proxy',
            platform: 'web',
          }),
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });

        if (pluginResp.ok) {
          const data = (await pluginResp.json()) as Record<string, unknown>;
          if (data.ok && typeof data.token === 'string' && data.user && typeof data.user === 'object') {
            const u = data.user as Record<string, unknown>;
            wpPluginToken = data.token;
            usesWpPlugin = true;
            storeName = safeString(data.storeName, storeName);
            storeCurrency = safeString(data.storeCurrency, '').toUpperCase() || undefined;
            storeTimezone = safeString(data.storeTimezone, '') || undefined;
            storeToday = safeString(data.storeToday, '') || undefined;
            userObj = {
              id: safeNumber(u.id, 0),
              displayName: safeString(u.displayName, username),
              username: safeString(u.username, username),
              role: u.role === 'owner' ? 'owner' : 'manager',
            };
          }
        } else if (pluginResp.status === 401 || pluginResp.status === 403 || pluginResp.status === 429) {
          if (pluginResp.status === 401) recordLoginFailure();
          const errData = (await pluginResp.json().catch(() => ({}))) as Record<string, unknown>;
          res.status(pluginResp.status).json({
            ok: false,
            error: safeString(errData.error, 'نام کاربری یا رمز برنامه وردپرس نامعتبر است.'),
          });
          return;
        }
      } catch {
        // Plugin v1.1 may not be installed yet; fall back to WordPress core Application Password check below.
      }

      // 2) Fallback: verify directly against WordPress Core REST API (/wp-json/wp/v2/users/me?context=edit)
      if (!userObj) {
        const meUrl = new URL(baseUrl.toString());
        meUrl.pathname = `${normalizedBase}/wp-json/wp/v2/users/me`;
        meUrl.searchParams.set('context', 'edit');

        const basic = Buffer.from(`${username}:${applicationPassword}`, 'utf8').toString('base64');
        const meResp = await fetch(meUrl.toString(), {
          method: 'GET',
          redirect: 'error',
          headers: {
            Authorization: `Basic ${basic}`,
            Accept: 'application/json',
            'User-Agent': 'Taraz-WooCommerce-Manager/1.1',
          },
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });

        if (meResp.status === 401 || meResp.status === 403) {
          recordLoginFailure();
          res.status(401).json({
            ok: false,
            error: 'نام کاربری یا رمز برنامه (Application Password) وردپرس نامعتبر است.',
          });
          return;
        }
        if (!meResp.ok) {
          res.status(400).json({
            ok: false,
            error: `وردپرس پاسخ مناسب برنگرداند (کد ${meResp.status}).`,
          });
          return;
        }

        const meData = (await meResp.json()) as Record<string, unknown>;
        const roles = Array.isArray(meData.roles) ? meData.roles.map(String) : [];
        const caps = (meData.capabilities && typeof meData.capabilities === 'object'
          ? meData.capabilities
          : {}) as Record<string, unknown>;
        const canManage =
          caps.manage_woocommerce === true ||
          caps.manage_options === true ||
          roles.includes('administrator') ||
          roles.includes('shop_manager');

        if (!canManage) {
          res.status(403).json({
            ok: false,
            error: 'این حساب کاربری وردپرس مجوز مدیریت فروشگاه ووکامرس ندارد.',
          });
          return;
        }

        const isOwner = caps.manage_options === true || roles.includes('administrator');
        userObj = {
          id: safeNumber(meData.id, 0),
          displayName: safeString(meData.name, username),
          username: safeString(meData.slug, username),
          role: isOwner ? 'owner' : 'manager',
        };
      }

      loginThrottle.delete(throttleKey);
      const sessionToken = `tzweb_${crypto.randomBytes(32).toString('hex')}`;
      const expiresAtMs = Date.now() + SESSION_TTL_MS;
      activeSessions.set(sessionToken, {
        token: sessionToken,
        siteUrl: baseUrl.toString().replace(/\/+$/, ''),
        storeName,
        storeCurrency,
        storeTimezone,
        storeToday,
        user: userObj,
        wpPluginToken,
        usesWpPlugin,
        expiresAtMs,
      });

      res.json({
        ok: true,
        token: sessionToken,
        expiresAt: new Date(expiresAtMs).toISOString(),
        siteUrl: baseUrl.toString().replace(/\/+$/, ''),
        storeName,
        storeCurrency,
        storeTimezone,
        storeToday,
        usesWpPlugin,
        hasServerWooEnv: Boolean(envCreds),
        user: userObj,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'خطا در ورود با حساب وردپرس.';
      res.status(getHttpStatus(err)).json({ ok: false, error: message });
    }
  });

  app.get('/api/auth/me', (req, res) => {
    const session = getAuthenticatedSession(req);
    if (!session) {
      res.status(401).json({ ok: false, error: 'نشست کاربری معتبر نیست.' });
      return;
    }
    res.json({
      ok: true,
      siteUrl: session.siteUrl,
      storeName: session.storeName,
      storeCurrency: session.storeCurrency,
      usesWpPlugin: session.usesWpPlugin,
      hasServerWooEnv: Boolean(getServerEnvCredentials()),
      expiresAt: new Date(session.expiresAtMs).toISOString(),
      user: session.user,
    });
  });

  app.post('/api/auth/logout', async (req, res) => {
    const session = getAuthenticatedSession(req);
    if (session) {
      if (session.usesWpPlugin && session.wpPluginToken) {
        try {
          const baseUrl = await validateAndNormalizeStoreUrl(session.siteUrl, true);
          const logoutUrl = new URL(baseUrl.toString());
          logoutUrl.pathname = `${logoutUrl.pathname.replace(/\/+$/, '')}/wp-json/taraz/v1/auth/logout`;
          await fetch(logoutUrl.toString(), {
            method: 'POST',
            redirect: 'error',
            headers: {
              Authorization: `Bearer ${session.wpPluginToken}`,
              Accept: 'application/json',
            },
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
          });
        } catch {
          // Best-effort remote revoke
        }
      }
      activeSessions.delete(session.token);
    }
    res.json({ ok: true });
  });

  app.post('/api/woo/test', async (req, res) => {
    try {
      const credentials = parseCredentials(req);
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
      res.status(getHttpStatus(err)).json({ ok: false, error: message });
    }
  });

  app.post('/api/woo/sync', async (req, res) => {
    try {
      const credentials = parseCredentials(req);
      const baseUrl = await validateAndNormalizeStoreUrl(credentials.siteUrl);
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const ordersPage = Math.max(1, Math.floor(safeNumber(body.ordersPage, 1)));
      const productsPage = Math.max(1, Math.floor(safeNumber(body.productsPage, 1)));
      const perPage = Math.max(1, Math.min(100, Math.floor(safeNumber(body.perPage, 100))));
      const days = Math.max(1, Math.min(365, Math.floor(safeNumber(body.days, 90))));

      const afterIso = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

      const [ordersRes, productsRes, settingsCurrency] = await Promise.all([
        wooRequestWithMeta(baseUrl, credentials, 'orders', {
          query: {
            per_page: String(perPage),
            page: String(ordersPage),
            orderby: 'date',
            order: 'desc',
            after: afterIso,
          },
        }),
        wooRequestWithMeta(baseUrl, credentials, 'products', {
          query: {
            per_page: String(perPage),
            page: String(productsPage),
            status: 'publish',
          },
        }),
        fetchStoreCurrencyViaApi(baseUrl, credentials),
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

      const firstRawOrder = Array.isArray(ordersRes.data) && ordersRes.data[0] && typeof ordersRes.data[0] === 'object'
        ? (ordersRes.data[0] as Record<string, unknown>)
        : null;
      const orderCurrency = firstRawOrder ? safeString(firstRawOrder.currency, '').toUpperCase() : '';
      const storeCurrency = settingsCurrency || orderCurrency || undefined;

      res.json({
        ok: true,
        syncedAt: new Date().toISOString(),
        storeCurrency,
        orders,
        products,
        pagination: {
          orders: {
            page: ordersPage,
            perPage,
            total: ordersRes.total,
            totalPages: ordersRes.totalPages,
            hasMore: ordersPage < ordersRes.totalPages,
          },
          products: {
            page: productsPage,
            perPage,
            total: productsRes.total,
            totalPages: productsRes.totalPages,
            hasMore: productsPage < productsRes.totalPages,
          },
        },
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'خطا در دریافت اطلاعات فروشگاه.';
      res.status(getHttpStatus(err)).json({ ok: false, error: message });
    }
  });

  app.post('/api/woo/orders/page', async (req, res) => {
    try {
      const credentials = parseCredentials(req);
      const baseUrl = await validateAndNormalizeStoreUrl(credentials.siteUrl);
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const page = Math.max(1, Math.floor(safeNumber(body.page, 1)));
      const perPage = Math.max(1, Math.min(100, Math.floor(safeNumber(body.perPage, 100))));
      const days = Math.max(1, Math.min(365, Math.floor(safeNumber(body.days, 90))));
      const afterIso = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

      const ordersRes = await wooRequestWithMeta(baseUrl, credentials, 'orders', {
        query: {
          per_page: String(perPage),
          page: String(page),
          orderby: 'date',
          order: 'desc',
          after: afterIso,
        },
      });

      const orders = Array.isArray(ordersRes.data)
        ? ordersRes.data.map((entry) => mapWooOrder((entry ?? {}) as Record<string, unknown>))
        : [];

      res.json({
        ok: true,
        orders,
        pagination: {
          page,
          perPage,
          total: ordersRes.total,
          totalPages: ordersRes.totalPages,
          hasMore: page < ordersRes.totalPages,
        },
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'خطا در دریافت صفحه جدید سفارش‌ها.';
      res.status(getHttpStatus(err)).json({ ok: false, error: message });
    }
  });

  app.post('/api/woo/products/page', async (req, res) => {
    try {
      const credentials = parseCredentials(req);
      const baseUrl = await validateAndNormalizeStoreUrl(credentials.siteUrl);
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const page = Math.max(1, Math.floor(safeNumber(body.page, 1)));
      const perPage = Math.max(1, Math.min(100, Math.floor(safeNumber(body.perPage, 100))));

      const productsRes = await wooRequestWithMeta(baseUrl, credentials, 'products', {
        query: {
          per_page: String(perPage),
          page: String(page),
          status: 'publish',
        },
      });

      const products = Array.isArray(productsRes.data)
        ? productsRes.data.map((entry) => mapWooProduct((entry ?? {}) as Record<string, unknown>))
        : [];

      res.json({
        ok: true,
        products,
        pagination: {
          page,
          perPage,
          total: productsRes.total,
          totalPages: productsRes.totalPages,
          hasMore: page < productsRes.totalPages,
        },
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'خطا در دریافت صفحه جدید محصولات.';
      res.status(getHttpStatus(err)).json({ ok: false, error: message });
    }
  });

  app.post('/api/woo/orders/notes', async (req, res) => {
    try {
      const credentials = parseCredentials(req);
      const baseUrl = await validateAndNormalizeStoreUrl(credentials.siteUrl);
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const orderId = Number(body.orderId);
      if (!Number.isInteger(orderId) || orderId <= 0) {
        res.status(400).json({ ok: false, error: 'شناسه سفارش نامعتبر است.' });
        return;
      }
      const rawNotes = await wooRequest(baseUrl, credentials, `orders/${orderId}/notes`, {
        query: { per_page: '30' },
      });
      const notes = Array.isArray(rawNotes)
        ? rawNotes.map((entry) => {
            const n = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>;
            return {
              id: `wc-note-${safeString(n.id, String(Date.now()))}`,
              text: safeString(n.note, '').replace(/<[^>]*>/g, ''),
              createdAt: safeString(n.date_created_gmt || n.date_created, new Date().toISOString()),
              customerNote: Boolean(n.customer_note),
            };
          })
        : [];

      res.json({ ok: true, orderId, notes });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'خطا در دریافت یادداشت‌های سفارش.';
      res.status(getHttpStatus(err)).json({ ok: false, error: message });
    }
  });

  app.post('/api/woo/orders/update', async (req, res) => {
    try {
      const credentials = parseCredentials(req);
      const actorScope = getIdempotencyActorScope(req, credentials);
      const idemKey = extractIdempotencyKey(req);
      const cached = getCachedIdempotency(idemKey, 'orders/update', actorScope);
      if (cached) {
        res.json(cached);
        return;
      }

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

      const responseData = { ok: true, orderId, status: status || undefined };
      setCachedIdempotency(idemKey, 'orders/update', actorScope, responseData);
      res.json(responseData);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'خطا در به‌روزرسانی سفارش.';
      res.status(getHttpStatus(err)).json({ ok: false, error: message });
    }
  });

  app.post('/api/woo/push/register', async (req, res) => {
    try {
      const session = getAuthenticatedSession(req);
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const envCreds = getServerEnvCredentials();
      const siteUrlInput = safeString(body.siteUrl).trim() || envCreds?.siteUrl || '';
      const baseUrl = await validateAndNormalizeStoreUrl(siteUrlInput);
      const fcmToken = safeString(body.fcm_token).trim();
      const deviceId = safeString(body.device_id).trim();
      const appSecret = safeString(body.appSecret).trim() || (session ? envCreds?.pushSecret || '' : '');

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
        'User-Agent': 'Taraz-WooCommerce-Manager/1.1',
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
          app_version: '1.1.0',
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
      res.status(getHttpStatus(err)).json({ ok: false, error: message });
    }
  });

  app.post('/api/woo/products/update', async (req, res) => {
    try {
      const credentials = parseCredentials(req);
      const actorScope = getIdempotencyActorScope(req, credentials);
      const idemKey = extractIdempotencyKey(req);
      const cached = getCachedIdempotency(idemKey, 'products/update', actorScope);
      if (cached) {
        res.json(cached);
        return;
      }

      const baseUrl = await validateAndNormalizeStoreUrl(credentials.siteUrl);
      const body = req.body as Record<string, unknown>;
      const productId = Number(body.productId);
      const manageStock = body.manageStock !== false;
      const stockQuantity = body.stockQuantity === null ? null : Number(body.stockQuantity);
      const price = body.price !== undefined ? Number(body.price) : undefined;

      if (!Number.isInteger(productId) || productId <= 0) {
        res.status(400).json({ ok: false, error: 'شناسه محصول نامعتبر است.' });
        return;
      }

      const payload: Record<string, unknown> = {};
      if (stockQuantity !== null) {
        if (!Number.isInteger(stockQuantity) || stockQuantity < 0 || stockQuantity > 1_000_000) {
          res.status(400).json({ ok: false, error: 'تعداد موجودی باید یک عدد صحیح غیرمنفی باشد.' });
          return;
        }
        payload.manage_stock = true;
        payload.stock_quantity = stockQuantity;
        payload.stock_status = stockQuantity > 0 ? 'instock' : 'outofstock';
      } else if (!manageStock) {
        payload.manage_stock = false;
        payload.stock_status = 'instock';
      }

      if (price !== undefined) {
        if (!Number.isFinite(price) || price < 0) {
          res.status(400).json({ ok: false, error: 'قیمت وارد شده نامعتبر است.' });
          return;
        }
        const roundedPrice = Math.round(price);
        payload.regular_price = String(roundedPrice);
        // Check existing sale_price so lowering regular_price below sale_price never breaks WooCommerce pricing.
        try {
          const existing = (await wooRequest(baseUrl, credentials, `products/${productId}`, {
            query: { _fields: 'sale_price' },
          })) as Record<string, unknown>;
          const existingSale = safeString(existing.sale_price, '');
          if (existingSale && Number.isFinite(Number(existingSale)) && Number(existingSale) >= roundedPrice) {
            payload.sale_price = '';
          }
        } catch {
          // Proceed with regular_price update if pre-read fails
        }
      }

      await wooRequest(baseUrl, credentials, `products/${productId}`, {
        method: 'PUT',
        body: payload,
      });

      const responseData = {
        ok: true,
        productId,
        stockQuantity,
        manageStock,
        price,
        saleCleared: payload.sale_price === '',
      };
      setCachedIdempotency(idemKey, 'products/update', actorScope, responseData);
      res.json(responseData);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'خطا در به‌روزرسانی موجودی محصول.';
      res.status(getHttpStatus(err)).json({ ok: false, error: message });
    }
  });

  // Authenticated proxy for Taraz WordPress Plugin v1.2+ management APIs (tasks, order-ops, read-only GET /orders/{id}).
  app.all(/^\/api\/taraz(\/.*)$/, async (req, res) => {
    try {
      const session = getAuthenticatedSession(req);
      if (!session) {
        res.status(401).json({ ok: false, error: 'برای دسترسی به مدیریت روزانه، ابتدا با حساب وردپرس وارد شوید.' });
        return;
      }
      if (!session.usesWpPlugin || !session.wpPluginToken) {
        res.status(503).json({
          ok: false,
          error: 'افزونه تراز نسخه ۱.۳ یا بالاتر روی وردپرس فعال نیست. برای استفاده از عملیات سفارش‌ها و وظایف در دیتابیس مرکزی، فایل zip افزونه را روی وردپرس نصب کنید.',
        });
        return;
      }

      const rawSubPath = req.params[0] || '';
      const rawQuery = req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : '';
      const routeMatch = matchTarazProxyRoute(req.method, rawSubPath);
      if (!routeMatch.allowed) {
        res.status(403).json({ ok: false, error: 'مسیر یا متد درخواستی مجاز نیست.' });
        return;
      }

      const baseUrl = await validateAndNormalizeStoreUrl(session.siteUrl, true);
      const targetUrl = new URL(baseUrl.toString());
      targetUrl.pathname = `${targetUrl.pathname.replace(/\/+$/, '')}/wp-json/taraz/v1${routeMatch.subPath}`;
      if (rawQuery) {
        const incomingParams = new URLSearchParams(rawQuery);
        incomingParams.forEach((value, key) => {
          targetUrl.searchParams.set(key, value);
        });
      }

      const idemKey = extractTarazIdempotencyKey(req.headers['x-idempotency-key'], req.body);
      const headers = buildTarazUpstreamHeaders({
        bearerToken: session.wpPluginToken,
        method: routeMatch.method,
        idempotencyKey: idemKey || undefined,
      });

      const bodyStr = routeMatch.method === 'POST' ? JSON.stringify(req.body ?? {}) : undefined;

      const upstream = await fetch(targetUrl.toString(), {
        method: routeMatch.method,
        redirect: 'error',
        headers,
        body: bodyStr,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });

      const retryAfter = upstream.headers.get('retry-after');
      if (retryAfter) {
        res.setHeader('Retry-After', retryAfter);
      }

      const text = await upstream.text();
      res.status(upstream.status).json(parseTarazUpstreamBody(upstream.status, text));
    } catch (err) {
      const isTimeout =
        err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
      const isFetchFail = err instanceof TypeError;
      if (isTimeout) {
        res.status(504).json({ ok: false, error: 'زمان انتظار برای پاسخ سرور وردپرس به پایان رسید. لطفاً دوباره تلاش کنید.' });
        return;
      }
      if (isFetchFail) {
        res.status(502).json({ ok: false, error: 'ارتباط با سرور وردپرس برقرار نشد. وضعیت اتصال اینترنت یا سایت را بررسی کنید.' });
        return;
      }
      const message = err instanceof Error ? err.message : 'خطا در ارتباط با افزونه تراز.';
      res.status(getHttpStatus(err)).json({ ok: false, error: message });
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
