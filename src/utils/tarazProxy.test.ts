import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import {
  buildTarazUpstreamHeaders,
  extractTarazIdempotencyKey,
  matchTarazProxyRoute,
  parseTarazUpstreamBody,
} from './tarazProxy';

test('matchTarazProxyRoute allows exact GET /orders/{id} and blocks writes/other subpaths', () => {
  assert.deepEqual(matchTarazProxyRoute('GET', '/orders/123'), {
    allowed: true,
    group: 'orders',
    method: 'GET',
    subPath: '/orders/123',
  });

  // Disallowed methods on /orders/{id}
  assert.equal(matchTarazProxyRoute('POST', '/orders/123').allowed, false);
  assert.equal(matchTarazProxyRoute('PUT', '/orders/123').allowed, false);
  assert.equal(matchTarazProxyRoute('PATCH', '/orders/123').allowed, false);
  assert.equal(matchTarazProxyRoute('DELETE', '/orders/123').allowed, false);

  // Disallowed paths under /orders
  assert.equal(matchTarazProxyRoute('GET', '/orders').allowed, false);
  assert.equal(matchTarazProxyRoute('GET', '/orders/').allowed, false);
  assert.equal(matchTarazProxyRoute('GET', '/orders/0').allowed, false);
  assert.equal(matchTarazProxyRoute('GET', '/orders/-12').allowed, false);
  assert.equal(matchTarazProxyRoute('GET', '/orders/abc').allowed, false);
  assert.equal(matchTarazProxyRoute('GET', '/orders/123/').allowed, false);
  assert.equal(matchTarazProxyRoute('GET', '/orders/123/notes').allowed, false);
  assert.equal(matchTarazProxyRoute('POST', '/orders/update').allowed, false);
});

test('matchTarazProxyRoute allows exact /order-ops routes and methods only', () => {
  assert.equal(matchTarazProxyRoute('GET', '/order-ops/board').allowed, true);
  assert.equal(matchTarazProxyRoute('POST', '/order-ops/42').allowed, true);
  assert.equal(matchTarazProxyRoute('GET', '/order-ops/42/history').allowed, true);
  assert.equal(matchTarazProxyRoute('GET', '/order-ops/42/issues').allowed, true);
  assert.equal(matchTarazProxyRoute('POST', '/order-ops/42/issues').allowed, true);
  assert.equal(matchTarazProxyRoute('POST', '/order-ops/issues/9').allowed, true);

  // Wrong methods must be blocked
  assert.equal(matchTarazProxyRoute('POST', '/order-ops/board').allowed, false);
  assert.equal(matchTarazProxyRoute('GET', '/order-ops/42').allowed, false);
  assert.equal(matchTarazProxyRoute('PUT', '/order-ops/42').allowed, false);
  assert.equal(matchTarazProxyRoute('DELETE', '/order-ops/42').allowed, false);
  assert.equal(matchTarazProxyRoute('POST', '/order-ops/42/history').allowed, false);
  assert.equal(matchTarazProxyRoute('GET', '/order-ops/issues/9').allowed, false);
  assert.equal(matchTarazProxyRoute('DELETE', '/order-ops/issues/9').allowed, false);

  // Malformed or unknown subpaths must be blocked
  assert.equal(matchTarazProxyRoute('GET', '/order-ops').allowed, false);
  assert.equal(matchTarazProxyRoute('POST', '/order-ops/0').allowed, false);
  assert.equal(matchTarazProxyRoute('GET', '/order-ops/42/extra').allowed, false);
  assert.equal(matchTarazProxyRoute('POST', '/order-ops/issues/0').allowed, false);
  assert.equal(matchTarazProxyRoute('POST', '/order-ops/issues/9/delete').allowed, false);
});

test('matchTarazProxyRoute preserves /tasks and blocks forbidden endpoints and traversal', () => {
  assert.equal(matchTarazProxyRoute('GET', '/tasks').allowed, true);
  assert.equal(matchTarazProxyRoute('POST', '/tasks').allowed, true);
  assert.equal(matchTarazProxyRoute('POST', '/tasks/15/postpone').allowed, true);
  assert.equal(matchTarazProxyRoute('GET', '/tasks/15/history').allowed, true);
  assert.equal(matchTarazProxyRoute('DELETE', '/tasks/15').allowed, false);
  assert.equal(matchTarazProxyRoute('PUT', '/tasks/15').allowed, false);

  // Non-allowlisted WP endpoints
  assert.equal(matchTarazProxyRoute('GET', '/backup/export').allowed, false);
  assert.equal(matchTarazProxyRoute('POST', '/okala/report').allowed, false);
  assert.equal(matchTarazProxyRoute('GET', '/okala/runs').allowed, true);
  assert.equal(matchTarazProxyRoute('POST', '/okala/runs').allowed, false);
  assert.equal(matchTarazProxyRoute('POST', '/auth/login').allowed, false);
  assert.equal(matchTarazProxyRoute('POST', '/products/update').allowed, false);

  // Path traversal / encoding / double slashes
  assert.equal(matchTarazProxyRoute('GET', '/tasks/../backup/export').allowed, false);
  assert.equal(matchTarazProxyRoute('GET', '/orders/12%2F3').allowed, false);
  assert.equal(matchTarazProxyRoute('GET', '/order-ops//board').allowed, false);
  assert.equal(matchTarazProxyRoute('GET', '/orders/12\\3').allowed, false);
});

test('extractTarazIdempotencyKey prefers header, sanitizes, and enforces length bounds', () => {
  assert.equal(extractTarazIdempotencyKey('ops_12345678', { clientRequestId: 'fallback_99' }), 'ops_12345678');
  assert.equal(extractTarazIdempotencyKey(['arr_key_1234', 'second'], {}), 'arr_key_1234');
  assert.equal(extractTarazIdempotencyKey(undefined, { clientRequestId: 'body_key_1234' }), 'body_key_1234');
  assert.equal(extractTarazIdempotencyKey('short'), '');
  assert.equal(extractTarazIdempotencyKey('bad key!@#$%^&*12345'), 'badkey12345');
  assert.equal(extractTarazIdempotencyKey('a'.repeat(150)).length, 100);

  const headers = buildTarazUpstreamHeaders({
    bearerToken: 'tok_abc',
    method: 'POST',
    idempotencyKey: 'ops_12345678',
  });
  assert.equal(headers.Authorization, 'Bearer tok_abc');
  assert.equal(headers['X-Idempotency-Key'], 'ops_12345678');
  assert.equal(headers['Content-Type'], 'application/json');

  const getHeaders = buildTarazUpstreamHeaders({ bearerToken: 'tok_abc', method: 'GET' });
  assert.equal(getHeaders['X-Idempotency-Key'], undefined);
  assert.equal(getHeaders['Content-Type'], undefined);
});

test('parseTarazUpstreamBody preserves 409 conflict JSON verbatim and handles invalid JSON', () => {
  const conflict = {
    ok: false,
    code: 'version_conflict',
    error: 'تداخل نسخه',
    currentOps: { orderId: 10, version: 4, opStatus: 'preparing' },
  };
  assert.deepEqual(parseTarazUpstreamBody(409, JSON.stringify(conflict)), conflict);

  const invalid = parseTarazUpstreamBody(502, '<html>Bad Gateway</html>');
  assert.equal(invalid.ok, false);
  assert.ok(String(invalid.error).includes('502'));
});

test('Express proxy round-trip blocks 403, forwards X-Idempotency-Key and expectedVersion, and preserves 409/Retry-After', async () => {
  interface RecordedUpstream {
    method: string;
    url: string;
    idempotencyKey: string | undefined;
    body: unknown;
  }
  const recorded: RecordedUpstream[] = [];

  const upstream = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const rawBody = Buffer.concat(chunks).toString('utf8');
      recorded.push({
        method: req.method ?? '',
        url: req.url ?? '',
        idempotencyKey: req.headers['x-idempotency-key'] as string | undefined,
        body: rawBody ? JSON.parse(rawBody) : null,
      });
      if (req.url === '/wp-json/taraz/v1/order-ops/55') {
        res.statusCode = 409;
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Retry-After', '2');
        res.end(
          JSON.stringify({
            ok: false,
            code: 'version_conflict',
            error: 'نسخه سفارش تغییر کرده است.',
            currentOps: { orderId: 55, version: 3, opStatus: 'ready' },
          }),
        );
        return;
      }
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ ok: true, echo: req.url }));
    });
  });

  await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  const upstreamPort = (upstream.address() as { port: number }).port;

  const app = express();
  app.use(express.json());
  app.all(/^\/api\/taraz(\/.*)$/, async (req, res) => {
    const routeMatch = matchTarazProxyRoute(req.method, req.params[0] || '');
    if (!routeMatch.allowed) {
      res.status(403).json({ ok: false, error: 'مسیر یا متد درخواستی مجاز نیست.' });
      return;
    }
    const rawQuery = req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : '';
    const idemKey = extractTarazIdempotencyKey(req.headers['x-idempotency-key'], req.body);
    const headers = buildTarazUpstreamHeaders({
      bearerToken: 'wp_tok_test',
      method: routeMatch.method,
      idempotencyKey: idemKey || undefined,
    });
    const resp = await fetch(
      `http://127.0.0.1:${upstreamPort}/wp-json/taraz/v1${routeMatch.subPath}${rawQuery}`,
      {
        method: routeMatch.method,
        headers,
        body: routeMatch.method === 'POST' ? JSON.stringify(req.body ?? {}) : undefined,
      },
    );
    const retryAfter = resp.headers.get('retry-after');
    if (retryAfter) res.setHeader('Retry-After', retryAfter);
    const text = await resp.text();
    res.status(resp.status).json(parseTarazUpstreamBody(resp.status, text));
  });

  const proxy = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => proxy.once('listening', resolve));
  const proxyPort = (proxy.address() as { port: number }).port;

  try {
    // 1) Unauthorized route -> 403 without calling upstream
    const blocked = await fetch(`http://127.0.0.1:${proxyPort}/api/taraz/orders/55`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ opStatus: 'ready' }),
    });
    assert.equal(blocked.status, 403);
    assert.equal(recorded.length, 0);

    // 2) Allowed POST /order-ops/55 forwards X-Idempotency-Key + expectedVersion and preserves 409 + Retry-After
    const conflictResp = await fetch(`http://127.0.0.1:${proxyPort}/api/taraz/order-ops/55`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Idempotency-Key': 'ops_key_99887766',
      },
      body: JSON.stringify({ expectedVersion: 2, opStatus: 'ready' }),
    });
    assert.equal(conflictResp.status, 409);
    assert.equal(conflictResp.headers.get('retry-after'), '2');
    const conflictBody = (await conflictResp.json()) as Record<string, unknown>;
    assert.equal(conflictBody.code, 'version_conflict');
    assert.deepEqual(conflictBody.currentOps, { orderId: 55, version: 3, opStatus: 'ready' });
    assert.equal(recorded[0].idempotencyKey, 'ops_key_99887766');
    assert.deepEqual(recorded[0].body, { expectedVersion: 2, opStatus: 'ready' });

    // 3) Allowed GET /orders/55?foo=bar
    const getResp = await fetch(`http://127.0.0.1:${proxyPort}/api/taraz/orders/55?foo=bar`);
    assert.equal(getResp.status, 200);
    assert.equal(recorded[1].method, 'GET');
    assert.equal(recorded[1].url, '/wp-json/taraz/v1/orders/55?foo=bar');
  } finally {
    proxy.close();
    upstream.close();
  }
});

test('matchTarazProxyRoute allows exact Stage 3 /finance routes and methods only', () => {
  assert.deepEqual(matchTarazProxyRoute('GET', '/finance/summary'), {
    allowed: true,
    group: 'finance',
    method: 'GET',
    subPath: '/finance/summary',
  });
  assert.equal(matchTarazProxyRoute('POST', '/finance/summary').allowed, false);

  assert.equal(matchTarazProxyRoute('GET', '/finance/expenses').allowed, true);
  assert.equal(matchTarazProxyRoute('POST', '/finance/expenses').allowed, true);
  assert.equal(matchTarazProxyRoute('POST', '/finance/expenses/12').allowed, true);
  assert.equal(matchTarazProxyRoute('POST', '/finance/expenses/12/delete').allowed, true);
  assert.equal(matchTarazProxyRoute('POST', '/finance/expenses/12/restore').allowed, true);
  assert.equal(matchTarazProxyRoute('GET', '/finance/expenses/12/history').allowed, true);
  assert.equal(matchTarazProxyRoute('GET', '/finance/expenses/12').allowed, false);
  assert.equal(matchTarazProxyRoute('DELETE', '/finance/expenses/12').allowed, false);
  assert.equal(matchTarazProxyRoute('GET', '/finance/expenses/12/delete').allowed, false);
  assert.equal(matchTarazProxyRoute('POST', '/finance/expenses/12/history').allowed, false);

  assert.equal(matchTarazProxyRoute('GET', '/finance/misc-income').allowed, true);
  assert.equal(matchTarazProxyRoute('POST', '/finance/misc-income').allowed, true);
  assert.equal(matchTarazProxyRoute('POST', '/finance/misc-income/7').allowed, true);
  assert.equal(matchTarazProxyRoute('POST', '/finance/misc-income/7/delete').allowed, true);
  assert.equal(matchTarazProxyRoute('POST', '/finance/misc-income/7/restore').allowed, true);
  assert.equal(matchTarazProxyRoute('GET', '/finance/misc-income/7/history').allowed, true);
  assert.equal(matchTarazProxyRoute('DELETE', '/finance/misc-income/7').allowed, false);

  assert.equal(matchTarazProxyRoute('GET', '/finance/item-costs').allowed, true);
  assert.equal(matchTarazProxyRoute('POST', '/finance/item-costs').allowed, false);
  assert.equal(matchTarazProxyRoute('GET', '/finance/orders/101/costs').allowed, true);
  assert.equal(matchTarazProxyRoute('POST', '/finance/orders/101/costs').allowed, true);
  assert.equal(matchTarazProxyRoute('POST', '/finance/orders/0/costs').allowed, false);
  assert.equal(matchTarazProxyRoute('GET', '/finance/unknown').allowed, false);
});

test('matchTarazProxyRoute allows exact Stage 4 /procurement routes and methods only', () => {
  assert.deepEqual(matchTarazProxyRoute('GET', '/procurement/suppliers'), {
    allowed: true,
    group: 'procurement',
    method: 'GET',
    subPath: '/procurement/suppliers',
  });
  assert.equal(matchTarazProxyRoute('POST', '/procurement/suppliers').allowed, true);
  assert.equal(matchTarazProxyRoute('POST', '/procurement/suppliers/5').allowed, true);
  assert.equal(matchTarazProxyRoute('GET', '/procurement/suppliers/5').allowed, false);
  assert.equal(matchTarazProxyRoute('GET', '/procurement/suppliers/5/history').allowed, true);
  assert.equal(matchTarazProxyRoute('POST', '/procurement/suppliers/5/history').allowed, false);
  assert.equal(matchTarazProxyRoute('DELETE', '/procurement/suppliers/5').allowed, false);

  assert.equal(matchTarazProxyRoute('GET', '/procurement/purchases').allowed, true);
  assert.equal(matchTarazProxyRoute('POST', '/procurement/purchases').allowed, true);
  assert.equal(matchTarazProxyRoute('GET', '/procurement/purchases/12').allowed, true);
  assert.equal(matchTarazProxyRoute('POST', '/procurement/purchases/12').allowed, true);
  assert.equal(matchTarazProxyRoute('POST', '/procurement/purchases/12/status').allowed, true);
  assert.equal(matchTarazProxyRoute('GET', '/procurement/purchases/12/status').allowed, false);
  assert.equal(matchTarazProxyRoute('GET', '/procurement/purchases/12/history').allowed, true);
  assert.equal(matchTarazProxyRoute('POST', '/procurement/purchases/12/payments').allowed, true);
  assert.equal(matchTarazProxyRoute('GET', '/procurement/purchases/12/payments').allowed, false);
  assert.equal(matchTarazProxyRoute('DELETE', '/procurement/purchases/12').allowed, false);

  assert.equal(matchTarazProxyRoute('GET', '/procurement/payments').allowed, true);
  assert.equal(matchTarazProxyRoute('POST', '/procurement/payments').allowed, false);
  assert.equal(matchTarazProxyRoute('POST', '/procurement/payments/7/delete').allowed, true);
  assert.equal(matchTarazProxyRoute('GET', '/procurement/payments/7/delete').allowed, false);

  assert.equal(matchTarazProxyRoute('GET', '/procurement/product-cost-history').allowed, true);
  assert.equal(matchTarazProxyRoute('POST', '/procurement/product-cost-history').allowed, false);
  assert.equal(matchTarazProxyRoute('POST', '/procurement/apply-costs-to-orders').allowed, true);
  assert.equal(matchTarazProxyRoute('GET', '/procurement/apply-costs-to-orders').allowed, false);

  // Unknown/unsafe paths must be rejected
  assert.equal(matchTarazProxyRoute('GET', '/procurement/unknown').allowed, false);
  assert.equal(matchTarazProxyRoute('GET', '/procurement/purchases/0').allowed, false);
  assert.equal(matchTarazProxyRoute('POST', '/procurement/../okala/report').allowed, false);
});

test('matchTarazProxyRoute allows exact Stage 5 /inventory routes and read-only GET /okala/runs only', () => {
  assert.deepEqual(matchTarazProxyRoute('GET', '/inventory/movements'), {
    allowed: true,
    group: 'inventory',
    method: 'GET',
    subPath: '/inventory/movements',
  });
  assert.equal(matchTarazProxyRoute('POST', '/inventory/movements').allowed, true);
  assert.equal(matchTarazProxyRoute('POST', '/inventory/movements/15/reverse').allowed, true);
  assert.equal(matchTarazProxyRoute('GET', '/inventory/movements/15/reverse').allowed, false);
  assert.equal(matchTarazProxyRoute('GET', '/inventory/movements/15/history').allowed, true);
  assert.equal(matchTarazProxyRoute('DELETE', '/inventory/movements/15').allowed, false);

  assert.equal(matchTarazProxyRoute('POST', '/inventory/purchases/101/receive').allowed, true);
  assert.equal(matchTarazProxyRoute('GET', '/inventory/purchases/101/receive').allowed, false);
  assert.equal(matchTarazProxyRoute('POST', '/inventory/purchases/101/reverse').allowed, true);
  assert.equal(matchTarazProxyRoute('POST', '/inventory/orders/5448/dispatch').allowed, true);
  assert.equal(matchTarazProxyRoute('POST', '/inventory/orders/5448/return').allowed, true);
  assert.equal(matchTarazProxyRoute('GET', '/inventory/orders/5448/dispatch').allowed, false);

  assert.equal(matchTarazProxyRoute('GET', '/inventory/issues').allowed, true);
  assert.equal(matchTarazProxyRoute('POST', '/inventory/issues').allowed, true);
  assert.equal(matchTarazProxyRoute('POST', '/inventory/issues/7').allowed, true);
  assert.equal(matchTarazProxyRoute('GET', '/inventory/issues/7/history').allowed, true);
  assert.equal(matchTarazProxyRoute('POST', '/inventory/issues/upload').allowed, true);
  assert.equal(matchTarazProxyRoute('GET', '/inventory/issues/upload').allowed, false);
  assert.equal(matchTarazProxyRoute('DELETE', '/inventory/issues/7').allowed, false);

  assert.equal(matchTarazProxyRoute('GET', '/inventory/reconciliation').allowed, true);
  assert.equal(matchTarazProxyRoute('POST', '/inventory/reconciliation').allowed, false);

  assert.deepEqual(matchTarazProxyRoute('GET', '/okala/runs'), {
    allowed: true,
    group: 'okala',
    method: 'GET',
    subPath: '/okala/runs',
  });
  // External Okala report webhook must NEVER be exposed through the app proxy
  assert.equal(matchTarazProxyRoute('POST', '/okala/report').allowed, false);
  assert.equal(matchTarazProxyRoute('GET', '/okala/report').allowed, false);
  assert.equal(matchTarazProxyRoute('POST', '/okala/runs').allowed, false);
  assert.equal(matchTarazProxyRoute('GET', '/inventory/unknown').allowed, false);
});

