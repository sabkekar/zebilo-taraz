import type { CurrencyUnit, Product, StoreCurrencyCode } from '../types';

/**
 * Normalize a raw WooCommerce currency code into our canonical unit enum.
 * Never assumes Toman vs Rial when IRR is explicitly provided.
 */
export function normalizeStoreCurrencyCode(raw?: string | null): StoreCurrencyCode {
  const upper = (raw ?? '').trim().toUpperCase();
  if (upper === 'IRR') return 'IRR';
  return 'IRT';
}

export function currencyCodeToUnit(code?: StoreCurrencyCode | string | null): CurrencyUnit {
  return normalizeStoreCurrencyCode(code) === 'IRR' ? 'rial' : 'toman';
}

export function unitToCurrencyCode(unit: CurrencyUnit): StoreCurrencyCode {
  return unit === 'rial' ? 'IRR' : 'IRT';
}

/**
 * Convert an amount from the WooCommerce store's actual base currency
 * (IRT or IRR) into the user's selected display unit (toman or rial).
 */
export function convertCurrencyAmount(
  amount: number,
  fromUnit: CurrencyUnit,
  toUnit: CurrencyUnit,
): number {
  const safe = Number.isFinite(amount) ? amount : 0;
  if (fromUnit === toUnit) return safe;
  if (fromUnit === 'toman' && toUnit === 'rial') return safe * 10;
  return safe / 10;
}

/**
 * Convert a price edited in the UI display unit back into the WooCommerce
 * store's real base currency before saving via REST API or WP plugin.
 */
export function toStoreBasePrice(
  uiAmount: number,
  displayUnit: CurrencyUnit,
  storeBaseCode: StoreCurrencyCode,
): number {
  const baseUnit = currencyCodeToUnit(storeBaseCode);
  return Math.round(convertCurrencyAmount(uiAmount, displayUnit, baseUnit));
}

/**
 * Stock classification helpers that never treat unmanaged stock as fake "25" or low-stock.
 */
export function isProductOutOfStock(product: Product): boolean {
  if (product.stockStatus === 'outofstock') return true;
  if (product.manageStock === false && product.stockQuantity === null) return false;
  return product.stockQuantity === 0;
}

export function isProductUnmanagedStock(product: Product): boolean {
  return (
    product.stockStatus !== 'outofstock' &&
    product.manageStock === false &&
    product.stockQuantity === null
  );
}

export function isProductLowStock(product: Product): boolean {
  if (isProductOutOfStock(product) || isProductUnmanagedStock(product)) return false;
  if (product.stockQuantity === null) return false;
  return product.stockQuantity > 0 && product.stockQuantity <= product.lowStockThreshold;
}
