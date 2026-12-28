import test from 'node:test';
import assert from 'node:assert/strict';
import {
  convertCurrencyAmount,
  currencyCodeToUnit,
  normalizeStoreCurrencyCode,
  toStoreBasePrice,
  isProductLowStock,
  isProductOutOfStock,
  isProductUnmanagedStock,
} from './currency';
import type { Product } from '../types';

test('currency normalization preserves IRR vs IRT without guessing', () => {
  assert.equal(normalizeStoreCurrencyCode('IRR'), 'IRR');
  assert.equal(normalizeStoreCurrencyCode('irr'), 'IRR');
  assert.equal(normalizeStoreCurrencyCode('IRT'), 'IRT');
  assert.equal(currencyCodeToUnit('IRR'), 'rial');
  assert.equal(currencyCodeToUnit('IRT'), 'toman');
});

test('currency conversion avoids 10x pricing errors in both IRT and IRR stores', () => {
  // Store base is IRT (Toman): 199,000 Toman
  assert.equal(convertCurrencyAmount(199_000, 'toman', 'toman'), 199_000);
  assert.equal(convertCurrencyAmount(199_000, 'toman', 'rial'), 1_990_000);
  // Saving back from Rial display into IRT store must divide by 10 -> 199,000
  assert.equal(toStoreBasePrice(1_990_000, 'rial', 'IRT'), 199_000);
  // Saving back from Toman display into IRT store stays 199,000
  assert.equal(toStoreBasePrice(199_000, 'toman', 'IRT'), 199_000);

  // Store base is IRR (Rial): 1,990,000 Rial
  assert.equal(convertCurrencyAmount(1_990_000, 'rial', 'toman'), 199_000);
  assert.equal(convertCurrencyAmount(1_990_000, 'rial', 'rial'), 1_990_000);
  // Saving back from Toman display into IRR store must multiply by 10 -> 1,990,000
  assert.equal(toStoreBasePrice(199_000, 'toman', 'IRR'), 1_990_000);
  // Saving back from Rial display into IRR store stays 1,990,000
  assert.equal(toStoreBasePrice(1_990_000, 'rial', 'IRR'), 1_990_000);
});

test('unmanaged stock products are never flagged as low stock or out of stock', () => {
  const unmanaged: Product = {
    id: 1,
    name: 'دستکش یکبار مصرف',
    sku: 'GLV-1',
    category: 'بهداشتی',
    price: 199_000,
    manageStock: false,
    stockStatus: 'instock',
    stockQuantity: null,
    lowStockThreshold: 5,
    totalSales: 4,
  };
  assert.equal(isProductUnmanagedStock(unmanaged), true);
  assert.equal(isProductLowStock(unmanaged), false);
  assert.equal(isProductOutOfStock(unmanaged), false);

  const outOfStockUnmanaged: Product = {
    ...unmanaged,
    stockStatus: 'outofstock',
    stockQuantity: 0,
  };
  assert.equal(isProductUnmanagedStock(outOfStockUnmanaged), false);
  assert.equal(isProductOutOfStock(outOfStockUnmanaged), true);
  assert.equal(isProductLowStock(outOfStockUnmanaged), false);

  const lowManaged: Product = {
    ...unmanaged,
    manageStock: true,
    stockQuantity: 3,
  };
  assert.equal(isProductUnmanagedStock(lowManaged), false);
  assert.equal(isProductLowStock(lowManaged), true);
  assert.equal(isProductOutOfStock(lowManaged), false);
});
