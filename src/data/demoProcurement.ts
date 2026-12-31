import type {
  FinanceHistoryEntry,
  PurchaseInvoice,
  PurchaseItemInput,
  Supplier,
  SupplierPayment,
} from '../types';
import { getLocalDayKey } from '../utils/analytics';
import { calculatePurchaseInvoiceTotals, enrichSuppliersWithStats } from '../utils/procurement';

function daysAgoKey(daysAgo: number): string {
  const dt = new Date();
  dt.setDate(dt.getDate() - daysAgo);
  return getLocalDayKey(dt);
}

export interface DemoProcurementDataset {
  suppliers: Supplier[];
  purchases: PurchaseInvoice[];
  payments: SupplierPayment[];
  historyByPurchase: Record<number, FinanceHistoryEntry[]>;
  historyBySupplier: Record<number, FinanceHistoryEntry[]>;
}

function makeInvoice(params: {
  id: number;
  supplierId: number;
  supplierName: string;
  invoiceNumber: string;
  daysAgo: number;
  status: PurchaseInvoice['status'];
  items: PurchaseItemInput[];
  invoiceDiscount?: number;
  shippingCost?: number;
  otherCosts?: number;
  paidAmount: number;
  notes: string;
  linkedExpenseId?: number | null;
  createdBy?: number;
  createdByName?: string;
}): PurchaseInvoice {
  const calc = calculatePurchaseInvoiceTotals(
    params.items,
    params.invoiceDiscount ?? 0,
    params.shippingCost ?? 0,
    params.otherCosts ?? 0,
    params.id,
  );
  const purchaseDate = daysAgoKey(params.daysAgo);
  const nowIso = new Date().toISOString();
  const paidAmount = Math.min(params.paidAmount, calc.grandTotal);
  const balanceDue = Math.max(0, calc.grandTotal - paidAmount);

  return {
    id: params.id,
    supplierId: params.supplierId,
    supplierName: params.supplierName,
    invoiceNumber: params.invoiceNumber,
    purchaseDate,
    status: params.status,
    subtotal: calc.subtotal,
    discountTotal: calc.discountTotal,
    shippingCost: calc.shippingCost,
    otherCosts: calc.otherCosts,
    grandTotal: calc.grandTotal,
    paidAmount,
    balanceDue,
    currency: 'IRT',
    notes: params.notes,
    linkedExpenseId: params.linkedExpenseId ?? null,
    deletedAt: null,
    version: 1,
    createdBy: params.createdBy ?? 1,
    createdByName: params.createdByName ?? 'احمد پوررستمی',
    items: calc.items,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

/**
 * Realistic procurement dataset linked directly to DEMO_PRODUCTS (IDs 101..110).
 * Includes multiple suppliers, price changes across invoices for comparison,
 * a custom non-WooCommerce item, draft/confirmed/paid/cancelled statuses, and partial payments.
 */
export function buildDemoProcurementDataset(): DemoProcurementDataset {
  const nowIso = new Date().toISOString();

  const rawSuppliers: Supplier[] = [
    {
      id: 1,
      name: 'پخش قهوه و تجهیزات سپهر',
      contactName: 'مهراد رضایی',
      phone: '02188441230',
      address: 'تهران، خیابان سهروردی شمالی، پلاک ۱۸۲',
      notes: 'تأمین‌کننده اصلی اسپرسوساز و لوازم باریستا، تسویه در ۲ قسط',
      isActive: true,
      version: 1,
      invoiceCount: 0,
      totalPurchased: 0,
      totalPaid: 0,
      totalBalanceDue: 0,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 2,
      name: 'بازرگانی دیجیتال آوا',
      contactName: 'نیلوفر شریفی',
      phone: '02166709145',
      address: 'تهران، خیابان جمهوری، مجتمع علاءالدین طبقه ۴',
      notes: 'تجهیزات صوتی، هدفون و کابل‌های شارژ سریع با گارانتی',
      isActive: true,
      version: 1,
      invoiceCount: 0,
      totalPurchased: 0,
      totalPaid: 0,
      totalBalanceDue: 0,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 3,
      name: 'تولیدی چرم و اکسسوری آرتا',
      contactName: 'کاوه نادری',
      phone: '02155814320',
      address: 'تهران، میدان فردوسی، کوچه چرم‌سازان، واحد ۷',
      notes: 'کیف دوشی و کیف پول چرم طبیعی — امکان سفارشی‌سازی',
      isActive: true,
      version: 1,
      invoiceCount: 0,
      totalPurchased: 0,
      totalPaid: 0,
      totalBalanceDue: 0,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 4,
      name: 'کارگاه سرامیک و دکوراتیو نقش',
      contactName: 'هانیه فرهادی',
      phone: '03136241180',
      address: 'اصفهان، خیابان جلفا، کارگاه شماره ۱۲',
      notes: 'ست ماگ سرامیکی دست‌ساز و سینی سنگی اسلیت',
      isActive: false,
      version: 1,
      invoiceCount: 0,
      totalPurchased: 0,
      totalPaid: 0,
      totalBalanceDue: 0,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  ];

  const inv1 = makeInvoice({
    id: 1001,
    supplierId: 1,
    supplierName: 'پخش قهوه و تجهیزات سپهر',
    invoiceNumber: 'PO-1405-101',
    daysAgo: 28,
    status: 'paid',
    items: [
      { wcProductId: 101, productName: 'اسپرسوساز نیمه‌صنعتی نوا مدل ۲۳۰', sku: 'COF-ESP-230', quantity: 4, unitPrice: 5_200_000 },
      { wcProductId: 105, productName: 'آسیاب قهوه دستی برنجی دقیق', sku: 'COF-GRD-08', quantity: 6, unitPrice: 1_080_000 },
      { wcProductId: 108, productName: 'ترازو دیجیتال باریستا با تایمر', sku: 'COF-SCL-03', quantity: 5, unitPrice: 740_000 },
    ],
    invoiceDiscount: 400_000,
    shippingCost: 650_000,
    otherCosts: 150_000,
    paidAmount: 999_999_999,
    notes: 'خرید سری اول فصل پاییز — تسویه کامل بانکی',
    linkedExpenseId: 901,
  });

  const inv2 = makeInvoice({
    id: 1002,
    supplierId: 1,
    supplierName: 'پخش قهوه و تجهیزات سپهر',
    invoiceNumber: 'PO-1405-114',
    daysAgo: 6,
    status: 'confirmed',
    items: [
      { wcProductId: 101, productName: 'اسپرسوساز نیمه‌صنعتی نوا مدل ۲۳۰', sku: 'COF-ESP-230', quantity: 3, unitPrice: 5_550_000, discountAmount: 200_000 },
      { wcProductId: 105, productName: 'آسیاب قهوه دستی برنجی دقیق', sku: 'COF-GRD-08', quantity: 8, unitPrice: 1_140_000 },
      { wcProductId: null, productName: 'پیمانه قهوه استیل ضدزنگ (کالای جدید)', sku: 'NEW-SCP-01', quantity: 20, unitPrice: 145_000 },
    ],
    shippingCost: 780_000,
    otherCosts: 120_000,
    paidAmount: 15_000_000,
    notes: 'افزایش نرخ ارزی روی اسپرسوساز و آسیاب — قسط دوم مانده است',
    linkedExpenseId: 902,
  });

  const inv3 = makeInvoice({
    id: 1003,
    supplierId: 2,
    supplierName: 'بازرگانی دیجیتال آوا',
    invoiceNumber: 'AVA-882',
    daysAgo: 12,
    status: 'confirmed',
    items: [
      { wcProductId: 102, productName: 'هدفون بی‌سیم روگوشی استودیو سری ۵', sku: 'AUD-WH-500', quantity: 5, unitPrice: 3_250_000 },
      { wcProductId: 106, productName: 'اسپیکر بلوتوثی پرتابل ضدآب', sku: 'AUD-SPK-12', quantity: 6, unitPrice: 1_580_000 },
      { wcProductId: 109, productName: 'کابل شارژ سریع بافته شده تایپ‌سی', sku: 'AUD-CBL-20', quantity: 30, unitPrice: 165_000 },
    ],
    invoiceDiscount: 500_000,
    shippingCost: 420_000,
    otherCosts: 80_000,
    paidAmount: 18_000_000,
    notes: 'پرداخت اولیه ۱۸ میلیون تومان؛ مابقی سررسید ۱۵ روزه',
    linkedExpenseId: 903,
  });

  const inv4 = makeInvoice({
    id: 1004,
    supplierId: 3,
    supplierName: 'تولیدی چرم و اکسسوری آرتا',
    invoiceNumber: 'ARTA-409',
    daysAgo: 4,
    status: 'paid',
    items: [
      { wcProductId: 103, productName: 'کیف دوشی چرم طبیعی لپ‌تاپ ۱۵ اینچ', sku: 'BAG-LTH-15', quantity: 6, unitPrice: 2_320_000 },
      { wcProductId: 107, productName: 'کیف پول جیبی چرم گاوی دوخته شده', sku: 'BAG-WLT-04', quantity: 15, unitPrice: 495_000 },
    ],
    shippingCost: 290_000,
    otherCosts: 60_000,
    paidAmount: 999_999_999,
    notes: 'تحویل کامل در انبار مرکزی',
    linkedExpenseId: 904,
  });

  const inv5 = makeInvoice({
    id: 1005,
    supplierId: 4,
    supplierName: 'کارگاه سرامیک و دکوراتیو نقش',
    invoiceNumber: 'NQS-210',
    daysAgo: 1,
    status: 'draft',
    items: [
      { wcProductId: 104, productName: 'ست دو عددی ماگ سرامیکی دست‌ساز مات', sku: 'HOM-MUG-02', quantity: 12, unitPrice: 380_000 },
      { wcProductId: 110, productName: 'سینی پذیرایی سنگی اسلیت', sku: 'HOM-TRY-07', quantity: 8, unitPrice: 440_000 },
    ],
    shippingCost: 350_000,
    paidAmount: 0,
    notes: 'پیش‌فاکتور جهت بررسی نهایی هزینه باربری از اصفهان',
  });

  const inv6 = makeInvoice({
    id: 1006,
    supplierId: 2,
    supplierName: 'بازرگانی دیجیتال آوا',
    invoiceNumber: 'AVA-841',
    daysAgo: 21,
    status: 'cancelled',
    items: [
      { wcProductId: 102, productName: 'هدفون بی‌سیم روگوشی استودیو سری ۵', sku: 'AUD-WH-500', quantity: 3, unitPrice: 3_400_000 },
    ],
    paidAmount: 0,
    notes: 'به دلیل اختلاف قیمت با پیش‌فاکتور لغو و با فاکتور AVA-882 جایگزین شد',
  });

  const purchases = [inv2, inv4, inv3, inv1, inv5, inv6];

  const payments: SupplierPayment[] = [
    {
      id: 3001,
      purchaseId: inv1.id,
      supplierId: inv1.supplierId,
      supplierName: inv1.supplierName,
      invoiceNumber: inv1.invoiceNumber,
      amount: inv1.grandTotal,
      paymentDate: daysAgoKey(27),
      paymentMethod: 'bank_transfer',
      referenceCode: 'SAT-910248',
      notes: 'تسویه کامل فاکتور PO-1405-101',
      deletedAt: null,
      version: 1,
      createdBy: 1,
      createdByName: 'احمد پوررستمی',
      createdAt: nowIso,
    },
    {
      id: 3002,
      purchaseId: inv2.id,
      supplierId: inv2.supplierId,
      supplierName: inv2.supplierName,
      invoiceNumber: inv2.invoiceNumber,
      amount: 15_000_000,
      paymentDate: daysAgoKey(6),
      paymentMethod: 'bank_transfer',
      referenceCode: 'PAYA-440912',
      notes: 'پیش‌پرداخت قسط اول فاکتور PO-1405-114',
      deletedAt: null,
      version: 1,
      createdBy: 1,
      createdByName: 'احمد پوررستمی',
      createdAt: nowIso,
    },
    {
      id: 3003,
      purchaseId: inv3.id,
      supplierId: inv3.supplierId,
      supplierName: inv3.supplierName,
      invoiceNumber: inv3.invoiceNumber,
      amount: 10_000_000,
      paymentDate: daysAgoKey(12),
      paymentMethod: 'card_to_card',
      referenceCode: 'CRT-781234',
      notes: 'قسط اول بازرگانی دیجیتال آوا',
      deletedAt: null,
      version: 1,
      createdBy: 1,
      createdByName: 'احمد پوررستمی',
      createdAt: nowIso,
    },
    {
      id: 3004,
      purchaseId: inv3.id,
      supplierId: inv3.supplierId,
      supplierName: inv3.supplierName,
      invoiceNumber: inv3.invoiceNumber,
      amount: 8_000_000,
      paymentDate: daysAgoKey(5),
      paymentMethod: 'bank_transfer',
      referenceCode: 'PAYA-819044',
      notes: 'قسط دوم بازرگانی دیجیتال آوا',
      deletedAt: null,
      version: 1,
      createdBy: 1,
      createdByName: 'احمد پوررستمی',
      createdAt: nowIso,
    },
    {
      id: 3005,
      purchaseId: inv4.id,
      supplierId: inv4.supplierId,
      supplierName: inv4.supplierName,
      invoiceNumber: inv4.invoiceNumber,
      amount: inv4.grandTotal,
      paymentDate: daysAgoKey(4),
      paymentMethod: 'pos',
      referenceCode: 'POS-330199',
      notes: 'پرداخت کامل در محل کارگاه',
      deletedAt: null,
      version: 1,
      createdBy: 1,
      createdByName: 'احمد پوررستمی',
      createdAt: nowIso,
    },
  ];

  const suppliers = enrichSuppliersWithStats(rawSuppliers, purchases);

  const historyByPurchase: Record<number, FinanceHistoryEntry[]> = {};
  for (const p of purchases) {
    historyByPurchase[p.id] = [
      {
        id: p.id * 10,
        eventType: 'procurement_purchase_created',
        severity: 'info',
        actorId: p.createdBy,
        actorName: p.createdByName,
        entityType: 'purchase',
        entityId: String(p.id),
        message: `فاکتور خرید ${p.invoiceNumber} برای «${p.supplierName}» ثبت شد.`,
        context: { grandTotal: p.grandTotal, status: p.status },
        createdAt: p.createdAt,
      },
    ];
  }

  const historyBySupplier: Record<number, FinanceHistoryEntry[]> = {};
  for (const s of suppliers) {
    historyBySupplier[s.id] = [
      {
        id: s.id * 10,
        eventType: 'procurement_supplier_created',
        severity: 'info',
        actorId: 1,
        actorName: 'احمد پوررستمی',
        entityType: 'supplier',
        entityId: String(s.id),
        message: `تأمین‌کننده «${s.name}» در سیستم تعریف شد.`,
        context: { phone: s.phone },
        createdAt: s.createdAt,
      },
    ];
  }

  return { suppliers, purchases, payments, historyByPurchase, historyBySupplier };
}
