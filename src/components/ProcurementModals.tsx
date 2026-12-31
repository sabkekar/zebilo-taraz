import { useEffect, useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  CreditCard,
  Edit3,
  History,
  Info,
  PackageCheck,
  Save,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import type {
  CurrencyUnit,
  FinanceHistoryEntry,
  PurchaseInvoice,
  PurchaseStatus,
  StoreCurrencyCode,
  Supplier,
  SupplierPayment,
  SupplierPaymentMethod,
} from '../types';
import {
  PURCHASE_STATUS_LABELS,
  PURCHASE_STATUS_STYLES,
  SUPPLIER_PAYMENT_METHODS,
  SUPPLIER_PAYMENT_METHOD_LABELS,
} from '../utils/procurement';
import { convertCurrencyAmount, currencyCodeToUnit } from '../utils/currency';
import { formatCurrency, formatJalaliFull, formatJalaliShort, formatNumber } from '../utils/analytics';

function displayToBaseAmount(
  val: number,
  displayUnit: CurrencyUnit,
  baseCurrency: StoreCurrencyCode,
): number {
  return Math.round(convertCurrencyAmount(val, displayUnit, currencyCodeToUnit(baseCurrency)));
}

function baseToDisplayAmount(
  val: number | null | undefined,
  displayUnit: CurrencyUnit,
  baseCurrency: StoreCurrencyCode,
): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '';
  return String(Math.round(convertCurrencyAmount(val, currencyCodeToUnit(baseCurrency), displayUnit)));
}

// --- Supplier Create/Edit Modal ---

interface SupplierModalProps {
  open: boolean;
  editing: Supplier | null;
  saving: boolean;
  onClose: () => void;
  onSubmit: (payload: {
    id?: number;
    expectedVersion?: number;
    name: string;
    contactName: string;
    phone: string;
    address: string;
    notes: string;
    isActive: boolean;
  }) => Promise<boolean>;
}

export function SupplierModal({ open, editing, saving, onClose, onSubmit }: SupplierModalProps) {
  const [name, setName] = useState('');
  const [contactName, setContactName] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [notes, setNotes] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (editing) {
      setName(editing.name);
      setContactName(editing.contactName);
      setPhone(editing.phone);
      setAddress(editing.address);
      setNotes(editing.notes);
      setIsActive(editing.isActive);
    } else {
      setName('');
      setContactName('');
      setPhone('');
      setAddress('');
      setNotes('');
      setIsActive(true);
    }
  }, [open, editing]);

  if (!open) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('نام شرکت یا فروشگاه تأمین‌کننده الزامی است.');
      return;
    }
    setError(null);
    const ok = await onSubmit({
      id: editing?.id,
      expectedVersion: editing?.version,
      name: name.trim(),
      contactName: contactName.trim(),
      phone: phone.trim(),
      address: address.trim(),
      notes: notes.trim(),
      isActive,
    });
    if (ok) onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-[2px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="supplier-modal-title"
    >
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-lg shadow-xl overflow-hidden max-h-[90vh] flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h3 id="supplier-modal-title" className="text-base font-bold text-slate-900 dark:text-slate-100">
            {editing ? 'ویرایش تأمین‌کننده' : 'افزودن تأمین‌کننده جدید'}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="بستن"
            className="h-9 w-9 rounded-xl flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 overflow-y-auto">
          {error && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}

          <div>
            <label htmlFor="sup-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              نام شرکت یا فروشگاه *
            </label>
            <input
              id="sup-name"
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="مثال: پخش قهوه و تجهیزات سپهر"
              className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-500"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label htmlFor="sup-contact" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                نام رابط (اختیاری)
              </label>
              <input
                id="sup-contact"
                type="text"
                value={contactName}
                onChange={(e) => setContactName(e.target.value)}
                placeholder="نام مسئول فروش"
                className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-500"
              />
            </div>
            <div>
              <label htmlFor="sup-phone" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                شماره تماس
              </label>
              <input
                id="sup-phone"
                type="tel"
                dir="ltr"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="02188441230"
                className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-slate-100 text-start focus:outline-none focus:ring-2 focus:ring-teal-500"
              />
            </div>
          </div>

          <div>
            <label htmlFor="sup-address" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              آدرس
            </label>
            <textarea
              id="sup-address"
              rows={2}
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="شهر، خیابان، پلاک یا واحد"
              className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-500"
            />
          </div>

          <div>
            <label htmlFor="sup-notes" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              توضیحات و شرایط تسویه
            </label>
            <textarea
              id="sup-notes"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="شرایط پرداخت، زمان تحویل، شماره شبا..."
              className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-500"
            />
          </div>

          <label className="flex items-center gap-2.5 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-500"
            />
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
              تأمین‌کننده فعال است (در لیست ثبت فاکتور جدید نمایش داده شود)
            </span>
          </label>

          <div className="pt-2 flex items-center justify-end gap-2 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="h-10 px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              انصراف
            </button>
            <button
              type="submit"
              disabled={saving}
              className="h-10 px-5 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
            >
              <Save className="h-4 w-4" />
              {saving ? 'در حال ذخیره...' : editing ? 'ذخیره تغییرات' : 'ثبت تأمین‌کننده'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// --- Supplier Payment Modal ---

interface SupplierPaymentModalProps {
  open: boolean;
  purchase: PurchaseInvoice | null;
  defaultDate: string;
  currency: CurrencyUnit;
  baseCurrency: StoreCurrencyCode;
  saving: boolean;
  onClose: () => void;
  onSubmit: (
    purchaseId: number,
    payload: {
      amount: number;
      paymentDate: string;
      paymentMethod: SupplierPaymentMethod;
      referenceCode: string;
      notes: string;
    },
  ) => Promise<boolean>;
}

export function SupplierPaymentModal({
  open,
  purchase,
  defaultDate,
  currency,
  baseCurrency,
  saving,
  onClose,
  onSubmit,
}: SupplierPaymentModalProps) {
  const [amountDisplay, setAmountDisplay] = useState('');
  const [paymentDate, setPaymentDate] = useState(defaultDate);
  const [paymentMethod, setPaymentMethod] = useState<SupplierPaymentMethod>('bank_transfer');
  const [referenceCode, setReferenceCode] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !purchase) return;
    setError(null);
    setAmountDisplay(baseToDisplayAmount(purchase.balanceDue, currency, baseCurrency));
    setPaymentDate(defaultDate);
    setPaymentMethod('bank_transfer');
    setReferenceCode('');
    setNotes('');
  }, [open, purchase, defaultDate, currency, baseCurrency]);

  if (!open || !purchase) return null;

  const unitLabel = currency === 'rial' ? 'ریال' : 'تومان';

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const numeric = Number(amountDisplay.replace(/[,،\s]/g, ''));
    if (!Number.isFinite(numeric) || numeric <= 0) {
      setError('مبلغ پرداخت باید عددی مثبت باشد.');
      return;
    }
    const baseAmount = displayToBaseAmount(numeric, currency, baseCurrency);
    setError(null);
    const ok = await onSubmit(purchase.id, {
      amount: baseAmount,
      paymentDate: paymentDate || defaultDate,
      paymentMethod,
      referenceCode: referenceCode.trim(),
      notes: notes.trim(),
    });
    if (ok) onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-[2px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="payment-modal-title"
    >
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-md shadow-xl overflow-hidden max-h-[90vh] flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div>
            <h3 id="payment-modal-title" className="text-base font-bold text-slate-900 dark:text-slate-100">
              ثبت پرداخت به تأمین‌کننده
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              فاکتور {purchase.invoiceNumber || `#${purchase.id}`} · {purchase.supplierName}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="بستن"
            className="h-9 w-9 rounded-xl flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 overflow-y-auto">
          <div className="p-3 rounded-xl bg-teal-50 dark:bg-teal-950/35 border border-teal-200 dark:border-teal-800 flex items-start gap-2 text-xs text-teal-900 dark:text-teal-200">
            <Info className="h-4 w-4 shrink-0 mt-0.5 text-teal-700 dark:text-teal-400" />
            <span>
              این پرداخت فقط مانده بدهی فاکتور و تأمین‌کننده را کاهش می‌دهد و به هیچ عنوان به‌عنوان هزینه عملیاتی یا کاهش مضاعف سود ثبت نمی‌شود.
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2.5 text-xs bg-slate-50 dark:bg-slate-800/60 p-3 rounded-xl tabular-nums">
            <div>
              <span className="text-slate-500 dark:text-slate-400 block">مبلغ کل فاکتور</span>
              <span className="font-bold text-slate-900 dark:text-slate-100">
                {formatCurrency(purchase.grandTotal, currency, baseCurrency)}
              </span>
            </div>
            <div>
              <span className="text-slate-500 dark:text-slate-400 block">مانده قابل پرداخت</span>
              <span className="font-bold text-amber-700 dark:text-amber-400">
                {formatCurrency(purchase.balanceDue, currency, baseCurrency)}
              </span>
            </div>
          </div>

          {error && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label htmlFor="pay-amount" className="text-xs font-medium text-slate-700 dark:text-slate-300">
                مبلغ پرداخت ({unitLabel}) *
              </label>
              <button
                type="button"
                onClick={() => setAmountDisplay(baseToDisplayAmount(purchase.balanceDue, currency, baseCurrency))}
                className="text-[11px] font-medium text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
              >
                تسویه کامل
              </button>
            </div>
            <input
              id="pay-amount"
              type="number"
              min="1"
              step="1"
              required
              dir="ltr"
              value={amountDisplay}
              onChange={(e) => setAmountDisplay(e.target.value)}
              className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-slate-100 text-start tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-500"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="pay-date" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                تاریخ پرداخت
              </label>
              <input
                id="pay-date"
                type="date"
                dir="ltr"
                value={paymentDate}
                onChange={(e) => setPaymentDate(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-500"
              />
            </div>
            <div>
              <label htmlFor="pay-method" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                روش پرداخت
              </label>
              <select
                id="pay-method"
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value as SupplierPaymentMethod)}
                className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-500"
              >
                {SUPPLIER_PAYMENT_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {SUPPLIER_PAYMENT_METHOD_LABELS[m]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="pay-ref" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              شماره پیگیری / ارجاع (اختیاری)
            </label>
            <input
              id="pay-ref"
              type="text"
              dir="ltr"
              value={referenceCode}
              onChange={(e) => setReferenceCode(e.target.value)}
              placeholder="PAYA-123456"
              className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-slate-100 text-start focus:outline-none focus:ring-2 focus:ring-teal-500"
            />
          </div>

          <div>
            <label htmlFor="pay-notes" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              توضیحات
            </label>
            <input
              id="pay-notes"
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="مثلاً قسط دوم یا تسویه نهایی"
              className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-500"
            />
          </div>

          <div className="pt-2 flex items-center justify-end gap-2 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="h-10 px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              انصراف
            </button>
            <button
              type="submit"
              disabled={saving}
              className="h-10 px-5 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
            >
              <CreditCard className="h-4 w-4" />
              {saving ? 'در حال ثبت...' : 'ثبت پرداخت'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// --- Purchase Invoice Detail Modal ---

interface PurchaseDetailModalProps {
  open: boolean;
  purchase: PurchaseInvoice | null;
  payments: SupplierPayment[];
  currency: CurrencyUnit;
  baseCurrency: StoreCurrencyCode;
  isOwner: boolean;
  onClose: () => void;
  onEdit: (purchase: PurchaseInvoice) => void;
  onAddPayment: (purchase: PurchaseInvoice) => void;
  onDeletePayment: (payment: SupplierPayment) => Promise<void>;
  onChangeStatus: (purchase: PurchaseInvoice, nextStatus: PurchaseStatus) => Promise<void>;
  onViewHistory: (purchase: PurchaseInvoice) => void;
  isReceived?: boolean;
  onReceiveToWarehouse?: (purchase: PurchaseInvoice) => Promise<void>;
}

export function PurchaseDetailModal({
  open,
  purchase,
  payments,
  currency,
  baseCurrency,
  isOwner,
  onClose,
  onEdit,
  onAddPayment,
  onDeletePayment,
  onChangeStatus,
  onViewHistory,
  isReceived = false,
  onReceiveToWarehouse,
}: PurchaseDetailModalProps) {
  if (!open || !purchase) return null;

  const invPayments = payments.filter((p) => !p.deletedAt && p.purchaseId === purchase.id);

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-[2px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="purchase-detail-title"
    >
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-3xl shadow-xl overflow-hidden max-h-[90vh] flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 id="purchase-detail-title" className="text-base font-bold text-slate-900 dark:text-slate-100">
                فاکتور خرید {purchase.invoiceNumber || `#${purchase.id}`}
              </h3>
              <span
                className={`px-2 py-0.5 rounded-lg border text-[11px] font-medium ${PURCHASE_STATUS_STYLES[purchase.status]}`}
              >
                {PURCHASE_STATUS_LABELS[purchase.status]}
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              تأمین‌کننده: <strong className="text-slate-700 dark:text-slate-200">{purchase.supplierName}</strong>
              {' · '}تاریخ خرید: {formatJalaliShort(purchase.purchaseDate)}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="بستن"
            className="h-9 w-9 rounded-xl flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-5">
          {/* Summary Metrics */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs tabular-nums">
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60">
              <span className="text-slate-500 dark:text-slate-400 block mb-0.5">جمع نهایی فاکتور</span>
              <span className="text-sm font-bold text-slate-900 dark:text-slate-100">
                {formatCurrency(purchase.grandTotal, currency, baseCurrency)}
              </span>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60">
              <span className="text-slate-500 dark:text-slate-400 block mb-0.5">حمل و سایر هزینه‌ها</span>
              <span className="text-sm font-bold text-slate-900 dark:text-slate-100">
                {formatCurrency(purchase.shippingCost + purchase.otherCosts, currency, baseCurrency)}
              </span>
            </div>
            <div className="p-3 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30">
              <span className="text-emerald-700 dark:text-emerald-400 block mb-0.5">پرداخت‌شده</span>
              <span className="text-sm font-bold text-emerald-800 dark:text-emerald-300">
                {formatCurrency(purchase.paidAmount, currency, baseCurrency)}
              </span>
            </div>
            <div className="p-3 rounded-xl bg-amber-50/70 dark:bg-amber-950/30">
              <span className="text-amber-700 dark:text-amber-400 block mb-0.5">مانده بدهی</span>
              <span className="text-sm font-bold text-amber-800 dark:text-amber-300">
                {formatCurrency(purchase.balanceDue, currency, baseCurrency)}
              </span>
            </div>
          </div>

          {/* Items table */}
          <div>
            <h4 className="text-xs font-bold text-slate-700 dark:text-slate-300 mb-2">
              اقلام فاکتور و تسهیم بهای تمام‌شده ({formatNumber(purchase.items.length)} ردیف)
            </h4>
            <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300">
                  <tr>
                    <th className="py-2.5 px-3 text-start font-semibold">کالا</th>
                    <th className="py-2.5 px-2 text-center font-semibold">تعداد</th>
                    <th className="py-2.5 px-2 text-end font-semibold">قیمت واحد</th>
                    <th className="py-2.5 px-2 text-end font-semibold">سهم حمل/جانبی</th>
                    <th className="py-2.5 px-3 text-end font-semibold">بهای تمام‌شده واحد</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 tabular-nums">
                  {purchase.items.map((it) => (
                    <tr key={it.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40">
                      <td className="py-2.5 px-3">
                        <div className="font-medium text-slate-900 dark:text-slate-100">{it.productName}</div>
                        <div className="text-[11px] text-slate-400">
                          {it.wcProductId ? `متصل به محصول #${formatNumber(it.wcProductId)}` : 'کالای جدید (غیرمتصل)'}
                          {it.sku ? ` · ${it.sku}` : ''}
                        </div>
                      </td>
                      <td className="py-2.5 px-2 text-center text-slate-700 dark:text-slate-300">
                        {formatNumber(it.quantity)}
                      </td>
                      <td className="py-2.5 px-2 text-end text-slate-700 dark:text-slate-300">
                        {formatCurrency(it.unitPrice, currency, baseCurrency)}
                      </td>
                      <td className="py-2.5 px-2 text-end text-slate-600 dark:text-slate-400">
                        {formatCurrency(it.allocatedShipping + it.allocatedOtherCosts, currency, baseCurrency)}
                      </td>
                      <td className="py-2.5 px-3 text-end font-bold text-teal-800 dark:text-teal-300">
                        {formatCurrency(it.landedUnitCost, currency, baseCurrency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Notes */}
          {purchase.notes && (
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 text-xs text-slate-700 dark:text-slate-300">
              <strong className="block mb-1 text-slate-500 dark:text-slate-400">توضیحات فاکتور:</strong>
              {purchase.notes}
            </div>
          )}

          {/* Payments */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <h4 className="text-xs font-bold text-slate-700 dark:text-slate-300">
                پرداخت‌های ثبت‌شده ({formatNumber(invPayments.length)})
              </h4>
              {purchase.status === 'confirmed' && purchase.balanceDue > 0 && (
                <button
                  type="button"
                  onClick={() => onAddPayment(purchase)}
                  className="text-xs font-semibold text-teal-700 dark:text-teal-400 hover:underline flex items-center gap-1 cursor-pointer"
                >
                  <CreditCard className="h-3.5 w-3.5" />
                  ثبت پرداخت جدید
                </button>
              )}
            </div>
            {invPayments.length === 0 ? (
              <p className="text-xs text-slate-400 p-3 rounded-xl border border-dashed border-slate-200 dark:border-slate-700 text-center">
                هنوز پرداختی برای این فاکتور ثبت نشده است.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
                {invPayments.map((pm) => (
                  <div key={pm.id} className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs tabular-nums">
                    <div>
                      <div className="font-semibold text-slate-900 dark:text-slate-100">
                        {formatCurrency(pm.amount, currency, baseCurrency)}
                        <span className="text-slate-400 font-normal ms-2">
                          {SUPPLIER_PAYMENT_METHOD_LABELS[pm.paymentMethod]}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {formatJalaliShort(pm.paymentDate)}
                        {pm.referenceCode ? ` · کد پیگیری: ${pm.referenceCode}` : ''}
                        {pm.notes ? ` · ${pm.notes}` : ''}
                      </div>
                    </div>
                    {isOwner && (
                      <button
                        type="button"
                        onClick={() => void onDeletePayment(pm)}
                        aria-label="حذف پرداخت"
                        className="h-8 w-8 rounded-lg flex items-center justify-center text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Footer actions */}
        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onViewHistory(purchase)}
              className="h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-800 flex items-center gap-1.5 cursor-pointer"
            >
              <History className="h-3.5 w-3.5" />
              تاریخچه
            </button>
            {purchase.status !== 'cancelled' && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onEdit(purchase);
                }}
                className="h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-800 flex items-center gap-1.5 cursor-pointer"
              >
                <Edit3 className="h-3.5 w-3.5" />
                ویرایش فاکتور
              </button>
            )}
            {purchase.status === 'draft' && (
              <button
                type="button"
                onClick={() => void onChangeStatus(purchase, 'confirmed')}
                className="h-9 px-3 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                تأیید و نهایی‌سازی
              </button>
            )}
            {(purchase.status === 'confirmed' || purchase.status === 'paid') && onReceiveToWarehouse && (
              <button
                type="button"
                disabled={isReceived}
                onClick={() => void onReceiveToWarehouse(purchase)}
                className="h-9 px-3 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              >
                <PackageCheck className="h-3.5 w-3.5" />
                {isReceived ? 'رسید انبار ثبت شده' : 'ایجاد رسید ورود انبار'}
              </button>
            )}
            {isOwner && purchase.status !== 'cancelled' && (
              <button
                type="button"
                onClick={() => void onChangeStatus(purchase, 'cancelled')}
                className="h-9 px-3 rounded-xl border border-rose-200 dark:border-rose-800 text-xs font-medium text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 flex items-center gap-1.5 cursor-pointer"
              >
                <XCircle className="h-3.5 w-3.5" />
                لغو فاکتور
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="h-9 px-4 rounded-xl bg-slate-200 dark:bg-slate-700 text-xs font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-300 dark:hover:bg-slate-600 cursor-pointer"
          >
            بستن
          </button>
        </div>
      </div>
    </div>
  );
}

// --- Audit History Modal ---

interface ProcurementHistoryModalProps {
  open: boolean;
  title: string;
  loading: boolean;
  entries: FinanceHistoryEntry[];
  onClose: () => void;
}

export function ProcurementHistoryModal({
  open,
  title,
  loading,
  entries,
  onClose,
}: ProcurementHistoryModalProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-[2px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="proc-history-title"
    >
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-lg shadow-xl overflow-hidden max-h-[85vh] flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h3 id="proc-history-title" className="text-base font-bold text-slate-900 dark:text-slate-100 truncate">
            {title}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="بستن"
            className="h-9 w-9 rounded-xl flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>
        <div className="p-5 overflow-y-auto space-y-2.5">
          {loading ? (
            <p className="text-xs text-slate-500 text-center py-8">در حال دریافت تاریخچه...</p>
          ) : entries.length === 0 ? (
            <p className="text-xs text-slate-400 text-center py-8">هنوز رویدادی ثبت نشده است.</p>
          ) : (
            entries.map((entry) => (
              <div
                key={entry.id}
                className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800 text-xs"
              >
                <p className="text-slate-900 dark:text-slate-100 font-medium leading-relaxed">{entry.message}</p>
                <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                  <span>{entry.actorName}</span>
                  <span>{formatJalaliFull(entry.createdAt)}</span>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
