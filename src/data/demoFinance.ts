import type {
  FinanceExpense,
  FinanceHistoryEntry,
  FinanceMiscIncome,
  Order,
  OrderExtraCosts,
  OrderItemCostRecord,
} from '../types';
import { getLocalDayKey } from '../utils/analytics';

function daysAgoKey(daysAgo: number): string {
  const dt = new Date();
  dt.setDate(dt.getDate() - daysAgo);
  return getLocalDayKey(dt);
}

export interface DemoFinanceDataset {
  expenses: FinanceExpense[];
  miscIncome: FinanceMiscIncome[];
  itemCosts: OrderItemCostRecord[];
  extraCostsMap: Record<number, OrderExtraCosts>;
  historyByExpense: Record<number, FinanceHistoryEntry[]>;
  historyByIncome: Record<number, FinanceHistoryEntry[]>;
}

/**
 * Build realistic preview financial records tied directly to the demo WooCommerce orders.
 * Intentionally leaves purchase costs missing on ~25% of orders so incomplete-COGS
 * warnings and safeguards are visibly testable right in preview mode.
 */
export function buildDemoFinanceDataset(orders: Order[]): DemoFinanceDataset {
  const nowIso = new Date().toISOString();

  const itemCosts: OrderItemCostRecord[] = [];
  const extraCostsMap: Record<number, OrderExtraCosts> = {};

  orders.forEach((order, idx) => {
    // Intentionally leave every 4th order missing COGS to verify honest incomplete profit handling.
    const leaveIncomplete = idx % 4 === 1;
    const isLowMargin = idx % 9 === 3;
    const isLossOrder = idx % 13 === 5;

    order.items.forEach((item, itemIdx) => {
      if (leaveIncomplete && itemIdx === 0) return;
      const ratio = isLossOrder ? 1.08 : isLowMargin ? 0.88 : 0.62;
      itemCosts.push({
        id: order.id * 100 + itemIdx,
        orderId: order.id,
        productId: item.productId,
        orderItemId: null,
        unitPurchaseCost: Math.round((item.price * ratio) / 1000) * 1000,
        quantity: item.quantity,
        currency: 'IRT',
        source: 'manual',
        updatedAt: nowIso,
      });
    });

    if (idx % 2 === 0) {
      extraCostsMap[order.id] = {
        packagingCost: 18000,
        shippingCost: order.shippingTotal > 0 ? Math.round(order.shippingTotal * 0.9) : 45000,
        extraCost: 0,
      };
    }
  });

  const sampleOrderId = orders[0]?.id ?? null;

  const expenses: FinanceExpense[] = [
    {
      id: 101,
      title: 'خرید کارتن و پلاستیک حباب‌دار',
      amount: 1450000,
      currency: 'IRT',
      expenseDate: daysAgoKey(1),
      category: 'packaging',
      orderId: null,
      referenceCode: 'INV-1405-881',
      notes: 'خرید عمده کارتن ۳ سایز برای بسته‌بندی سفارش‌ها',
      version: 1,
      createdBy: 1,
      createdByName: 'احمد پوررستمی',
      updatedBy: 1,
      deletedAt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 102,
      title: 'کمپین تبلیغاتی اینستاگرام و ترب',
      amount: 4800000,
      currency: 'IRT',
      expenseDate: daysAgoKey(3),
      category: 'advertising',
      orderId: null,
      referenceCode: 'ADS-9042',
      notes: 'شارژ هفتگی تبلیغات کلیکی ترب و ریلز معرفی',
      version: 1,
      createdBy: 1,
      createdByName: 'احمد پوررستمی',
      updatedBy: 1,
      deletedAt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 103,
      title: 'کرایه پیک ویژه سفارش فوری',
      amount: 165000,
      currency: 'IRT',
      expenseDate: daysAgoKey(0),
      category: 'shipping',
      orderId: sampleOrderId,
      referenceCode: 'PEYK-412',
      notes: 'ارسال فوری محدوده مرکز شهر',
      version: 1,
      createdBy: 2,
      createdByName: 'سارا محمدی',
      updatedBy: 2,
      deletedAt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 104,
      title: 'تأمین عمده انبار — فاکتور عمده‌فروش',
      amount: 18500000,
      currency: 'IRT',
      expenseDate: daysAgoKey(5),
      category: 'inventory_purchase',
      orderId: null,
      referenceCode: 'PO-773',
      notes: 'جدا از COGS سفارش‌ها جهت جلوگیری از دوباره‌شماری نگهداری می‌شود',
      version: 1,
      createdBy: 1,
      createdByName: 'احمد پوررستمی',
      updatedBy: 1,
      deletedAt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 105,
      title: 'حقوق و دستمزد تیم بسته‌بندی',
      amount: 12000000,
      currency: 'IRT',
      expenseDate: daysAgoKey(6),
      category: 'payroll',
      orderId: null,
      referenceCode: 'PAY-1405-10',
      notes: 'فقط برای مالک فروشگاه قابل مشاهده است',
      version: 1,
      createdBy: 1,
      createdByName: 'احمد پوررستمی',
      updatedBy: 1,
      deletedAt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 106,
      title: 'اینترنت، برق و شارژ سیستم انبار',
      amount: 2100000,
      currency: 'IRT',
      expenseDate: daysAgoKey(10),
      category: 'operating',
      orderId: null,
      referenceCode: 'UTIL-319',
      notes: 'هزینه‌های جاری ماهانه دفتر و انبار',
      version: 1,
      createdBy: 1,
      createdByName: 'احمد پوررستمی',
      updatedBy: 1,
      deletedAt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  ];

  const miscIncome: FinanceMiscIncome[] = [
    {
      id: 201,
      title: 'کمیسیون معرفی تأمین‌کننده جانبی',
      amount: 1800000,
      currency: 'IRT',
      incomeDate: daysAgoKey(2),
      category: 'side_income',
      referenceCode: 'INC-104',
      notes: 'مجزا از فروش سفارش‌های ووکامرس ثبت شده تا دوباره‌شماری نشود',
      version: 1,
      createdBy: 1,
      createdByName: 'احمد پوررستمی',
      updatedBy: 1,
      deletedAt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 202,
      title: 'برگشت اضافه پرداخت کرایه باربری',
      amount: 650000,
      currency: 'IRT',
      incomeDate: daysAgoKey(4),
      category: 'adjustment',
      referenceCode: 'ADJ-221',
      notes: 'اصلاح حساب با شرکت باربری',
      version: 1,
      createdBy: 1,
      createdByName: 'احمد پوررستمی',
      updatedBy: 1,
      deletedAt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  ];

  const historyByExpense: Record<number, FinanceHistoryEntry[]> = {};
  for (const exp of expenses) {
    historyByExpense[exp.id] = [
      {
        id: exp.id * 10,
        eventType: 'expense_created',
        severity: 'info',
        actorId: exp.createdBy,
        actorName: exp.createdByName,
        entityType: 'expense',
        entityId: String(exp.id),
        message: `هزینه «${exp.title}» به مبلغ ${exp.amount.toLocaleString('fa-IR')} تومان ثبت شد.`,
        context: { category: exp.category, amount: exp.amount },
        createdAt: exp.createdAt,
      },
    ];
  }

  const historyByIncome: Record<number, FinanceHistoryEntry[]> = {};
  for (const inc of miscIncome) {
    historyByIncome[inc.id] = [
      {
        id: inc.id * 10,
        eventType: 'misc_income_created',
        severity: 'info',
        actorId: inc.createdBy,
        actorName: inc.createdByName,
        entityType: 'misc_income',
        entityId: String(inc.id),
        message: `درآمد متفرقه «${inc.title}» به مبلغ ${inc.amount.toLocaleString('fa-IR')} تومان ثبت شد.`,
        context: { category: inc.category, amount: inc.amount },
        createdAt: inc.createdAt,
      },
    ];
  }

  return {
    expenses,
    miscIncome,
    itemCosts,
    extraCostsMap,
    historyByExpense,
    historyByIncome,
  };
}
