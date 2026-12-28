import { useState } from 'react';
import { Minus, Plus, Search, Check } from 'lucide-react';
import type { CurrencyUnit, Product } from '../types';
import { formatCurrency, formatNumber } from '../utils/analytics';
import { ProductThumb } from './StatusText';

interface ProductsViewProps {
  products: Product[];
  currency: CurrencyUnit;
  savingId: number | null;
  onUpdateProduct: (productId: number, newStock: number, newPrice: number) => Promise<void>;
}

type StockFilter = 'all' | 'low' | 'out';

export function ProductsView({
  products,
  currency,
  savingId,
  onUpdateProduct,
}: ProductsViewProps) {
  const [filter, setFilter] = useState<StockFilter>('all');
  const [query, setQuery] = useState('');
  const [draftStock, setDraftStock] = useState<Record<number, number>>({});
  const [draftPrice, setDraftPrice] = useState<Record<number, number>>({});

  const lowCount = products.filter(
    (p) => p.stockQuantity > 0 && p.stockQuantity <= p.lowStockThreshold,
  ).length;
  const outCount = products.filter((p) => p.stockQuantity === 0).length;

  const filtered = products.filter((product) => {
    if (filter === 'low' && !(product.stockQuantity > 0 && product.stockQuantity <= product.lowStockThreshold)) {
      return false;
    }
    if (filter === 'out' && product.stockQuantity !== 0) {
      return false;
    }
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (
      product.name.toLowerCase().includes(q) ||
      product.sku.toLowerCase().includes(q) ||
      product.category.toLowerCase().includes(q)
    );
  });

  const getDraftStock = (p: Product) => draftStock[p.id] ?? p.stockQuantity;
  const getDraftPrice = (p: Product) => draftPrice[p.id] ?? p.price;

  const adjustDraft = (p: Product, delta: number) => {
    const next = Math.max(0, getDraftStock(p) + delta);
    setDraftStock((prev) => ({ ...prev, [p.id]: next }));
  };

  const commitProduct = async (p: Product) => {
    const nextStock = getDraftStock(p);
    const nextPrice = getDraftPrice(p);
    await onUpdateProduct(p.id, nextStock, nextPrice);
    setDraftStock((prev) => {
      const next = { ...prev };
      delete next[p.id];
      return next;
    });
    setDraftPrice((prev) => {
      const next = { ...prev };
      delete next[p.id];
      return next;
    });
  };

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-bold text-slate-900 dark:text-slate-100">محصولات و موجودی انبار</h2>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
          {formatNumber(products.length)} محصول فعال · {formatNumber(lowCount)} رو به اتمام · {formatNumber(outCount)} ناموجود
        </p>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center gap-3">
        <div className="relative flex-1 max-w-md">
          <Search
            className="h-4 w-4 text-slate-400 absolute start-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <label htmlFor="products-search" className="sr-only">
            جستجوی محصول
          </label>
          <input
            id="products-search"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="جستجوی نام محصول، کد SKU یا دسته‌بندی..."
            className="w-full min-h-[44px] ps-10 pe-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600/35 focus:border-teal-600"
          />
        </div>

        <div className="inline-flex p-1 rounded-xl bg-slate-200/70 dark:bg-slate-800/80 self-start">
          {[
            { key: 'all' as StockFilter, label: `همه (${formatNumber(products.length)})` },
            { key: 'low' as StockFilter, label: `رو به اتمام (${formatNumber(lowCount)})` },
            { key: 'out' as StockFilter, label: `ناموجود (${formatNumber(outCount)})` },
          ].map((opt) => (
            <button
              key={opt.key}
              type="button"
              onClick={() => setFilter(opt.key)}
              className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                filter === opt.key
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="p-10 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center space-y-2">
          <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            محصولی مطابق با فیلتر شما یافت نشد
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            عبارت جستجو را پاک کنید یا تب «همه» را انتخاب نمایید.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4">
          {filtered.map((product) => {
            const currentStock = getDraftStock(product);
            const currentPrice = getDraftPrice(product);
            const dirty = currentStock !== product.stockQuantity || currentPrice !== product.price;
            const isOut = product.stockQuantity === 0;
            const isLow = !isOut && product.stockQuantity <= product.lowStockThreshold;
            const statusText = isOut ? 'ناموجود' : isLow ? 'رو به اتمام' : 'موجود';
            const statusColor = isOut
              ? 'text-rose-700 dark:text-rose-400'
              : isLow
                ? 'text-amber-700 dark:text-amber-400'
                : 'text-emerald-700 dark:text-emerald-400';

            return (
              <article
                key={product.id}
                className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-4"
              >
                <div className="flex items-start gap-3.5">
                  <ProductThumb src={product.imageUrl} alt={product.name} size="lg" />
                  <div className="min-w-0 flex-1 space-y-1">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 leading-snug">
                      {product.name}
                    </h3>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                      <span>{product.category}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-code text-[11px]">{product.sku}</span>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <span className="text-sm font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                        {formatCurrency(product.price, currency)}
                      </span>
                      <span className={`text-xs font-medium ${statusColor} tabular-nums`}>
                        {statusText} ({formatNumber(product.totalSales)} فروش)
                      </span>
                    </div>
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <label
                      htmlFor={`price-${product.id}`}
                      className="text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap"
                    >
                      قیمت ({currency === 'rial' ? 'ریال' : 'تومان'}):
                    </label>
                    <input
                      id={`price-${product.id}`}
                      type="number"
                      min={0}
                      step={currency === 'rial' ? 10000 : 1000}
                      value={currency === 'rial' ? currentPrice * 10 : currentPrice}
                      onChange={(e) => {
                        const raw = Math.max(0, Math.round(Number(e.target.value) || 0));
                        const storedInToman = currency === 'rial' ? Math.round(raw / 10) : raw;
                        setDraftPrice((prev) => ({ ...prev, [product.id]: storedInToman }));
                      }}
                      className="w-36 min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-left text-sm font-semibold text-slate-900 dark:text-slate-100 tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/35"
                    />
                  </div>

                  <div className="flex items-center justify-between gap-3">
                    <span className="text-xs text-slate-500 dark:text-slate-400">موجودی انبار:</span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => adjustDraft(product, -1)}
                        aria-label={`کاهش موجودی ${product.name}`}
                        className="min-h-[40px] min-w-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
                      >
                        <Minus className="h-4 w-4" aria-hidden="true" />
                      </button>

                      <input
                        type="number"
                        min={0}
                        max={100000}
                        value={currentStock}
                        aria-label={`تعداد موجودی ${product.name}`}
                        onChange={(e) => {
                          const val = Math.max(0, Math.floor(Number(e.target.value) || 0));
                          setDraftStock((prev) => ({ ...prev, [product.id]: val }));
                        }}
                        className="w-16 min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-center text-sm font-bold text-slate-900 dark:text-slate-100 tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/35"
                      />

                      <button
                        type="button"
                        onClick={() => adjustDraft(product, 1)}
                        aria-label={`افزایش موجودی ${product.name}`}
                        className="min-h-[40px] min-w-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
                      >
                        <Plus className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  {dirty && (
                    <button
                      type="button"
                      disabled={savingId === product.id}
                      onClick={() => commitProduct(product)}
                      className="w-full min-h-[42px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-60"
                    >
                      <Check className="h-4 w-4" aria-hidden="true" />
                      <span>{savingId === product.id ? 'در حال ذخیره...' : 'ذخیره تغییرات محصول'}</span>
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
