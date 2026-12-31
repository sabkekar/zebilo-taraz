import { useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowDownRight,
  ArrowUpRight,
  Building2,
  CreditCard,
  Download,
  Edit3,
  Eye,
  FilePlus2,
  History,
  Info,
  PackageCheck,
  Plus,
  Receipt,
  RefreshCw,
  Search,
  Trash2,
  TrendingUp,
  Truck,
  Wallet,
} from 'lucide-react';
import type {
  CurrencyUnit,
  FinanceHistoryEntry,
  Order,
  OrderItemCostRecord,
  Product,
  PurchaseInvoice,
  PurchaseItemInput,
  PurchaseStatus,
  StoreCurrencyCode,
  Supplier,
  SupplierPayment,
  SupplierPaymentMethod,
} from '../types';
import {
  PURCHASE_STATUS_LABELS,
  PURCHASE_STATUS_ORDER,
  PURCHASE_STATUS_STYLES,
  SUPPLIER_PAYMENT_METHODS,
  SUPPLIER_PAYMENT_METHOD_LABELS,
  buildProductPurchaseHistory,
  buildProductPurchaseSummaries,
  buildSupplierDebtSummaries,
  calculatePurchaseInvoiceTotals,
  computeProcurementSummary,
  countFillableMissingOrderItems,
  generateProductCostReportCsv,
  generatePurchasesCsv,
  generateSupplierDebtCsv,
} from '../utils/procurement';
import { convertCurrencyAmount, currencyCodeToUnit } from '../utils/currency';
import {
  formatCurrency,
  formatJalaliShort,
  formatNumber,
  getLocalDayKey,
  toPersianDigits,
} from '../utils/analytics';
import {
  ProcurementHistoryModal,
  PurchaseDetailModal,
  SupplierModal,
  SupplierPaymentModal,
} from './ProcurementModals';

export type ProcurementSubTab =
  | 'dashboard'
  | 'invoices'
  | 'new'
  | 'suppliers'
  | 'payments'
  | 'reports';

interface DraftLine {
  uid: string;
  wcProductId: number | null;
  productName: string;
  sku: string;
  quantity: string;
  unitPrice: string;
  discountAmount: string;
}

interface ProcurementWorkspaceProps {
  suppliers: Supplier[];
  purchases: PurchaseInvoice[];
  payments: SupplierPayment[];
  products: Product[];
  orders: Order[];
  orderItemCosts: OrderItemCostRecord[];
  currency: CurrencyUnit;
  baseCurrency: StoreCurrencyCode;
  isOwner: boolean;
  loading?: boolean;
  saving?: boolean;
  onSaveSupplier: (payload: {
    id?: number;
    expectedVersion?: number;
    name: string;
    contactName: string;
    phone: string;
    address: string;
    notes: string;
    isActive: boolean;
  }) => Promise<boolean>;
  onLoadSupplierHistory: (supplierId: number) => Promise<FinanceHistoryEntry[]>;
  onSavePurchase: (payload: {
    id?: number;
    expectedVersion?: number;
    supplierId: number;
    invoiceNumber: string;
    purchaseDate: string;
    status: 'draft' | 'confirmed' | 'paid';
    discountTotal: number;
    shippingCost: number;
    otherCosts: number;
    paidAmount: number;
    paymentMethod: SupplierPaymentMethod;
    paymentReference: string;
    notes: string;
    items: PurchaseItemInput[];
  }) => Promise<PurchaseInvoice | null>;
  onChangePurchaseStatus: (purchase: PurchaseInvoice, nextStatus: PurchaseStatus) => Promise<boolean>;
  onLoadPurchaseHistory: (purchaseId: number) => Promise<FinanceHistoryEntry[]>;
  onCreatePayment: (
    purchaseId: number,
    payload: {
      amount: number;
      paymentDate: string;
      paymentMethod: SupplierPaymentMethod;
      referenceCode: string;
      notes: string;
    },
  ) => Promise<boolean>;
  onDeletePayment: (payment: SupplierPayment) => Promise<void>;
  onApplyCostsToOrders: () => Promise<number>;
  receivedPurchaseIds?: Set<number>;
  onReceivePurchaseToWarehouse?: (purchase: PurchaseInvoice) => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

const SUB_TABS: Array<{ key: ProcurementSubTab; label: string }> = [
  { key: 'dashboard', label: 'داشبورد خرید' },
  { key: 'invoices', label: 'فاکتورهای خرید' },
  { key: 'new', label: 'ثبت فاکتور جدید' },
  { key: 'suppliers', label: 'تأمین‌کنندگان' },
  { key: 'payments', label: 'بدهی‌ها و پرداخت‌ها' },
  { key: 'reports', label: 'گزارش خرید' },
];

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

function downloadCsvFile(filename: string, csvText: string) {
  const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function makeEmptyLine(uidSeed: number): DraftLine {
  return {
    uid: `ln_${uidSeed}_${Math.random().toString(36).slice(2, 6)}`,
    wcProductId: null,
    productName: '',
    sku: '',
    quantity: '1',
    unitPrice: '',
    discountAmount: '0',
  };
}

export function ProcurementWorkspace({
  suppliers,
  purchases,
  payments,
  products,
  orders,
  orderItemCosts,
  currency,
  baseCurrency,
  isOwner,
  loading = false,
  saving = false,
  onSaveSupplier,
  onLoadSupplierHistory,
  onSavePurchase,
  onChangePurchaseStatus,
  onLoadPurchaseHistory,
  onCreatePayment,
  onDeletePayment,
  onApplyCostsToOrders,
  receivedPurchaseIds,
  onReceivePurchaseToWarehouse,
  onNotify,
}: ProcurementWorkspaceProps) {
  const todayKey = useMemo(() => getLocalDayKey(new Date()), []);
  const unitLabel = currency === 'rial' ? 'ریال' : 'تومان';

  const [subTab, setSubTab] = useState<ProcurementSubTab>('dashboard');

  // Filters
  const [invSearch, setInvSearch] = useState('');
  const [invStatusFilter, setInvStatusFilter] = useState<PurchaseStatus | 'all'>('all');
  const [invSupplierFilter, setInvSupplierFilter] = useState<string>('all');
  const [supSearch, setSupSearch] = useState('');
  const [supActiveOnly, setSupActiveOnly] = useState<'all' | 'active' | 'inactive'>('all');
  const [reportFrom, setReportFrom] = useState('');
  const [reportTo, setReportTo] = useState('');

  // Modals
  const [supplierModalOpen, setSupplierModalOpen] = useState(false);
  const [editingSupplier, setEditingSupplier] = useState<Supplier | null>(null);
  const [paymentModalPurchase, setPaymentModalPurchase] = useState<PurchaseInvoice | null>(null);
  const [detailPurchaseId, setDetailPurchaseId] = useState<number | null>(null);
  const [historyModal, setHistoryModal] = useState<{
    open: boolean;
    title: string;
    loading: boolean;
    entries: FinanceHistoryEntry[];
  }>({ open: false, title: '', loading: false, entries: [] });

  // Sync action busy state
  const [syncingCosts, setSyncingCosts] = useState(false);

  // Invoice Form state (create / edit)
  const [editingPurchase, setEditingPurchase] = useState<PurchaseInvoice | null>(null);
  const [formSupplierId, setFormSupplierId] = useState<string>('');
  const [formInvoiceNumber, setFormInvoiceNumber] = useState('');
  const [formDate, setFormDate] = useState(todayKey);
  const [formStatus, setFormStatus] = useState<'draft' | 'confirmed' | 'paid'>('confirmed');
  const [formInvDiscount, setFormInvDiscount] = useState('0');
  const [formShipping, setFormShipping] = useState('0');
  const [formOtherCosts, setFormOtherCosts] = useState('0');
  const [formInitialPaid, setFormInitialPaid] = useState('0');
  const [formPaymentMethod, setFormPaymentMethod] = useState<SupplierPaymentMethod>('bank_transfer');
  const [formPaymentRef, setFormPaymentRef] = useState('');
  const [formNotes, setFormNotes] = useState('');
  const [formLines, setFormLines] = useState<DraftLine[]>([makeEmptyLine(1)]);
  const [productPickerQuery, setProductPickerQuery] = useState('');
  const [productPickerOpen, setProductPickerOpen] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const activeSuppliers = useMemo(() => suppliers.filter((s) => s.isActive), [suppliers]);

  const summary = useMemo(
    () => computeProcurementSummary(purchases, suppliers),
    [purchases, suppliers],
  );

  const reportSummary = useMemo(
    () =>
      computeProcurementSummary(
        purchases,
        suppliers,
        reportFrom || undefined,
        reportTo || undefined,
      ),
    [purchases, suppliers, reportFrom, reportTo],
  );

  const supplierDebts = useMemo(
    () => buildSupplierDebtSummaries(purchases, reportFrom || undefined, reportTo || undefined),
    [purchases, reportFrom, reportTo],
  );

  const allSupplierDebts = useMemo(() => buildSupplierDebtSummaries(purchases), [purchases]);

  const productHistory = useMemo(
    () => buildProductPurchaseHistory(purchases, reportFrom || undefined, reportTo || undefined),
    [purchases, reportFrom, reportTo],
  );

  const productSummaries = useMemo(
    () => buildProductPurchaseSummaries(productHistory),
    [productHistory],
  );

  const fillableMissingCount = useMemo(
    () => countFillableMissingOrderItems(orders, orderItemCosts, purchases),
    [orders, orderItemCosts, purchases],
  );

  const unsettledPurchases = useMemo(
    () =>
      purchases.filter((p) => !p.deletedAt && p.status === 'confirmed' && p.balanceDue > 0.01),
    [purchases],
  );

  const filteredPurchases = useMemo(() => {
    const q = invSearch.trim().toLowerCase();
    return purchases.filter((p) => {
      if (p.deletedAt) return false;
      if (invStatusFilter !== 'all' && p.status !== invStatusFilter) return false;
      if (invSupplierFilter !== 'all' && String(p.supplierId) !== invSupplierFilter) return false;
      if (!q) return true;
      return (
        p.invoiceNumber.toLowerCase().includes(q) ||
        p.supplierName.toLowerCase().includes(q) ||
        p.notes.toLowerCase().includes(q) ||
        p.items.some((i) => i.productName.toLowerCase().includes(q) || i.sku.toLowerCase().includes(q))
      );
    });
  }, [purchases, invSearch, invStatusFilter, invSupplierFilter]);

  const filteredSuppliers = useMemo(() => {
    const q = supSearch.trim().toLowerCase();
    return suppliers.filter((s) => {
      if (supActiveOnly === 'active' && !s.isActive) return false;
      if (supActiveOnly === 'inactive' && s.isActive) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.contactName.toLowerCase().includes(q) ||
        s.phone.toLowerCase().includes(q)
      );
    });
  }, [suppliers, supSearch, supActiveOnly]);

  const pickerProducts = useMemo(() => {
    const q = productPickerQuery.trim().toLowerCase();
    const list = q
      ? products.filter(
          (p) =>
            p.name.toLowerCase().includes(q) ||
            p.sku.toLowerCase().includes(q) ||
            p.category.toLowerCase().includes(q),
        )
      : products;
    return list.slice(0, 8);
  }, [products, productPickerQuery]);

  // Live invoice preview calculation
  const liveDraftCalc = useMemo(() => {
    const parsedItems: PurchaseItemInput[] = formLines
      .map((ln) => {
        const qty = Number(ln.quantity);
        const unitDisplay = Number(String(ln.unitPrice).replace(/[,،\s]/g, ''));
        const discDisplay = Number(String(ln.discountAmount).replace(/[,،\s]/g, '') || 0);
        return {
          wcProductId: ln.wcProductId,
          productName: ln.productName.trim(),
          sku: ln.sku.trim(),
          quantity: Number.isFinite(qty) ? qty : 0,
          unitPrice: Number.isFinite(unitDisplay)
            ? displayToBaseAmount(unitDisplay, currency, baseCurrency)
            : 0,
          discountAmount: Number.isFinite(discDisplay)
            ? displayToBaseAmount(discDisplay, currency, baseCurrency)
            : 0,
        };
      })
      .filter((x) => x.productName && x.quantity > 0 && x.unitPrice >= 0);

    const invDisc = displayToBaseAmount(
      Math.max(0, Number(String(formInvDiscount).replace(/[,،\s]/g, '')) || 0),
      currency,
      baseCurrency,
    );
    const ship = displayToBaseAmount(
      Math.max(0, Number(String(formShipping).replace(/[,،\s]/g, '')) || 0),
      currency,
      baseCurrency,
    );
    const other = displayToBaseAmount(
      Math.max(0, Number(String(formOtherCosts).replace(/[,،\s]/g, '')) || 0),
      currency,
      baseCurrency,
    );
    const calc = calculatePurchaseInvoiceTotals(parsedItems, invDisc, ship, other, 0);
    const initialPaidBase =
      formStatus === 'paid'
        ? calc.grandTotal
        : Math.min(
            calc.grandTotal,
            displayToBaseAmount(
              Math.max(0, Number(String(formInitialPaid).replace(/[,،\s]/g, '')) || 0),
              currency,
              baseCurrency,
            ),
          );
    const balanceDue = Math.max(0, calc.grandTotal - initialPaidBase);
    return { ...calc, initialPaidBase, balanceDue };
  }, [formLines, formInvDiscount, formShipping, formOtherCosts, formInitialPaid, formStatus, currency, baseCurrency]);

  const detailPurchase = useMemo(
    () => (detailPurchaseId !== null ? purchases.find((p) => p.id === detailPurchaseId) ?? null : null),
    [purchases, detailPurchaseId],
  );

  const openNewInvoiceForm = () => {
    setEditingPurchase(null);
    setFormError(null);
    setFormSupplierId(activeSuppliers[0] ? String(activeSuppliers[0].id) : suppliers[0] ? String(suppliers[0].id) : '');
    setFormInvoiceNumber('');
    setFormDate(todayKey);
    setFormStatus('confirmed');
    setFormInvDiscount('0');
    setFormShipping('0');
    setFormOtherCosts('0');
    setFormInitialPaid('0');
    setFormPaymentMethod('bank_transfer');
    setFormPaymentRef('');
    setFormNotes('');
    setFormLines([makeEmptyLine(Date.now())]);
    setProductPickerQuery('');
    setSubTab('new');
  };

  const openEditInvoiceForm = (inv: PurchaseInvoice) => {
    setEditingPurchase(inv);
    setFormError(null);
    setFormSupplierId(String(inv.supplierId));
    setFormInvoiceNumber(inv.invoiceNumber);
    setFormDate(inv.purchaseDate);
    setFormStatus(inv.status === 'cancelled' ? 'confirmed' : inv.status);
    // Line discounts sum
    const lineDiscSum = inv.items.reduce((s, x) => s + x.discountAmount, 0);
    const invDiscBase = Math.max(0, inv.discountTotal - lineDiscSum);
    setFormInvDiscount(baseToDisplayAmount(invDiscBase, currency, baseCurrency) || '0');
    setFormShipping(baseToDisplayAmount(inv.shippingCost, currency, baseCurrency) || '0');
    setFormOtherCosts(baseToDisplayAmount(inv.otherCosts, currency, baseCurrency) || '0');
    setFormInitialPaid(baseToDisplayAmount(inv.paidAmount, currency, baseCurrency) || '0');
    setFormNotes(inv.notes);
    setFormLines(
      inv.items.map((it, idx) => ({
        uid: `edit_${it.id}_${idx}`,
        wcProductId: it.wcProductId,
        productName: it.productName,
        sku: it.sku,
        quantity: String(it.quantity),
        unitPrice: baseToDisplayAmount(it.unitPrice, currency, baseCurrency),
        discountAmount: baseToDisplayAmount(it.discountAmount, currency, baseCurrency) || '0',
      })),
    );
    setSubTab('new');
  };

  const addProductLineFromWc = (p: Product) => {
    // Default purchase price suggestion to empty so user enters real buying price (NOT selling price).
    const newLine: DraftLine = {
      uid: `wc_${p.id}_${Date.now()}`,
      wcProductId: p.id,
      productName: p.name,
      sku: p.sku,
      quantity: '1',
      unitPrice: '',
      discountAmount: '0',
    };
    setFormLines((prev) => {
      const onlyEmpty = prev.length === 1 && !prev[0].productName.trim() && !prev[0].unitPrice;
      return onlyEmpty ? [newLine] : [...prev, newLine];
    });
    setProductPickerQuery('');
    setProductPickerOpen(false);
  };

  const handleInvoiceSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const supId = Number(formSupplierId);
    if (!Number.isInteger(supId) || supId <= 0) {
      setFormError('لطفاً یک تأمین‌کننده معتبر انتخاب کنید.');
      return;
    }
    const items: PurchaseItemInput[] = formLines
      .map((ln) => {
        const qty = Number(ln.quantity);
        const unitDisplay = Number(String(ln.unitPrice).replace(/[,،\s]/g, ''));
        const discDisplay = Number(String(ln.discountAmount).replace(/[,،\s]/g, '') || 0);
        return {
          wcProductId: ln.wcProductId,
          productName: ln.productName.trim(),
          sku: ln.sku.trim(),
          quantity: Number.isFinite(qty) ? qty : 0,
          unitPrice: Number.isFinite(unitDisplay)
            ? displayToBaseAmount(unitDisplay, currency, baseCurrency)
            : -1,
          discountAmount: Number.isFinite(discDisplay)
            ? displayToBaseAmount(discDisplay, currency, baseCurrency)
            : 0,
        };
      })
      .filter((x) => x.productName && x.quantity > 0 && x.unitPrice >= 0);

    if (items.length === 0) {
      setFormError('حداقل یک قلم کالای معتبر با نام، تعداد مثبت و قیمت خرید وارد کنید.');
      return;
    }

    setFormError(null);
    const invDisc = displayToBaseAmount(
      Math.max(0, Number(String(formInvDiscount).replace(/[,،\s]/g, '')) || 0),
      currency,
      baseCurrency,
    );
    const ship = displayToBaseAmount(
      Math.max(0, Number(String(formShipping).replace(/[,،\s]/g, '')) || 0),
      currency,
      baseCurrency,
    );
    const other = displayToBaseAmount(
      Math.max(0, Number(String(formOtherCosts).replace(/[,،\s]/g, '')) || 0),
      currency,
      baseCurrency,
    );
    const paidBase =
      formStatus === 'paid'
        ? liveDraftCalc.grandTotal
        : displayToBaseAmount(
            Math.max(0, Number(String(formInitialPaid).replace(/[,،\s]/g, '')) || 0),
            currency,
            baseCurrency,
          );

    const saved = await onSavePurchase({
      id: editingPurchase?.id,
      expectedVersion: editingPurchase?.version,
      supplierId: supId,
      invoiceNumber: formInvoiceNumber.trim(),
      purchaseDate: formDate || todayKey,
      status: formStatus,
      discountTotal: invDisc,
      shippingCost: ship,
      otherCosts: other,
      paidAmount: editingPurchase ? editingPurchase.paidAmount : paidBase,
      paymentMethod: formPaymentMethod,
      paymentReference: formPaymentRef.trim(),
      notes: formNotes.trim(),
      items,
    });

    if (saved) {
      setEditingPurchase(null);
      setSubTab('invoices');
    }
  };

  const handleOpenSupplierHistory = async (sup: Supplier) => {
    setHistoryModal({ open: true, title: `تاریخچه «${sup.name}»`, loading: true, entries: [] });
    const entries = await onLoadSupplierHistory(sup.id);
    setHistoryModal({ open: true, title: `تاریخچه «${sup.name}»`, loading: false, entries });
  };

  const handleOpenPurchaseHistory = async (inv: PurchaseInvoice) => {
    setHistoryModal({
      open: true,
      title: `تاریخچه فاکتور ${inv.invoiceNumber || `#${inv.id}`}`,
      loading: true,
      entries: [],
    });
    const entries = await onLoadPurchaseHistory(inv.id);
    setHistoryModal({
      open: true,
      title: `تاریخچه فاکتور ${inv.invoiceNumber || `#${inv.id}`}`,
      loading: false,
      entries,
    });
  };

  const handleApplyCosts = async () => {
    setSyncingCosts(true);
    try {
      await onApplyCostsToOrders();
    } finally {
      setSyncingCosts(false);
    }
  };

  const activePayments = useMemo(
    () => payments.filter((p) => !p.deletedAt),
    [payments],
  );

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900 dark:text-slate-100">خرید و تأمین کالا</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
            {formatNumber(summary.activeSupplierCount)} تأمین‌کننده فعال ·{' '}
            {formatNumber(summary.invoiceCount)} فاکتور ثبت‌شده ·{' '}
            {formatNumber(summary.unsettledInvoiceCount)} فاکتور دارای مانده بدهی
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              setEditingSupplier(null);
              setSupplierModalOpen(true);
            }}
            className="h-9 px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Building2 className="h-3.5 w-3.5" />
            تأمین‌کننده جدید
          </button>
          <button
            type="button"
            onClick={openNewInvoiceForm}
            className="h-9 px-4 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            ثبت فاکتور خرید
          </button>
        </div>
      </div>

      {/* 6 Internal Sub-Tabs */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1 -mx-1 px-1">
        {SUB_TABS.map((t) => {
          const active = subTab === t.key;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => {
                if (t.key === 'new' && subTab !== 'new' && !editingPurchase) {
                  openNewInvoiceForm();
                } else {
                  setSubTab(t.key);
                }
              }}
              className={`h-9 px-3.5 rounded-xl text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                active
                  ? 'bg-teal-700 text-white dark:bg-teal-600 shadow-xs'
                  : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              {t.label}
            </button>
          );
        })}
      </div>

      {loading && (
        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-500 flex items-center gap-2">
          <RefreshCw className="h-4 w-4 animate-spin text-teal-600" />
          در حال دریافت اطلاعات خرید و تأمین کالا...
        </div>
      )}

      {/* --- SUB-TAB 1: DASHBOARD --- */}
      {subTab === 'dashboard' && (
        <div className="space-y-5">
          {/* KPI Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 tabular-nums">
            <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                <span>کل خریدهای قطعی</span>
                <Receipt className="h-4 w-4 text-teal-600" />
              </div>
              <p className="text-lg font-bold text-slate-900 dark:text-slate-100 mt-2">
                {formatCurrency(summary.totalPurchases, currency, baseCurrency)}
              </p>
              <p className="text-[11px] text-slate-400 mt-1">
                {formatNumber(summary.confirmedCount + summary.paidCount)} فاکتور تأیید/تسویه‌شده
              </p>
            </div>

            <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                <span>مجموع پرداخت‌شده</span>
                <Wallet className="h-4 w-4 text-emerald-600" />
              </div>
              <p className="text-lg font-bold text-emerald-700 dark:text-emerald-400 mt-2">
                {formatCurrency(summary.totalPaid, currency, baseCurrency)}
              </p>
              <p className="text-[11px] text-slate-400 mt-1">
                {formatNumber(summary.paidCount)} فاکتور کاملاً تسویه‌شده
              </p>
            </div>

            <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                <span>مانده بدهی تأمین‌کنندگان</span>
                <AlertCircle className="h-4 w-4 text-amber-600" />
              </div>
              <p className="text-lg font-bold text-amber-700 dark:text-amber-400 mt-2">
                {formatCurrency(summary.totalBalanceDue, currency, baseCurrency)}
              </p>
              <p className="text-[11px] text-slate-400 mt-1">
                {formatNumber(summary.unsettledInvoiceCount)} فاکتور نیازمند تسویه
              </p>
            </div>

            <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                <span>حمل‌ونقل و هزینه‌های جانبی</span>
                <Truck className="h-4 w-4 text-slate-500" />
              </div>
              <p className="text-lg font-bold text-slate-900 dark:text-slate-100 mt-2">
                {formatCurrency(summary.totalShippingCosts + summary.totalOtherCosts, currency, baseCurrency)}
              </p>
              <p className="text-[11px] text-slate-400 mt-1">
                روی بهای تمام‌شده اقلام تسهیم شده است
              </p>
            </div>
          </div>

          {/* Safe Finance Sync Callout */}
          <div className="p-4 sm:p-5 rounded-2xl bg-teal-50/80 dark:bg-teal-950/35 border border-teal-200 dark:border-teal-800 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-sm font-bold text-teal-900 dark:text-teal-200">
                <PackageCheck className="h-4.5 w-4.5 text-teal-700 dark:text-teal-400" />
                اتصال هوشمند بهای تمام‌شده خرید به سود واقعی (مرحله ۳)
              </div>
              <p className="text-xs text-teal-800/90 dark:text-teal-300/90 leading-relaxed max-w-2xl">
                {fillableMissingCount > 0 ? (
                  <>
                    هم‌اکنون <strong>{formatNumber(fillableMissingCount)} قلم</strong> در سفارش‌های فروشگاه فاقد بهای خرید هستند و می‌توان آخرین بهای تمام‌شده فاکتورهای خرید را تنها روی آن‌ها پر کرد. قیمت‌های دستی، قیمت فروش و موجودی ووکامرس و همگام‌سازی اکالا هیچ تغییری نمی‌کنند.
                  </>
                ) : (
                  'تمام اقلام سفارش‌های دارای فاکتور خرید هم‌اکنون دارای بهای خرید هستند. هیچ دوباره‌شماری بین خرید عمده، پرداخت تأمین‌کننده و هزینه‌های عملیاتی وجود ندارد.'
                )}
              </p>
            </div>
            <button
              type="button"
              disabled={syncingCosts || fillableMissingCount === 0}
              onClick={() => void handleApplyCosts()}
              className="h-10 px-4 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 text-white text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncingCosts ? 'animate-spin' : ''}`} />
              اعمال آخرین بها روی سفارش‌های ناقص
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Top Debtors */}
            <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  بدهی‌های باز تأمین‌کنندگان
                </h3>
                <button
                  type="button"
                  onClick={() => setSubTab('payments')}
                  className="text-xs text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
                >
                  مشاهده همه
                </button>
              </div>
              {allSupplierDebts.filter((d) => d.totalBalanceDue > 0).length === 0 ? (
                <p className="text-xs text-slate-400 py-6 text-center">بدهی باز وجود ندارد.</p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {allSupplierDebts
                    .filter((d) => d.totalBalanceDue > 0)
                    .slice(0, 5)
                    .map((d) => (
                      <div key={d.supplierId} className="py-2.5 flex items-center justify-between gap-3 text-xs tabular-nums">
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {d.supplierName}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {formatNumber(d.unpaidInvoiceCount)} فاکتور تسویه‌نشده
                          </div>
                        </div>
                        <span className="font-bold text-amber-700 dark:text-amber-400 shrink-0">
                          {formatCurrency(d.totalBalanceDue, currency, baseCurrency)}
                        </span>
                      </div>
                    ))}
                </div>
              )}
            </div>

            {/* Recent Invoices */}
            <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  آخرین فاکتورهای خرید
                </h3>
                <button
                  type="button"
                  onClick={() => setSubTab('invoices')}
                  className="text-xs text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
                >
                  لیست کامل
                </button>
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {purchases.slice(0, 5).map((inv) => (
                  <button
                    key={inv.id}
                    type="button"
                    onClick={() => setDetailPurchaseId(inv.id)}
                    className="w-full py-2.5 flex items-center justify-between gap-3 text-xs text-start hover:bg-slate-50 dark:hover:bg-slate-800/40 rounded-lg px-1.5 transition-colors cursor-pointer tabular-nums"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {inv.invoiceNumber || `#${inv.id}`}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded border text-[10px] font-medium ${PURCHASE_STATUS_STYLES[inv.status]}`}
                        >
                          {PURCHASE_STATUS_LABELS[inv.status]}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                        {inv.supplierName} · {formatJalaliShort(inv.purchaseDate)}
                      </div>
                    </div>
                    <span className="font-bold text-slate-900 dark:text-slate-100 shrink-0">
                      {formatCurrency(inv.grandTotal, currency, baseCurrency)}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* --- SUB-TAB 2: INVOICES LIST --- */}
      {subTab === 'invoices' && (
        <div className="space-y-4">
          <div className="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col md:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="h-4 w-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={invSearch}
                onChange={(e) => setInvSearch(e.target.value)}
                placeholder="جستجو در شماره فاکتور، تأمین‌کننده یا نام کالا..."
                className="w-full h-9 ps-9 pe-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-500"
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <select
                aria-label="فیلتر تأمین‌کننده"
                value={invSupplierFilter}
                onChange={(e) => setInvSupplierFilter(e.target.value)}
                className="h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-700 dark:text-slate-200"
              >
                <option value="all">همه تأمین‌کنندگان</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={String(s.id)}>
                    {s.name}
                  </option>
                ))}
              </select>
              <select
                aria-label="فیلتر وضعیت"
                value={invStatusFilter}
                onChange={(e) => setInvStatusFilter(e.target.value as PurchaseStatus | 'all')}
                className="h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-700 dark:text-slate-200"
              >
                <option value="all">همه وضعیت‌ها</option>
                {PURCHASE_STATUS_ORDER.map((st) => (
                  <option key={st} value={st}>
                    {PURCHASE_STATUS_LABELS[st]}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => {
                  downloadCsvFile(
                    `taraz-purchases-${todayKey}.csv`,
                    generatePurchasesCsv(filteredPurchases, currency, baseCurrency),
                  );
                  onNotify('خروجی CSV فاکتورهای خرید دریافت شد.', 'success');
                }}
                className="h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                خروجی CSV
              </button>
            </div>
          </div>

          {filteredPurchases.length === 0 ? (
            <div className="p-10 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center text-xs text-slate-400">
              فاکتوری با این فیلترها یافت نشد.
            </div>
          ) : (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
              {/* Desktop Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="py-3 px-4 text-start font-semibold">فاکتور</th>
                      <th className="py-3 px-3 text-start font-semibold">تأمین‌کننده</th>
                      <th className="py-3 px-3 text-center font-semibold">تاریخ</th>
                      <th className="py-3 px-3 text-center font-semibold">وضعیت</th>
                      <th className="py-3 px-3 text-end font-semibold">جمع نهایی</th>
                      <th className="py-3 px-3 text-end font-semibold">مانده بدهی</th>
                      <th className="py-3 px-4 text-center font-semibold">عملیات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800 tabular-nums">
                    {filteredPurchases.map((inv) => (
                      <tr key={inv.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="py-3 px-4">
                          <div className="font-bold text-slate-900 dark:text-slate-100">
                            {inv.invoiceNumber || `#${inv.id}`}
                          </div>
                          <div className="text-[11px] text-slate-400">
                            {formatNumber(inv.items.length)} قلم کالا
                          </div>
                        </td>
                        <td className="py-3 px-3 text-slate-700 dark:text-slate-200 font-medium">
                          {inv.supplierName}
                        </td>
                        <td className="py-3 px-3 text-center text-slate-500 dark:text-slate-400 whitespace-nowrap">
                          {formatJalaliShort(inv.purchaseDate)}
                        </td>
                        <td className="py-3 px-3 text-center">
                          <span
                            className={`inline-block px-2 py-0.5 rounded-lg border text-[11px] font-medium whitespace-nowrap ${PURCHASE_STATUS_STYLES[inv.status]}`}
                          >
                            {PURCHASE_STATUS_LABELS[inv.status]}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-end font-bold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                          {formatCurrency(inv.grandTotal, currency, baseCurrency)}
                        </td>
                        <td className="py-3 px-3 text-end font-semibold whitespace-nowrap">
                          <span
                            className={
                              inv.balanceDue > 0 && inv.status === 'confirmed'
                                ? 'text-amber-700 dark:text-amber-400'
                                : 'text-slate-400'
                            }
                          >
                            {formatCurrency(inv.balanceDue, currency, baseCurrency)}
                          </span>
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex items-center justify-center gap-1">
                            <button
                              type="button"
                              onClick={() => setDetailPurchaseId(inv.id)}
                              title="مشاهده جزئیات"
                              className="h-8 w-8 rounded-lg flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                            >
                              <Eye className="h-4 w-4" />
                            </button>
                            {inv.status === 'confirmed' && inv.balanceDue > 0 && (
                              <button
                                type="button"
                                onClick={() => setPaymentModalPurchase(inv)}
                                title="ثبت پرداخت"
                                className="h-8 w-8 rounded-lg flex items-center justify-center text-teal-700 dark:text-teal-400 hover:bg-teal-50 dark:hover:bg-teal-950/40 cursor-pointer"
                              >
                                <CreditCard className="h-4 w-4" />
                              </button>
                            )}
                            {inv.status !== 'cancelled' && (
                              <button
                                type="button"
                                onClick={() => openEditInvoiceForm(inv)}
                                title="ویرایش"
                                className="h-8 w-8 rounded-lg flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                              >
                                <Edit3 className="h-4 w-4" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Mobile Cards */}
              <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
                {filteredPurchases.map((inv) => (
                  <div key={inv.id} className="p-4 space-y-2.5 text-xs tabular-nums">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-bold text-slate-900 dark:text-slate-100">
                          {inv.invoiceNumber || `#${inv.id}`}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {inv.supplierName} · {formatJalaliShort(inv.purchaseDate)}
                        </div>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-lg border text-[11px] font-medium whitespace-nowrap ${PURCHASE_STATUS_STYLES[inv.status]}`}
                      >
                        {PURCHASE_STATUS_LABELS[inv.status]}
                      </span>
                    </div>
                    <div className="flex items-center justify-between pt-1">
                      <span className="text-slate-500 dark:text-slate-400">جمع نهایی:</span>
                      <span className="font-bold text-slate-900 dark:text-slate-100">
                        {formatCurrency(inv.grandTotal, currency, baseCurrency)}
                      </span>
                    </div>
                    {inv.balanceDue > 0 && inv.status === 'confirmed' && (
                      <div className="flex items-center justify-between">
                        <span className="text-amber-700 dark:text-amber-400">مانده بدهی:</span>
                        <span className="font-bold text-amber-700 dark:text-amber-400">
                          {formatCurrency(inv.balanceDue, currency, baseCurrency)}
                        </span>
                      </div>
                    )}
                    <div className="flex items-center gap-2 pt-1.5">
                      <button
                        type="button"
                        onClick={() => setDetailPurchaseId(inv.id)}
                        className="flex-1 h-9 rounded-xl border border-slate-200 dark:border-slate-700 font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                      >
                        جزئیات
                      </button>
                      {inv.status === 'confirmed' && inv.balanceDue > 0 && (
                        <button
                          type="button"
                          onClick={() => setPaymentModalPurchase(inv)}
                          className="flex-1 h-9 rounded-xl bg-teal-700 text-white font-semibold cursor-pointer"
                        >
                          ثبت پرداخت
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* --- SUB-TAB 3: NEW / EDIT PURCHASE INVOICE --- */}
      {subTab === 'new' && (
        <form onSubmit={handleInvoiceSubmit} className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <div className="lg:col-span-2 space-y-4">
            <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                  <FilePlus2 className="h-4 w-4 text-teal-600" />
                  {editingPurchase
                    ? `ویرایش فاکتور خرید ${editingPurchase.invoiceNumber || `#${editingPurchase.id}`}`
                    : 'مشخصات فاکتور خرید جدید'}
                </h3>
                {editingPurchase && (
                  <button
                    type="button"
                    onClick={openNewInvoiceForm}
                    className="text-xs text-slate-500 hover:underline cursor-pointer"
                  >
                    انصراف از ویرایش
                  </button>
                )}
              </div>

              {formError && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
                  {formError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label htmlFor="inv-supplier" className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      تأمین‌کننده *
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingSupplier(null);
                        setSupplierModalOpen(true);
                      }}
                      className="text-[11px] font-medium text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
                    >
                      + تأمین‌کننده جدید
                    </button>
                  </div>
                  <select
                    id="inv-supplier"
                    required
                    value={formSupplierId}
                    onChange={(e) => setFormSupplierId(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-slate-100"
                  >
                    <option value="">انتخاب کنید...</option>
                    {suppliers.map((s) => (
                      <option key={s.id} value={String(s.id)}>
                        {s.name}
                        {!s.isActive ? ' (غیرفعال)' : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="inv-number" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    شماره فاکتور خرید
                  </label>
                  <input
                    id="inv-number"
                    type="text"
                    value={formInvoiceNumber}
                    onChange={(e) => setFormInvoiceNumber(e.target.value)}
                    placeholder="مثال: PO-1405-120"
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-slate-100"
                  />
                </div>

                <div>
                  <label htmlFor="inv-date" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    تاریخ خرید
                  </label>
                  <input
                    id="inv-date"
                    type="date"
                    dir="ltr"
                    value={formDate}
                    onChange={(e) => setFormDate(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-slate-100"
                  />
                </div>

                {!editingPurchase && (
                  <div>
                    <label htmlFor="inv-status" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      وضعیت ثبت
                    </label>
                    <select
                      id="inv-status"
                      value={formStatus}
                      onChange={(e) => setFormStatus(e.target.value as 'draft' | 'confirmed' | 'paid')}
                      className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-slate-100"
                    >
                      <option value="draft">پیش‌نویس (بدون ثبت بدهی/هزینه)</option>
                      <option value="confirmed">ثبت‌شده (محاسبه مانده بدهی)</option>
                      <option value="paid">تسویه‌شده کامل</option>
                    </select>
                  </div>
                )}
              </div>
            </div>

            {/* Items editor with fast WooCommerce product search */}
            <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  اقلام فاکتور خرید
                </h3>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setFormLines((prev) => [...prev, makeEmptyLine(Date.now())])}
                    className="h-8 px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    کالای جدید (غیرمتصل)
                  </button>
                </div>
              </div>

              {/* Fast WooCommerce Product Picker */}
              <div className="relative">
                <Search className="h-4 w-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={productPickerQuery}
                  onFocus={() => setProductPickerOpen(true)}
                  onBlur={() => setTimeout(() => setProductPickerOpen(false), 180)}
                  onChange={(e) => {
                    setProductPickerQuery(e.target.value);
                    setProductPickerOpen(true);
                  }}
                  placeholder="جستجوی سریع از محصولات ووکامرس برای افزودن به فاکتور..."
                  className="w-full h-10 ps-9 pe-3 rounded-xl border border-teal-200 dark:border-teal-800 bg-teal-50/40 dark:bg-teal-950/20 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-500"
                />
                {productPickerOpen && (
                  <div className="absolute z-20 inset-x-0 mt-1 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-lg max-h-60 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                    {pickerProducts.length === 0 ? (
                      <div className="p-3 text-xs text-slate-400 text-center">محصولی یافت نشد.</div>
                    ) : (
                      pickerProducts.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            addProductLineFromWc(p);
                          }}
                          className="w-full px-3.5 py-2.5 text-start hover:bg-teal-50 dark:hover:bg-teal-950/40 flex items-center justify-between gap-2 text-xs cursor-pointer"
                        >
                          <div className="min-w-0">
                            <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                              {p.name}
                            </div>
                            <div className="text-[11px] text-slate-400">
                              کد: {p.sku || '—'} · قیمت فروش فعلی: {formatCurrency(p.price, currency, baseCurrency)}
                            </div>
                          </div>
                          <span className="text-[11px] text-teal-700 dark:text-teal-400 font-semibold shrink-0">
                            + افزودن
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>

              {/* Lines */}
              <div className="space-y-3">
                {formLines.map((ln, idx) => {
                  const previewItem = liveDraftCalc.items.find(
                    (it) => it.productName === ln.productName.trim() && it.wcProductId === ln.wcProductId,
                  );
                  return (
                    <div
                      key={ln.uid}
                      className="p-3.5 rounded-xl bg-slate-50/80 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 space-y-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                          ردیف {formatNumber(idx + 1)} ·{' '}
                          {ln.wcProductId
                            ? `متصل به ووکامرس (#${formatNumber(ln.wcProductId)})`
                            : 'کالای جدید (هنوز در ووکامرس نیست)'}
                        </span>
                        {formLines.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setFormLines((prev) => prev.filter((x) => x.uid !== ln.uid))}
                            aria-label="حذف ردیف"
                            className="h-7 w-7 rounded-lg flex items-center justify-center text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                        <div className="sm:col-span-5">
                          <label className="block text-[11px] text-slate-500 mb-1">نام کالا *</label>
                          <input
                            type="text"
                            value={ln.productName}
                            onChange={(e) =>
                              setFormLines((prev) =>
                                prev.map((x) => (x.uid === ln.uid ? { ...x, productName: e.target.value } : x)),
                              )
                            }
                            placeholder="نام محصول"
                            className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <label className="block text-[11px] text-slate-500 mb-1">تعداد *</label>
                          <input
                            type="number"
                            min="0.001"
                            step="any"
                            dir="ltr"
                            value={ln.quantity}
                            onChange={(e) =>
                              setFormLines((prev) =>
                                prev.map((x) => (x.uid === ln.uid ? { ...x, quantity: e.target.value } : x)),
                              )
                            }
                            className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs tabular-nums"
                          />
                        </div>
                        <div className="sm:col-span-3">
                          <label className="block text-[11px] text-slate-500 mb-1">قیمت خرید واحد ({unitLabel}) *</label>
                          <input
                            type="number"
                            min="0"
                            step="1"
                            dir="ltr"
                            value={ln.unitPrice}
                            onChange={(e) =>
                              setFormLines((prev) =>
                                prev.map((x) => (x.uid === ln.uid ? { ...x, unitPrice: e.target.value } : x)),
                              )
                            }
                            placeholder="0"
                            className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs tabular-nums"
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <label className="block text-[11px] text-slate-500 mb-1">تخفیف ردیف</label>
                          <input
                            type="number"
                            min="0"
                            step="1"
                            dir="ltr"
                            value={ln.discountAmount}
                            onChange={(e) =>
                              setFormLines((prev) =>
                                prev.map((x) => (x.uid === ln.uid ? { ...x, discountAmount: e.target.value } : x)),
                              )
                            }
                            className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs tabular-nums"
                          />
                        </div>
                      </div>

                      {previewItem && previewItem.quantity > 0 && (
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-600 dark:text-slate-300 tabular-nums pt-1 border-t border-slate-200/70 dark:border-slate-700/70">
                          <span>
                            جمع خالص ردیف: <strong>{formatCurrency(previewItem.lineTotal, currency, baseCurrency)}</strong>
                          </span>
                          <span>
                            سهم حمل و جانبی:{' '}
                            <strong>
                              {formatCurrency(
                                previewItem.allocatedShipping + previewItem.allocatedOtherCosts,
                                currency,
                                baseCurrency,
                              )}
                            </strong>
                          </span>
                          <span className="text-teal-700 dark:text-teal-400">
                            بهای تمام‌شده واحد:{' '}
                            <strong>{formatCurrency(previewItem.landedUnitCost, currency, baseCurrency)}</strong>
                          </span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Extra costs & notes */}
            <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                تخفیف فاکتور، هزینه‌های جانبی و توضیحات
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label htmlFor="inv-disc" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    تخفیف کل فاکتور ({unitLabel})
                  </label>
                  <input
                    id="inv-disc"
                    type="number"
                    min="0"
                    dir="ltr"
                    value={formInvDiscount}
                    onChange={(e) => setFormInvDiscount(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="inv-ship" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    هزینه حمل‌ونقل ({unitLabel})
                  </label>
                  <input
                    id="inv-ship"
                    type="number"
                    min="0"
                    dir="ltr"
                    value={formShipping}
                    onChange={(e) => setFormShipping(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="inv-other" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    سایر هزینه‌های جانبی ({unitLabel})
                  </label>
                  <input
                    id="inv-other"
                    type="number"
                    min="0"
                    dir="ltr"
                    value={formOtherCosts}
                    onChange={(e) => setFormOtherCosts(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs tabular-nums"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="inv-notes" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  توضیحات فاکتور
                </label>
                <textarea
                  id="inv-notes"
                  rows={2}
                  value={formNotes}
                  onChange={(e) => setFormNotes(e.target.value)}
                  placeholder="جزئیات تحویل، باربری، یا شرایط تسویه..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                />
              </div>
            </div>
          </div>

          {/* Summary sidebar */}
          <div className="space-y-4">
            <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4 lg:sticky lg:top-20">
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">خلاصه مالی فاکتور</h3>
              <div className="space-y-2.5 text-xs tabular-nums">
                <div className="flex justify-between">
                  <span className="text-slate-500">جمع کالاها</span>
                  <span className="font-medium text-slate-900 dark:text-slate-100">
                    {formatCurrency(liveDraftCalc.subtotal, currency, baseCurrency)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">مجموع تخفیف</span>
                  <span className="font-medium text-rose-600 dark:text-rose-400">
                    − {formatCurrency(liveDraftCalc.discountTotal, currency, baseCurrency)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">حمل‌ونقل و جانبی</span>
                  <span className="font-medium text-slate-900 dark:text-slate-100">
                    + {formatCurrency(liveDraftCalc.shippingCost + liveDraftCalc.otherCosts, currency, baseCurrency)}
                  </span>
                </div>
                <div className="pt-2.5 border-t border-slate-200 dark:border-slate-700 flex justify-between text-sm font-bold">
                  <span className="text-slate-900 dark:text-slate-100">مبلغ نهایی</span>
                  <span className="text-teal-700 dark:text-teal-400">
                    {formatCurrency(liveDraftCalc.grandTotal, currency, baseCurrency)}
                  </span>
                </div>
              </div>

              {!editingPurchase && formStatus !== 'draft' && (
                <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-3">
                  <div>
                    <label htmlFor="inv-paid" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      مبلغ پرداخت‌شده اولیه ({unitLabel})
                    </label>
                    <input
                      id="inv-paid"
                      type="number"
                      min="0"
                      dir="ltr"
                      disabled={formStatus === 'paid'}
                      value={
                        formStatus === 'paid'
                          ? baseToDisplayAmount(liveDraftCalc.grandTotal, currency, baseCurrency)
                          : formInitialPaid
                      }
                      onChange={(e) => setFormInitialPaid(e.target.value)}
                      className="w-full h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs tabular-nums disabled:opacity-60"
                    />
                  </div>
                  {liveDraftCalc.initialPaidBase > 0 && (
                    <>
                      <select
                        aria-label="روش پرداخت اولیه"
                        value={formPaymentMethod}
                        onChange={(e) => setFormPaymentMethod(e.target.value as SupplierPaymentMethod)}
                        className="w-full h-9 px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                      >
                        {SUPPLIER_PAYMENT_METHODS.map((m) => (
                          <option key={m} value={m}>
                            {SUPPLIER_PAYMENT_METHOD_LABELS[m]}
                          </option>
                        ))}
                      </select>
                      <input
                        type="text"
                        dir="ltr"
                        value={formPaymentRef}
                        onChange={(e) => setFormPaymentRef(e.target.value)}
                        placeholder="کد پیگیری پرداخت (اختیاری)"
                        className="w-full h-9 px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                      />
                    </>
                  )}
                  <div className="flex justify-between text-xs font-semibold tabular-nums">
                    <span className="text-amber-700 dark:text-amber-400">مانده بدهی فاکتور:</span>
                    <span className="text-amber-700 dark:text-amber-400">
                      {formatCurrency(liveDraftCalc.balanceDue, currency, baseCurrency)}
                    </span>
                  </div>
                </div>
              )}

              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed flex items-start gap-1.5">
                <Info className="h-3.5 w-3.5 shrink-0 mt-0.5 text-teal-600" />
                <span>
                  ثبت این فاکتور هیچ تغییری در قیمت فروش یا موجودی محصولات ووکامرس ایجاد نمی‌کند و با همگام‌سازی اکالا تداخل ندارد.
                </span>
              </div>

              <button
                type="submit"
                disabled={saving}
                className="w-full h-11 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 text-white text-xs font-bold disabled:opacity-60 cursor-pointer"
              >
                {saving
                  ? 'در حال ذخیره...'
                  : editingPurchase
                    ? 'ذخیره اصلاحات فاکتور'
                    : 'ثبت نهایی فاکتور خرید'}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* --- SUB-TAB 4: SUPPLIERS --- */}
      {subTab === 'suppliers' && (
        <div className="space-y-4">
          <div className="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="h-4 w-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={supSearch}
                onChange={(e) => setSupSearch(e.target.value)}
                placeholder="جستجوی نام شرکت، رابط یا تلفن..."
                className="w-full h-9 ps-9 pe-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800 text-xs"
              />
            </div>
            <select
              aria-label="وضعیت تأمین‌کننده"
              value={supActiveOnly}
              onChange={(e) => setSupActiveOnly(e.target.value as 'all' | 'active' | 'inactive')}
              className="h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
            >
              <option value="all">همه وضعیت‌ها</option>
              <option value="active">فقط فعال</option>
              <option value="inactive">غیرفعال</option>
            </select>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {filteredSuppliers.map((sup) => (
              <div
                key={sup.id}
                className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">{sup.name}</h3>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-medium border ${
                          sup.isActive
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-slate-100 text-slate-600 border-slate-200'
                        }`}
                      >
                        {sup.isActive ? 'فعال' : 'غیرفعال'}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {sup.contactName || 'بدون نام رابط'}
                      {sup.phone ? ` · ${sup.phone}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => void handleOpenSupplierHistory(sup)}
                      title="تاریخچه"
                      className="h-8 w-8 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <History className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingSupplier(sup);
                        setSupplierModalOpen(true);
                      }}
                      title="ویرایش"
                      className="h-8 w-8 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <Edit3 className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2 text-xs bg-slate-50 dark:bg-slate-800/60 p-2.5 rounded-xl tabular-nums">
                  <div>
                    <span className="text-[10px] text-slate-400 block">کل خرید ({formatNumber(sup.invoiceCount)})</span>
                    <span className="font-bold text-slate-900 dark:text-slate-100">
                      {formatCurrency(sup.totalPurchased, currency, baseCurrency)}
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-400 block">پرداخت‌شده</span>
                    <span className="font-bold text-emerald-700 dark:text-emerald-400">
                      {formatCurrency(sup.totalPaid, currency, baseCurrency)}
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-400 block">مانده بدهی</span>
                    <span className="font-bold text-amber-700 dark:text-amber-400">
                      {formatCurrency(sup.totalBalanceDue, currency, baseCurrency)}
                    </span>
                  </div>
                </div>

                <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                  <span className="truncate max-w-[70%]">{sup.address || sup.notes || '—'}</span>
                  <button
                    type="button"
                    onClick={() => {
                      setInvSupplierFilter(String(sup.id));
                      setSubTab('invoices');
                    }}
                    className="font-semibold text-teal-700 dark:text-teal-400 hover:underline shrink-0 cursor-pointer"
                  >
                    سوابق خرید
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* --- SUB-TAB 5: DEBTS & PAYMENTS --- */}
      {subTab === 'payments' && (
        <div className="space-y-5">
          <div className="p-3.5 rounded-2xl bg-teal-50/75 dark:bg-teal-950/35 border border-teal-200 dark:border-teal-800 flex items-start gap-2.5 text-xs text-teal-900 dark:text-teal-200">
            <Info className="h-4 w-4 shrink-0 mt-0.5 text-teal-700 dark:text-teal-400" />
            <span>
              پرداخت‌های ثبت‌شده به تأمین‌کنندگان فقط مانده حساب و بدهی را تسویه می‌کنند و به‌صورت مجزا از هزینه‌های عملیاتی و سود/زیان دوره نگهداری می‌شوند تا دوباره‌شماری مالی رخ ندهد.
            </span>
          </div>

          {/* Unsettled invoices */}
          <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              فاکتورهای تسویه‌نشده ({formatNumber(unsettledPurchases.length)})
            </h3>
            {unsettledPurchases.length === 0 ? (
              <p className="text-xs text-slate-400 py-5 text-center">همه فاکتورهای قطعی تسویه شده‌اند.</p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {unsettledPurchases.map((inv) => (
                  <div
                    key={inv.id}
                    className="py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 text-xs tabular-nums"
                  >
                    <div>
                      <div className="font-bold text-slate-900 dark:text-slate-100">
                        {inv.invoiceNumber || `#${inv.id}`} — {inv.supplierName}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        کل فاکتور: {formatCurrency(inv.grandTotal, currency, baseCurrency)} · پرداخت‌شده:{' '}
                        {formatCurrency(inv.paidAmount, currency, baseCurrency)}
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="font-bold text-amber-700 dark:text-amber-400">
                        مانده: {formatCurrency(inv.balanceDue, currency, baseCurrency)}
                      </span>
                      <button
                        type="button"
                        onClick={() => setPaymentModalPurchase(inv)}
                        className="h-9 px-3.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                      >
                        <CreditCard className="h-3.5 w-3.5" />
                        ثبت پرداخت
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Complete payments ledger */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                دفتر پرداخت‌های تأمین‌کنندگان ({formatNumber(activePayments.length)})
              </h3>
            </div>
            {activePayments.length === 0 ? (
              <p className="text-xs text-slate-400 py-8 text-center">پرداختی ثبت نشده است.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300">
                    <tr>
                      <th className="py-2.5 px-4 text-start font-semibold">تأمین‌کننده / فاکتور</th>
                      <th className="py-2.5 px-3 text-center font-semibold">تاریخ</th>
                      <th className="py-2.5 px-3 text-center font-semibold">روش</th>
                      <th className="py-2.5 px-3 text-start font-semibold">کد پیگیری</th>
                      <th className="py-2.5 px-3 text-end font-semibold">مبلغ</th>
                      {isOwner && <th className="py-2.5 px-3 text-center font-semibold">حذف</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800 tabular-nums">
                    {activePayments.map((pm) => (
                      <tr key={pm.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40">
                        <td className="py-2.5 px-4">
                          <div className="font-semibold text-slate-900 dark:text-slate-100">
                            {pm.supplierName}
                          </div>
                          <div className="text-[11px] text-slate-400">
                            فاکتور {pm.invoiceNumber || `#${pm.purchaseId}`}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-center text-slate-500 whitespace-nowrap">
                          {formatJalaliShort(pm.paymentDate)}
                        </td>
                        <td className="py-2.5 px-3 text-center whitespace-nowrap">
                          {SUPPLIER_PAYMENT_METHOD_LABELS[pm.paymentMethod]}
                        </td>
                        <td className="py-2.5 px-3 text-slate-500" dir="ltr">
                          {pm.referenceCode || '—'}
                        </td>
                        <td className="py-2.5 px-3 text-end font-bold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                          {formatCurrency(pm.amount, currency, baseCurrency)}
                        </td>
                        {isOwner && (
                          <td className="py-2.5 px-3 text-center">
                            <button
                              type="button"
                              onClick={() => void onDeletePayment(pm)}
                              aria-label="حذف پرداخت"
                              className="h-8 w-8 rounded-lg inline-flex items-center justify-center text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* --- SUB-TAB 6: REPORTS & PRICE COMPARISON --- */}
      {subTab === 'reports' && (
        <div className="space-y-5">
          {/* Date filter */}
          <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-wrap items-end justify-between gap-3">
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label htmlFor="rep-from" className="block text-[11px] font-medium text-slate-500 mb-1">
                  از تاریخ
                </label>
                <input
                  id="rep-from"
                  type="date"
                  dir="ltr"
                  value={reportFrom}
                  onChange={(e) => setReportFrom(e.target.value)}
                  className="h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                />
              </div>
              <div>
                <label htmlFor="rep-to" className="block text-[11px] font-medium text-slate-500 mb-1">
                  تا تاریخ
                </label>
                <input
                  id="rep-to"
                  type="date"
                  dir="ltr"
                  value={reportTo}
                  onChange={(e) => setReportTo(e.target.value)}
                  className="h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                />
              </div>
              {(reportFrom || reportTo) && (
                <button
                  type="button"
                  onClick={() => {
                    setReportFrom('');
                    setReportTo('');
                  }}
                  className="h-9 px-3 rounded-xl text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  پاک‌کردن بازه
                </button>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  downloadCsvFile(
                    `taraz-supplier-debts-${todayKey}.csv`,
                    generateSupplierDebtCsv(supplierDebts, currency, baseCurrency),
                  );
                  onNotify('گزارش خرید و بدهی تأمین‌کنندگان ذخیره شد.', 'success');
                }}
                className="h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium flex items-center gap-1.5 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <Download className="h-3.5 w-3.5" />
                CSV تأمین‌کنندگان
              </button>
              <button
                type="button"
                onClick={() => {
                  downloadCsvFile(
                    `taraz-product-costs-${todayKey}.csv`,
                    generateProductCostReportCsv(productSummaries, currency, baseCurrency),
                  );
                  onNotify('گزارش بهای تمام‌شده کالاها ذخیره شد.', 'success');
                }}
                className="h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium flex items-center gap-1.5 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <Download className="h-3.5 w-3.5" />
                CSV تغییر قیمت کالاها
              </button>
            </div>
          </div>

          {/* Range totals */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs tabular-nums">
            <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <span className="text-slate-500 block">مجموع خرید در بازه</span>
              <span className="text-base font-bold text-slate-900 dark:text-slate-100 mt-1 block">
                {formatCurrency(reportSummary.totalPurchases, currency, baseCurrency)}
              </span>
            </div>
            <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <span className="text-slate-500 block">کل تخفیف دریافتی</span>
              <span className="text-base font-bold text-emerald-700 dark:text-emerald-400 mt-1 block">
                {formatCurrency(reportSummary.totalDiscounts, currency, baseCurrency)}
              </span>
            </div>
            <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <span className="text-slate-500 block">مجموع حمل و جانبی</span>
              <span className="text-base font-bold text-slate-900 dark:text-slate-100 mt-1 block">
                {formatCurrency(reportSummary.totalShippingCosts + reportSummary.totalOtherCosts, currency, baseCurrency)}
              </span>
            </div>
            <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <span className="text-slate-500 block">مانده بدهی بازه</span>
              <span className="text-base font-bold text-amber-700 dark:text-amber-400 mt-1 block">
                {formatCurrency(reportSummary.totalBalanceDue, currency, baseCurrency)}
              </span>
            </div>
          </div>

          {/* Purchases by Supplier */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                خرید به تفکیک تأمین‌کننده
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300">
                  <tr>
                    <th className="py-2.5 px-4 text-start font-semibold">تأمین‌کننده</th>
                    <th className="py-2.5 px-3 text-center font-semibold">فاکتورها</th>
                    <th className="py-2.5 px-3 text-end font-semibold">مجموع خرید</th>
                    <th className="py-2.5 px-3 text-end font-semibold">پرداخت‌شده</th>
                    <th className="py-2.5 px-4 text-end font-semibold">مانده بدهی</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 tabular-nums">
                  {supplierDebts.map((r) => (
                    <tr key={r.supplierId}>
                      <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-slate-100">
                        {r.supplierName}
                      </td>
                      <td className="py-2.5 px-3 text-center">{formatNumber(r.invoiceCount)}</td>
                      <td className="py-2.5 px-3 text-end font-semibold">
                        {formatCurrency(r.totalPurchased, currency, baseCurrency)}
                      </td>
                      <td className="py-2.5 px-3 text-end text-emerald-700 dark:text-emerald-400">
                        {formatCurrency(r.totalPaid, currency, baseCurrency)}
                      </td>
                      <td className="py-2.5 px-4 text-end font-bold text-amber-700 dark:text-amber-400">
                        {formatCurrency(r.totalBalanceDue, currency, baseCurrency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Product Landed Cost & Price Change Comparison */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2">
              <TrendingUp className="h-4 w-4 text-teal-600" />
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                مقایسه آخرین قیمت خرید و تغییرات بهای تمام‌شده کالاها
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300">
                  <tr>
                    <th className="py-2.5 px-4 text-start font-semibold">کالا</th>
                    <th className="py-2.5 px-2 text-center font-semibold">تعداد کل</th>
                    <th className="py-2.5 px-3 text-end font-semibold">خرید قبلی</th>
                    <th className="py-2.5 px-3 text-end font-semibold">آخرین بهای تمام‌شده</th>
                    <th className="py-2.5 px-3 text-center font-semibold">تغییر قیمت</th>
                    <th className="py-2.5 px-4 text-end font-semibold">میانگین بها</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 tabular-nums">
                  {productSummaries.map((ps) => (
                    <tr key={ps.key} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40">
                      <td className="py-2.5 px-4">
                        <div className="font-medium text-slate-900 dark:text-slate-100">
                          {ps.productName}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {ps.lastSupplierName} · {formatJalaliShort(ps.lastPurchaseDate)}
                        </div>
                      </td>
                      <td className="py-2.5 px-2 text-center">{formatNumber(ps.totalQuantity)}</td>
                      <td className="py-2.5 px-3 text-end text-slate-500">
                        {ps.previousLandedCost !== null
                          ? formatCurrency(ps.previousLandedCost, currency, baseCurrency)
                          : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-end font-bold text-teal-800 dark:text-teal-300">
                        {formatCurrency(ps.latestLandedCost, currency, baseCurrency)}
                      </td>
                      <td className="py-2.5 px-3 text-center">
                        {ps.priceChangePct === null ? (
                          <span className="text-slate-400">تک‌فاکتور</span>
                        ) : ps.priceChangePct > 0 ? (
                          <span className="inline-flex items-center gap-0.5 text-rose-600 dark:text-rose-400 font-semibold">
                            <ArrowUpRight className="h-3.5 w-3.5" />
                            {toPersianDigits(ps.priceChangePct)}٪
                          </span>
                        ) : ps.priceChangePct < 0 ? (
                          <span className="inline-flex items-center gap-0.5 text-emerald-600 dark:text-emerald-400 font-semibold">
                            <ArrowDownRight className="h-3.5 w-3.5" />
                            {toPersianDigits(Math.abs(ps.priceChangePct))}٪
                          </span>
                        ) : (
                          <span className="text-slate-500">بدون تغییر</span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-end text-slate-700 dark:text-slate-300">
                        {formatCurrency(ps.avgLandedCost, currency, baseCurrency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Modals */}
      <SupplierModal
        open={supplierModalOpen}
        editing={editingSupplier}
        saving={saving}
        onClose={() => setSupplierModalOpen(false)}
        onSubmit={onSaveSupplier}
      />
      <SupplierPaymentModal
        open={paymentModalPurchase !== null}
        purchase={paymentModalPurchase}
        defaultDate={todayKey}
        currency={currency}
        baseCurrency={baseCurrency}
        saving={saving}
        onClose={() => setPaymentModalPurchase(null)}
        onSubmit={onCreatePayment}
      />
      <PurchaseDetailModal
        open={detailPurchase !== null}
        purchase={detailPurchase}
        payments={payments}
        currency={currency}
        baseCurrency={baseCurrency}
        isOwner={isOwner}
        onClose={() => setDetailPurchaseId(null)}
        onEdit={openEditInvoiceForm}
        onAddPayment={(inv) => setPaymentModalPurchase(inv)}
        onDeletePayment={onDeletePayment}
        onChangeStatus={async (inv, next) => {
          await onChangePurchaseStatus(inv, next);
        }}
        onViewHistory={(inv) => void handleOpenPurchaseHistory(inv)}
        isReceived={detailPurchase ? receivedPurchaseIds?.has(detailPurchase.id) ?? false : false}
        onReceiveToWarehouse={onReceivePurchaseToWarehouse}
      />
      <ProcurementHistoryModal
        open={historyModal.open}
        title={historyModal.title}
        loading={historyModal.loading}
        entries={historyModal.entries}
        onClose={() => setHistoryModal((prev) => ({ ...prev, open: false }))}
      />
    </div>
  );
}
