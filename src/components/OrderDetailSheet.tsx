import { useEffect, useState, type FormEvent } from 'react';
import { X, Phone, MapPin, Mail, MessageSquarePlus, Check, Copy } from 'lucide-react';
import type { CurrencyUnit, Order, OrderStatus, StoreCurrencyCode } from '../types';
import {
  STATUS_LABELS,
  formatCurrency,
  formatJalaliFull,
  formatNumber,
  toPersianDigits,
} from '../utils/analytics';
import { StatusText } from './StatusText';

interface OrderDetailSheetProps {
  order: Order | null;
  currency: CurrencyUnit;
  baseCurrency?: StoreCurrencyCode;
  loadingNotes?: boolean;
  saving: boolean;
  onClose: () => void;
  onUpdateStatus: (orderId: number, status: OrderStatus) => Promise<void>;
  onAddNote: (orderId: number, note: string, customerNote: boolean) => Promise<void>;
  onNotify: (message: string, tone?: 'success' | 'error') => void;
}

const ACTIONABLE_STATUSES: OrderStatus[] = [
  'pending',
  'on-hold',
  'processing',
  'completed',
  'cancelled',
  'refunded',
];

export function OrderDetailSheet({
  order,
  currency,
  baseCurrency = 'IRT',
  loadingNotes = false,
  saving,
  onClose,
  onUpdateStatus,
  onAddNote,
  onNotify,
}: OrderDetailSheetProps) {
  const [noteText, setNoteText] = useState('');
  const [customerNote, setCustomerNote] = useState(false);
  const [noteError, setNoteError] = useState('');

  useEffect(() => {
    setNoteText('');
    setCustomerNote(false);
    setNoteError('');
  }, [order?.id]);

  useEffect(() => {
    if (!order) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [order, onClose]);

  if (!order) return null;

  const subtotal = order.items.reduce((sum, item) => sum + item.total, 0);

  const handleCopyAddress = async () => {
    const text = [
      `گیرنده: ${order.customerName}`,
      order.customerPhone ? `تلفن: ${order.customerPhone}` : '',
      `شهر: ${order.city}`,
      order.address ? `آدرس: ${order.address}` : '',
      `سفارش: #${order.number}`,
    ]
      .filter(Boolean)
      .join('\n');
    try {
      await navigator.clipboard.writeText(text);
      onNotify('مشخصات گیرنده و آدرس کپی شد.', 'success');
    } catch {
      onNotify('امکان کپی خودکار در این مرورگر وجود ندارد.', 'error');
    }
  };

  const handleSubmitNote = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = noteText.trim();
    if (!trimmed) {
      setNoteError('لطفاً متن یادداشت یا کد رهگیری را وارد کنید.');
      return;
    }
    setNoteError('');
    await onAddNote(order.id, trimmed, customerNote);
    setNoteText('');
    setCustomerNote(false);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:justify-start bg-slate-950/50 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="order-sheet-title"
      onClick={onClose}
    >
      <div
        className="w-full max-h-[90dvh] sm:h-full sm:max-h-full sm:max-w-lg flex flex-col bg-white dark:bg-slate-900 rounded-t-3xl sm:rounded-none sm:border-e border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Mobile grab handle */}
        <div className="flex justify-center pt-2.5 pb-1 sm:hidden">
          <div className="h-1 w-10 rounded-full bg-slate-300 dark:bg-slate-700" aria-hidden="true" />
        </div>

        {/* Header */}
        <div className="flex items-start justify-between gap-4 px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <div className="min-w-0">
            <h2
              id="order-sheet-title"
              className="text-lg font-bold text-slate-900 dark:text-slate-100 tabular-nums"
            >
              سفارش #{toPersianDigits(order.number)}
            </h2>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span>{formatJalaliFull(order.dateCreated)}</span>
              <span aria-hidden="true">·</span>
              <StatusText status={order.status} />
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="بستن جزئیات سفارش"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-5 py-5 space-y-6">
          {/* Status change controls */}
          <section aria-labelledby="order-status-heading">
            <h3
              id="order-status-heading"
              className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-2.5"
            >
              تغییر وضعیت سفارش
            </h3>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {ACTIONABLE_STATUSES.map((status) => {
                const active = order.status === status;
                return (
                  <button
                    key={status}
                    type="button"
                    disabled={saving || active}
                    onClick={() => onUpdateStatus(order.id, status)}
                    className={`min-h-[44px] px-3 py-2 rounded-xl text-xs font-medium border flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:cursor-default ${
                      active
                        ? 'bg-teal-700 text-white border-teal-700 dark:bg-teal-600 dark:border-teal-600'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100 dark:bg-slate-800/70 dark:text-slate-200 dark:border-slate-700 dark:hover:bg-slate-800'
                    }`}
                  >
                    {active && <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
                    <span className="whitespace-nowrap">{STATUS_LABELS[status]}</span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Customer details */}
          <section className="pt-5 border-t border-slate-200 dark:border-slate-800 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                اطلاعات مشتری و ارسال
              </h3>
              <button
                type="button"
                onClick={handleCopyAddress}
                className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Copy className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>کپی آدرس پستی</span>
              </button>
            </div>
            <div className="space-y-2.5 text-sm">
              <div className="flex items-center justify-between gap-3">
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  {order.customerName}
                </span>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  {order.paymentMethodTitle}
                </span>
              </div>

              {order.customerPhone && (
                <a
                  href={`tel:${order.customerPhone.replace(/[^\d+]/g, '')}`}
                  className="min-h-[44px] flex items-center gap-2.5 text-teal-700 dark:text-teal-400 hover:underline"
                >
                  <Phone className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="font-mono-code text-sm" dir="ltr">
                    {order.customerPhone}
                  </span>
                </a>
              )}

              {order.customerEmail && (
                <div className="flex items-center gap-2.5 text-slate-600 dark:text-slate-300 text-xs">
                  <Mail className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
                  <span className="font-mono-code truncate" dir="ltr">
                    {order.customerEmail}
                  </span>
                </div>
              )}

              <div className="flex items-start gap-2.5 text-slate-600 dark:text-slate-300 text-xs leading-6">
                <MapPin className="h-4 w-4 shrink-0 text-slate-400 mt-1" aria-hidden="true" />
                <span>
                  {order.city}
                  {order.address ? `، ${order.address}` : ''}
                </span>
              </div>
            </div>
          </section>

          {/* Order items */}
          <section className="pt-5 border-t border-slate-200 dark:border-slate-800 space-y-3">
            <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              اقلام سفارش ({formatNumber(order.items.reduce((s, i) => s + i.quantity, 0))} عدد)
            </h3>
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {order.items.map((item, idx) => (
                <li key={`${item.productId}-${idx}`} className="py-3 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                      {item.name}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {formatNumber(item.quantity)} × {formatCurrency(item.price, currency, baseCurrency)}
                    </p>
                  </div>
                  <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 tabular-nums whitespace-nowrap shrink-0">
                    {formatCurrency(item.total, currency, baseCurrency)}
                  </span>
                </li>
              ))}
            </ul>

            <dl className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2 text-xs">
              <div className="flex justify-between text-slate-600 dark:text-slate-400">
                <dt>جمع اقلام</dt>
                <dd className="tabular-nums">{formatCurrency(subtotal, currency, baseCurrency)}</dd>
              </div>
              {order.discountTotal > 0 && (
                <div className="flex justify-between text-emerald-700 dark:text-emerald-400">
                  <dt>تخفیف</dt>
                  <dd className="tabular-nums">-{formatCurrency(order.discountTotal, currency, baseCurrency)}</dd>
                </div>
              )}
              <div className="flex justify-between text-slate-600 dark:text-slate-400">
                <dt>هزینه ارسال</dt>
                <dd className="tabular-nums">
                  {order.shippingTotal === 0 ? 'رایگان' : formatCurrency(order.shippingTotal, currency, baseCurrency)}
                </dd>
              </div>
              {order.refundedTotal > 0 && (
                <div className="flex justify-between text-rose-700 dark:text-rose-400">
                  <dt>مبلغ مسترد شده</dt>
                  <dd className="tabular-nums">-{formatCurrency(order.refundedTotal, currency, baseCurrency)}</dd>
                </div>
              )}
              <div className="flex justify-between pt-2 border-t border-slate-200 dark:border-slate-700 text-sm font-bold text-slate-900 dark:text-slate-100">
                <dt>مبلغ نهایی سفارش</dt>
                <dd className="tabular-nums">{formatCurrency(order.total, currency, baseCurrency)}</dd>
              </div>
            </dl>
          </section>

          {/* Notes */}
          <section className="pt-5 border-t border-slate-200 dark:border-slate-800 space-y-3">
            <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              یادداشت‌های سفارش و کد رهگیری
            </h3>
            {loadingNotes && (
              <p className="text-xs text-slate-400 dark:text-slate-500">در حال دریافت یادداشت‌ها از ووکامرس...</p>
            )}
            {order.notes.length > 0 && (
              <ul className="space-y-2">
                {order.notes.map((note) => (
                  <li
                    key={note.id}
                    className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 text-xs text-slate-700 dark:text-slate-200 space-y-1"
                  >
                    <p className="leading-5">{note.text}</p>
                    <p className="text-[11px] text-slate-400 dark:text-slate-500">
                      {formatJalaliFull(note.createdAt)} · {note.customerNote ? 'ارسال‌شده برای مشتری' : 'یادداشت داخلی'}
                    </p>
                  </li>
                ))}
              </ul>
            )}

            <form onSubmit={handleSubmitNote} className="space-y-2.5">
              <label htmlFor="order-note-input" className="sr-only">
                افزودن یادداشت سفارش
              </label>
              <textarea
                id="order-note-input"
                rows={2}
                value={noteText}
                onChange={(e) => setNoteText(e.target.value)}
                placeholder="مثال: کد رهگیری تیپاکس یا توضیح ارسال..."
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600/40 focus:border-teal-600"
              />
              <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 cursor-pointer">
                <input
                  type="checkbox"
                  checked={customerNote}
                  onChange={(e) => setCustomerNote(e.target.checked)}
                  className="h-4 w-4 rounded accent-teal-700"
                />
                <span>نمایش این یادداشت برای مشتری در ووکامرس</span>
              </label>
              {noteError && (
                <p className="text-xs text-rose-600 dark:text-rose-400">{noteError}</p>
              )}
              <button
                type="submit"
                disabled={saving}
                className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white text-sm font-medium flex items-center justify-center gap-2 transition-colors disabled:opacity-60 cursor-pointer"
              >
                <MessageSquarePlus className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{customerNote ? 'ثبت و ارسال به مشتری' : 'ثبت یادداشت داخلی'}</span>
              </button>
            </form>
          </section>
        </div>
      </div>
    </div>
  );
}
