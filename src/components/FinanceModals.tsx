import { useEffect, useState, type FormEvent } from 'react';
import { History, Save, X } from 'lucide-react';
import type {
  CurrencyUnit,
  ExpenseCategory,
  FinanceExpense,
  FinanceHistoryEntry,
  FinanceMiscIncome,
  MiscIncomeCategory,
  Order,
  OrderExtraCosts,
  OrderItemCostRecord,
  StoreCurrencyCode,
} from '../types';
import {
  EXPENSE_CATEGORIES,
  EXPENSE_CATEGORY_LABELS,
  MISC_INCOME_CATEGORIES,
  MISC_INCOME_CATEGORY_LABELS,
} from '../utils/finance';
import {
  convertCurrencyAmount,
  currencyCodeToUnit,
} from '../utils/currency';
import { formatCurrency, formatJalaliFull, formatNumber } from '../utils/analytics';

function displayToBaseAmount(val: number, displayUnit: CurrencyUnit, baseCurrency: StoreCurrencyCode): number {
  return Math.round(convertCurrencyAmount(val, displayUnit, currencyCodeToUnit(baseCurrency)));
}

function baseToDisplayAmount(val: number | null | undefined, displayUnit: CurrencyUnit, baseCurrency: StoreCurrencyCode): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '';
  return String(Math.round(convertCurrencyAmount(val, currencyCodeToUnit(baseCurrency), displayUnit)));
}

interface ExpenseModalProps {
  open: boolean;
  editing: FinanceExpense | null;
  defaultDate: string;
  isOwner: boolean;
  currency: CurrencyUnit;
  baseCurrency: StoreCurrencyCode;
  orders: Order[];
  saving: boolean;
  onClose: () => void;
  onSubmit: (payload: {
    id?: number;
    expectedVersion?: number;
    title: string;
    amount: number;
    expenseDate: string;
    category: ExpenseCategory;
    orderId: number | null;
    referenceCode: string;
    notes: string;
  }) => Promise<boolean>;
}

export function ExpenseModal({
  open,
  editing,
  defaultDate,
  isOwner,
  currency,
  baseCurrency,
  orders,
  saving,
  onClose,
  onSubmit,
}: ExpenseModalProps) {
  const [title, setTitle] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [expenseDate, setExpenseDate] = useState(defaultDate);
  const [category, setCategory] = useState<ExpenseCategory>('operating');
  const [orderIdInput, setOrderIdInput] = useState('');
  const [referenceCode, setReferenceCode] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    if (editing) {
      setTitle(editing.title);
      setAmountInput(baseToDisplayAmount(editing.amount, currency, baseCurrency));
      setExpenseDate(editing.expenseDate);
      setCategory(editing.category);
      setOrderIdInput(editing.orderId ? String(editing.orderId) : '');
      setReferenceCode(editing.referenceCode || '');
      setNotes(editing.notes || '');
    } else {
      setTitle('');
      setAmountInput('');
      setExpenseDate(defaultDate);
      setCategory('operating');
      setOrderIdInput('');
      setReferenceCode('');
      setNotes('');
    }
  }, [open, editing, defaultDate, currency, baseCurrency]);

  if (!open) return null;

  const availableCategories = isOwner
    ? EXPENSE_CATEGORIES
    : EXPENSE_CATEGORIES.filter((c) => c !== 'payroll');
  const unitLabel = currency === 'rial' ? 'ریال' : 'تومان';

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = title.trim();
    const parsedAmount = Number(amountInput.replace(/[,،\s]/g, ''));
    if (!trimmed) {
      setError('عنوان هزینه الزامی است.');
      return;
    }
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setError('مبلغ هزینه باید عدد مثبت باشد.');
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(expenseDate)) {
      setError('تاریخ نامعتبر است.');
      return;
    }
    const orderId = orderIdInput.trim() ? Number(orderIdInput) : null;
    if (orderId !== null && (!Number.isInteger(orderId) || orderId <= 0)) {
      setError('شناسه سفارش نامعتبر است.');
      return;
    }
    setError('');
    const ok = await onSubmit({
      id: editing?.id,
      expectedVersion: editing?.version,
      title: trimmed,
      amount: displayToBaseAmount(parsedAmount, currency, baseCurrency),
      expenseDate,
      category,
      orderId,
      referenceCode: referenceCode.trim(),
      notes: notes.trim(),
    });
    if (ok) onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/50 p-0 sm:p-4" dir="rtl">
      <div className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl max-h-[92vh] overflow-y-auto">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
            {editing ? 'ویرایش هزینه' : 'ثبت هزینه جدید'}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="بستن"
            className="h-9 w-9 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="p-5 space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="exp-title" className="text-xs font-medium text-slate-700 dark:text-slate-300">
              عنوان هزینه
            </label>
            <input
              id="exp-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="مثال: خرید کارتن و چسب بسته‌بندی"
              className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600/40"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label htmlFor="exp-amount" className="text-xs font-medium text-slate-700 dark:text-slate-300">
                مبلغ ({unitLabel})
              </label>
              <input
                id="exp-amount"
                type="number"
                min="1"
                step="1"
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                placeholder="مثال: 450000"
                className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-sm tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600/40"
                dir="ltr"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="exp-date" className="text-xs font-medium text-slate-700 dark:text-slate-300">
                تاریخ
              </label>
              <input
                id="exp-date"
                type="date"
                value={expenseDate}
                onChange={(e) => setExpenseDate(e.target.value)}
                className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600/40"
                dir="ltr"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label htmlFor="exp-category" className="text-xs font-medium text-slate-700 dark:text-slate-300">
                دسته‌بندی
              </label>
              <select
                id="exp-category"
                value={category}
                onChange={(e) => setCategory(e.target.value as ExpenseCategory)}
                className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600/40"
              >
                {availableCategories.map((cat) => (
                  <option key={cat} value={cat}>
                    {EXPENSE_CATEGORY_LABELS[cat]}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="exp-ref" className="text-xs font-medium text-slate-700 dark:text-slate-300">
                شماره فاکتور / پیگیری (اختیاری)
              </label>
              <input
                id="exp-ref"
                type="text"
                value={referenceCode}
                onChange={(e) => setReferenceCode(e.target.value)}
                placeholder="INV-1024"
                className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600/40"
                dir="ltr"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="exp-order" className="text-xs font-medium text-slate-700 dark:text-slate-300">
              اتصال به سفارش (اختیاری)
            </label>
            <select
              id="exp-order"
              value={orderIdInput}
              onChange={(e) => setOrderIdInput(e.target.value)}
              className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600/40"
            >
              <option value="">بدون اتصال به سفارش</option>
              {orders.slice(0, 40).map((ord) => (
                <option key={ord.id} value={String(ord.id)}>
                  سفارش #{ord.number} — {ord.customerName}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="exp-notes" className="text-xs font-medium text-slate-700 dark:text-slate-300">
              توضیحات (اختیاری)
            </label>
            <textarea
              id="exp-notes"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="یادداشت حسابداری یا جزئیات خرید..."
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600/40"
            />
          </div>

          {category === 'inventory_purchase' && (
            <p className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
              خرید موجودی به‌صورت مجزا گزارش می‌شود تا با بهای تمام‌شده سفارش‌ها دوبار محاسبه نشود.
            </p>
          )}

          {error && <p className="text-xs text-rose-600 dark:text-rose-400">{error}</p>}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[42px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-sm text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              انصراف
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[42px] px-5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-medium inline-flex items-center gap-2 disabled:opacity-60 cursor-pointer"
            >
              <Save className="h-4 w-4" />
              <span>{saving ? 'در حال ذخیره...' : editing ? 'ذخیره تغییرات' : 'ثبت هزینه'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface MiscIncomeModalProps {
  open: boolean;
  editing: FinanceMiscIncome | null;
  defaultDate: string;
  currency: CurrencyUnit;
  baseCurrency: StoreCurrencyCode;
  saving: boolean;
  onClose: () => void;
  onSubmit: (payload: {
    id?: number;
    expectedVersion?: number;
    title: string;
    amount: number;
    incomeDate: string;
    category: MiscIncomeCategory;
    referenceCode: string;
    notes: string;
  }) => Promise<boolean>;
}

export function MiscIncomeModal({
  open,
  editing,
  defaultDate,
  currency,
  baseCurrency,
  saving,
  onClose,
  onSubmit,
}: MiscIncomeModalProps) {
  const [title, setTitle] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [incomeDate, setIncomeDate] = useState(defaultDate);
  const [category, setCategory] = useState<MiscIncomeCategory>('side_income');
  const [referenceCode, setReferenceCode] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    if (editing) {
      setTitle(editing.title);
      setAmountInput(baseToDisplayAmount(editing.amount, currency, baseCurrency));
      setIncomeDate(editing.incomeDate);
      setCategory(editing.category);
      setReferenceCode(editing.referenceCode || '');
      setNotes(editing.notes || '');
    } else {
      setTitle('');
      setAmountInput('');
      setIncomeDate(defaultDate);
      setCategory('side_income');
      setReferenceCode('');
      setNotes('');
    }
  }, [open, editing, defaultDate, currency, baseCurrency]);

  if (!open) return null;
  const unitLabel = currency === 'rial' ? 'ریال' : 'تومان';

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = title.trim();
    const parsedAmount = Number(amountInput.replace(/[,،\s]/g, ''));
    if (!trimmed) {
      setError('عنوان درآمد الزامی است.');
      return;
    }
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setError('مبلغ باید عدد مثبت باشد.');
      return;
    }
    setError('');
    const ok = await onSubmit({
      id: editing?.id,
      expectedVersion: editing?.version,
      title: trimmed,
      amount: displayToBaseAmount(parsedAmount, currency, baseCurrency),
      incomeDate,
      category,
      referenceCode: referenceCode.trim(),
      notes: notes.trim(),
    });
    if (ok) onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/50 p-0 sm:p-4" dir="rtl">
      <div className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl max-h-[92vh] overflow-y-auto">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
            {editing ? 'ویرایش درآمد متفرقه' : 'ثبت درآمد متفرقه'}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="بستن"
            className="h-9 w-9 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="p-5 space-y-4">
          <p className="rounded-xl bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 px-3 py-2 text-xs text-sky-800 dark:text-sky-300">
            درآمدهای متفرقه کاملاً مستقل از فروش سفارش‌های ووکامرس نگهداری می‌شوند و هرگز در فروش خالص دوبار شمرده نمی‌شوند.
          </p>

          <div className="space-y-1.5">
            <label htmlFor="inc-title" className="text-xs font-medium text-slate-700 dark:text-slate-300">
              عنوان درآمد
            </label>
            <input
              id="inc-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="مثال: فروش کارتن مازاد"
              className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600/40"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label htmlFor="inc-amount" className="text-xs font-medium text-slate-700 dark:text-slate-300">
                مبلغ ({unitLabel})
              </label>
              <input
                id="inc-amount"
                type="number"
                min="1"
                step="1"
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                placeholder="مثال: 200000"
                className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-sm tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600/40"
                dir="ltr"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="inc-date" className="text-xs font-medium text-slate-700 dark:text-slate-300">
                تاریخ
              </label>
              <input
                id="inc-date"
                type="date"
                value={incomeDate}
                onChange={(e) => setIncomeDate(e.target.value)}
                className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600/40"
                dir="ltr"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label htmlFor="inc-category" className="text-xs font-medium text-slate-700 dark:text-slate-300">
                نوع درآمد
              </label>
              <select
                id="inc-category"
                value={category}
                onChange={(e) => setCategory(e.target.value as MiscIncomeCategory)}
                className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600/40"
              >
                {MISC_INCOME_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {MISC_INCOME_CATEGORY_LABELS[cat]}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="inc-ref" className="text-xs font-medium text-slate-700 dark:text-slate-300">
                شماره رسید / پیگیری
              </label>
              <input
                id="inc-ref"
                type="text"
                value={referenceCode}
                onChange={(e) => setReferenceCode(e.target.value)}
                placeholder="REC-402"
                className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600/40"
                dir="ltr"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="inc-notes" className="text-xs font-medium text-slate-700 dark:text-slate-300">
              توضیحات
            </label>
            <textarea
              id="inc-notes"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600/40"
            />
          </div>

          {error && <p className="text-xs text-rose-600 dark:text-rose-400">{error}</p>}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[42px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-sm text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              انصراف
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[42px] px-5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-medium inline-flex items-center gap-2 disabled:opacity-60 cursor-pointer"
            >
              <Save className="h-4 w-4" />
              <span>{saving ? 'در حال ذخیره...' : editing ? 'ذخیره تغییرات' : 'ثبت درآمد'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface OrderCostModalProps {
  order: Order | null;
  itemCosts: OrderItemCostRecord[];
  extraCosts: OrderExtraCosts | undefined;
  currency: CurrencyUnit;
  baseCurrency: StoreCurrencyCode;
  saving: boolean;
  onClose: () => void;
  onSave: (
    orderId: number,
    payload: {
      items: Array<{ productId: number; quantity: number; unitPurchaseCost: number | null }>;
      packagingCost: number | null;
      shippingCost: number | null;
      extraCost: number | null;
    },
  ) => Promise<boolean>;
}

export function OrderCostModal({
  order,
  itemCosts,
  extraCosts,
  currency,
  baseCurrency,
  saving,
  onClose,
  onSave,
}: OrderCostModalProps) {
  const [unitCostDrafts, setUnitCostDrafts] = useState<Record<number, string>>({});
  const [packagingDraft, setPackagingDraft] = useState('');
  const [shippingDraft, setShippingDraft] = useState('');
  const [extraDraft, setExtraDraft] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!order) return;
    setError('');
    const nextDrafts: Record<number, string> = {};
    for (const item of order.items) {
      const existing = itemCosts.find((c) => c.orderId === order.id && c.productId === item.productId);
      nextDrafts[item.productId] = baseToDisplayAmount(existing?.unitPurchaseCost ?? null, currency, baseCurrency);
    }
    setUnitCostDrafts(nextDrafts);
    setPackagingDraft(baseToDisplayAmount(extraCosts?.packagingCost ?? null, currency, baseCurrency));
    setShippingDraft(baseToDisplayAmount(extraCosts?.shippingCost ?? null, currency, baseCurrency));
    setExtraDraft(baseToDisplayAmount(extraCosts?.extraCost ?? null, currency, baseCurrency));
  }, [order, itemCosts, extraCosts, currency, baseCurrency]);

  if (!order) return null;
  const unitLabel = currency === 'rial' ? 'ریال' : 'تومان';

  const parseOptional = (raw: string): number | null => {
    const clean = raw.replace(/[,،\s]/g, '');
    if (clean === '') return null;
    const n = Number(clean);
    if (!Number.isFinite(n) || n < 0) return NaN;
    return displayToBaseAmount(n, currency, baseCurrency);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const items: Array<{ productId: number; quantity: number; unitPurchaseCost: number | null }> = [];
    for (const item of order.items) {
      const parsed = parseOptional(unitCostDrafts[item.productId] ?? '');
      if (parsed !== null && Number.isNaN(parsed)) {
        setError(`قیمت خرید «${item.name}» نامعتبر است.`);
        return;
      }
      items.push({
        productId: item.productId,
        quantity: item.quantity,
        unitPurchaseCost: parsed,
      });
    }
    const pkg = parseOptional(packagingDraft);
    const shp = parseOptional(shippingDraft);
    const ext = parseOptional(extraDraft);
    if ((pkg !== null && Number.isNaN(pkg)) || (shp !== null && Number.isNaN(shp)) || (ext !== null && Number.isNaN(ext))) {
      setError('مقادیر هزینه‌های جانبی باید عدد نامنفی باشند.');
      return;
    }
    setError('');
    const ok = await onSave(order.id, {
      items,
      packagingCost: pkg,
      shippingCost: shp,
      extraCost: ext,
    });
    if (ok) onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/50 p-0 sm:p-4" dir="rtl">
      <div className="w-full sm:max-w-xl rounded-t-3xl sm:rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl max-h-[92vh] overflow-y-auto">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
              ویرایش بهای تمام‌شده سفارش #{order.number}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {order.customerName} · فروش کل: {formatCurrency(order.total, currency, baseCurrency)}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="بستن"
            className="h-9 w-9 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="p-5 space-y-4">
          <div className="space-y-3">
            <h4 className="text-xs font-semibold text-slate-600 dark:text-slate-300">
              قیمت خرید هر واحد ({unitLabel})
            </h4>
            {order.items.map((item) => (
              <div
                key={item.productId}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60"
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                    {item.name}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    {formatNumber(item.quantity)} عدد · قیمت فروش واحد: {formatCurrency(item.price, currency, baseCurrency)}
                  </p>
                </div>
                <input
                  type="number"
                  min="0"
                  step="1"
                  aria-label={`قیمت خرید ${item.name}`}
                  value={unitCostDrafts[item.productId] ?? ''}
                  onChange={(e) =>
                    setUnitCostDrafts((prev) => ({ ...prev, [item.productId]: e.target.value }))
                  }
                  placeholder="نامشخص"
                  className="w-full sm:w-40 min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600/40"
                  dir="ltr"
                />
              </div>
            ))}
          </div>

          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1">
              <label htmlFor="ord-pkg" className="text-xs text-slate-600 dark:text-slate-400">
                بسته‌بندی ({unitLabel})
              </label>
              <input
                id="ord-pkg"
                type="number"
                min="0"
                step="1"
                value={packagingDraft}
                onChange={(e) => setPackagingDraft(e.target.value)}
                placeholder="۰"
                className="w-full min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-sm tabular-nums text-slate-900 dark:text-slate-100"
                dir="ltr"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="ord-shp" className="text-xs text-slate-600 dark:text-slate-400">
                هزینه واقعی ارسال ({unitLabel})
              </label>
              <input
                id="ord-shp"
                type="number"
                min="0"
                step="1"
                value={shippingDraft}
                onChange={(e) => setShippingDraft(e.target.value)}
                placeholder="۰"
                className="w-full min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-sm tabular-nums text-slate-900 dark:text-slate-100"
                dir="ltr"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="ord-ext" className="text-xs text-slate-600 dark:text-slate-400">
                سایر هزینه سفارش ({unitLabel})
              </label>
              <input
                id="ord-ext"
                type="number"
                min="0"
                step="1"
                value={extraDraft}
                onChange={(e) => setExtraDraft(e.target.value)}
                placeholder="۰"
                className="w-full min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-sm tabular-nums text-slate-900 dark:text-slate-100"
                dir="ltr"
              />
            </div>
          </div>

          {error && <p className="text-xs text-rose-600 dark:text-rose-400">{error}</p>}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[42px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-sm text-slate-700 dark:text-slate-300 cursor-pointer"
            >
              انصراف
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[42px] px-5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-medium inline-flex items-center gap-2 disabled:opacity-60 cursor-pointer"
            >
              <Save className="h-4 w-4" />
              <span>{saving ? 'در حال ذخیره...' : 'ذخیره بهای تمام‌شده'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface FinanceHistoryModalProps {
  open: boolean;
  title: string;
  loading: boolean;
  entries: FinanceHistoryEntry[];
  onClose: () => void;
}

export function FinanceHistoryModal({
  open,
  title,
  loading,
  entries,
  onClose,
}: FinanceHistoryModalProps) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/50 p-0 sm:p-4" dir="rtl">
      <div className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl max-h-[85vh] overflow-y-auto">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <History className="h-4 w-4 text-teal-700 dark:text-teal-400" />
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">{title}</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="بستن"
            className="h-9 w-9 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="p-5">
          {loading ? (
            <p className="text-sm text-slate-500 dark:text-slate-400 text-center py-6">
              در حال بارگذاری تاریخچه...
            </p>
          ) : entries.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400 text-center py-6">
              هنوز تغییری برای این رکورد ثبت نشده است.
            </p>
          ) : (
            <ul className="space-y-3">
              {entries.map((entry) => (
                <li
                  key={entry.id}
                  className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/70 dark:border-slate-700/70 space-y-1"
                >
                  <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                    {entry.message}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {entry.actorName} · {formatJalaliFull(entry.createdAt)}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
