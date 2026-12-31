import test from 'node:test';
import assert from 'node:assert/strict';
import { extractOrderIdFromPushData } from './pushNotifications.js';

test('extractOrderIdFromPushData handles zebilo-push target_id for new_order', () => {
  assert.equal(
    extractOrderIdFromPushData({ type: 'new_order', target_id: '1042', url: '/?order=1042' }),
    1042,
  );
});

test('extractOrderIdFromPushData ignores non-order target_id when no order_id or url match exists', () => {
  assert.equal(extractOrderIdFromPushData({ type: 'offer', target_id: '55' }), null);
  assert.equal(extractOrderIdFromPushData({ type: 'product', target_id: '123', url: '/product/123' }), null);
});

test('extractOrderIdFromPushData prefers direct order_id and supports url fallback', () => {
  assert.equal(extractOrderIdFromPushData({ order_id: '99', type: 'offer', target_id: '12' }), 99);
  assert.equal(extractOrderIdFromPushData({ type: 'general', url: 'https://zebilo.ir/?order=778&foo=1' }), 778);
});

test('extractOrderIdFromPushData rejects invalid or non-positive values', () => {
  assert.equal(extractOrderIdFromPushData({ target_id: '0', type: 'new_order' }), null);
  assert.equal(extractOrderIdFromPushData({ target_id: '-5', type: 'new_order' }), null);
  assert.equal(extractOrderIdFromPushData({ target_id: 'abc', type: 'new_order' }), null);
  assert.equal(extractOrderIdFromPushData(null), null);
});
