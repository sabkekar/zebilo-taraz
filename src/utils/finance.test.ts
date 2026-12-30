import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { FinanceExpense, FinanceMiscIncome, Order, OrderItemCostRecord } from '../types';
import {
  buildFinanceDailySeries,
  buildFinanceMonthlySeries,
  buildProductProfitStats,
  computeFinancePeriodSummary,
  computeGrowthPct,
  computeOrderProfit,
  generateFinanceDailyCsv,
  generateFinanceExpensesCsv,
  generateOrderProfitCsv,
  resolveFinanceDateWindow,
} from './finance';

function makeOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: 101,
    number: '101',
    status: 'completed',
    dateCreated: '2026-05-10T10:00:00Z',
    customerName: 'علی رضایی',
    customerEmail: 'ali@example.com',
    customerPhone: '09120000000',
    city: 'تهران',
    address: 'خیابان ولیعصر',
    customerId: 50,
    paymentMethodTitle: 'درگاه زرین‌پال',
    total: 530_000, // product (550_000 - 70_000 discount = 480_000) + shipping (50_000)
    discountTotal: 70_000,
    shippingTotal: 50_000,
    refundedTotal: 0,
    items: [
      {
        productId: 10,
        name: 'قهوه عربیکا',
        category: 'قهوه',
        quantity: 2,
        price: 275_000,
        total: 550_000,
      },
    ],
    notes: [],
    ...overrides,
  };
}

function makeExpense(overrides: Partial<FinanceExpense> = {}): FinanceExpense {
  return {
    id: 1,
    title: 'تبلیغات اینستاگرام',
    amount: 40_000,
    currency: 'IRT',
    expenseDate: '2026-05-10',
    category: 'advertising',
    orderId: null,
    referenceCode: 'INV-100',
    notes: '',
    version: 1,
    createdBy: 1,
    createdByName: 'مدیر',
    updatedBy: null,
    deletedAt: null,
    createdAt: '2026-05-10T09:00:00Z',
    updatedAt: '2026-05-10T09:00:00Z',
    ...overrides,
  };
}

function makeIncome(overrides: Partial<FinanceMiscIncome> = {}): FinanceMiscIncome {
  return {
    id: 1,
    title: 'فروش کارتن مازاد',
    amount: 25_000,
    currency: 'IRT',
    incomeDate: '2026-05-10',
    category: 'side_income',
    referenceCode: 'REC-10',
    notes: '',
    version: 1,
    createdBy: 1,
    createdByName: 'مدیر',
    updatedBy: null,
    deletedAt: null,
    createdAt: '2026-05-10T12:00:00Z',
    updatedAt: '2026-05-10T12:00:00Z',
    ...overrides,
  };
}

describe('finance accounting engine', () => {
  it('computes order profit without double-deducting discount or dropping shipping', () => {
    const order = makeOrder();
    const costs: OrderItemCostRecord[] = [
      {
        orderId: 101,
        productId: 10,
        orderItemId: 1,
        unitPurchaseCost: 150_000,
        quantity: 2,
        currency: 'IRT',
        source: 'manual',
        updatedAt: '2026-05-10T10:00:00Z',
      },
    ];
    const linked = makeExpense({ orderId: 101, amount: 15_000, category: 'packaging' });
    const bd = computeOrderProfit(order, costs, [linked], {
      101: { packagingCost: 5_000, shippingCost: 30_000, extraCost: 0 },
    });

    assert.equal(bd.netSales, 530_000);
    assert.equal(bd.productSalesExShipping, 480_000);
    assert.equal(bd.cogsComplete, true);
    assert.equal(bd.cogsTotal, 300_000);
    assert.equal(bd.grossProfit, 180_000); // 480k - 300k
    assert.equal(bd.totalDirectExtraCosts, 50_000); // 15k linked + 5k pkg + 30k shp
    assert.equal(bd.netProfitEstimate, 180_000); // 530k - 300k - 50k
  });

  it('never reports definitive gross/net profit when COGS is incomplete', () => {
    const order = makeOrder();
    const bd = computeOrderProfit(order, [], []);
    assert.equal(bd.cogsComplete, false);
    assert.equal(bd.cogsTotal, null);
    assert.equal(bd.grossProfit, null);
    assert.equal(bd.netProfitEstimate, null);
    assert.equal(bd.marginPct, null);
    assert.equal(bd.missingCostItemsCount, 1);
  });

  it('keeps misc_income out of netSales and separates inventory_purchase from operating expenses', () => {
    const o1 = makeOrder({ id: 1, dateCreated: '2026-05-10T08:00:00Z', total: 500_000, shippingTotal: 0, discountTotal: 0 });
    const o2 = makeOrder({ id: 2, dateCreated: '2026-05-10T12:00:00Z', total: 400_000, shippingTotal: 0, discountTotal: 0 });
    const oCancelled = makeOrder({ id: 3, status: 'cancelled', dateCreated: '2026-05-10T15:00:00Z', total: 999_000 });

    const costs: OrderItemCostRecord[] = [
      { orderId: 1, productId: 10, orderItemId: null, unitPurchaseCost: 150_000, quantity: 2, currency: 'IRT', source: 'manual', updatedAt: '2026-05-10T09:00:00Z' },
    ];
    const expenses = [
      makeExpense({ id: 1, amount: 1_000_000, category: 'inventory_purchase' }),
      makeExpense({ id: 2, amount: 50_000, category: 'advertising' }),
      makeExpense({ id: 3, amount: 80_000, category: 'payroll' }),
      makeExpense({ id: 4, amount: 20_000, category: 'other', deletedAt: '2026-05-10T11:00:00Z' }),
    ];
    const income = [
      makeIncome({ id: 1, amount: 25_000 }),
      makeIncome({ id: 2, amount: 100_000, deletedAt: '2026-05-10T11:00:00Z' }),
    ];

    const ownerSummary = computeFinancePeriodSummary({
      orders: [o1, o2, oCancelled],
      expenses,
      miscIncome: income,
      itemCosts: costs,
      dateFrom: '2026-05-10',
      dateTo: '2026-05-10',
      isOwner: true,
    });

    assert.equal(ownerSummary.orderCount, 2);
    assert.equal(ownerSummary.netSales, 900_000); // excludes cancelled & misc income
    assert.equal(ownerSummary.miscIncomeTotal, 25_000); // excludes deleted
    assert.equal(ownerSummary.inventoryPurchaseTotal, 1_000_000);
    assert.equal(ownerSummary.nonInventoryExpenses, 130_000); // 50k ads + 80k payroll (excludes deleted & inventory)
    assert.equal(ownerSummary.totalExpenses, 1_130_000);
    assert.equal(ownerSummary.isProfitComplete, false);
    assert.equal(ownerSummary.grossProfit, null);
    assert.equal(ownerSummary.cogsCompleteOrderCount, 1);
    assert.equal(ownerSummary.estimatedGrossProfit, 200_000); // 500k - 300k on order #1
    assert.equal(ownerSummary.estimatedNetProfit, 95_000); // (500k - 300k) - 130k + 25k

    const managerSummary = computeFinancePeriodSummary({
      orders: [o1, o2],
      expenses,
      miscIncome: income,
      itemCosts: costs,
      dateFrom: '2026-05-10',
      dateTo: '2026-05-10',
      isOwner: false,
    });
    assert.equal(managerSummary.nonInventoryExpenses, 50_000); // payroll hidden from manager
    assert.equal(managerSummary.expensesByCategory.payroll, undefined);
  });

  it('resolves date windows including yesterday, 7d, Jalali months, and reversed custom bounds', () => {
    const yesterday = resolveFinanceDateWindow('yesterday', { todayKey: '2026-05-10' });
    assert.equal(yesterday.dateFrom, '2026-05-09');
    assert.equal(yesterday.dateTo, '2026-05-09');
    assert.equal(yesterday.previousFrom, '2026-05-08');

    const week = resolveFinanceDateWindow('7d', { todayKey: '2026-05-10' });
    assert.equal(week.dayCount, 7);
    assert.equal(week.dateFrom, '2026-05-04');
    assert.equal(week.previousTo, '2026-05-03');

    const thisMonth = resolveFinanceDateWindow('this_month', { todayKey: '2026-05-10' });
    assert.equal(thisMonth.dateTo, '2026-05-10');
    assert.ok(thisMonth.dateFrom <= thisMonth.dateTo);
    assert.ok(thisMonth.dayCount >= 1 && thisMonth.dayCount <= 31);

    const lastMonth = resolveFinanceDateWindow('last_month', { todayKey: '2026-05-10' });
    assert.ok(lastMonth.dateTo < thisMonth.dateFrom);
    assert.ok(lastMonth.dayCount >= 29 && lastMonth.dayCount <= 31);

    const custom = resolveFinanceDateWindow('custom', {
      todayKey: '2026-05-10',
      customFrom: '2026-05-12',
      customTo: '2026-05-02',
    });
    assert.equal(custom.dateFrom, '2026-05-02');
    assert.equal(custom.dateTo, '2026-05-12');
    assert.equal(custom.dayCount, 11);
  });

  it('builds daily, monthly, product stats, and growth percentage safely', () => {
    const order = makeOrder({ dateCreated: '2026-05-10T10:00:00Z', total: 500_000, shippingTotal: 0, discountTotal: 0 });
    const costs: OrderItemCostRecord[] = [
      { orderId: 101, productId: 10, orderItemId: null, unitPurchaseCost: 150_000, quantity: 2, currency: 'IRT', source: 'manual', updatedAt: '2026-05-10T10:00:00Z' },
    ];
    const daily = buildFinanceDailySeries({
      orders: [order],
      expenses: [makeExpense({ amount: 50_000, expenseDate: '2026-05-10' })],
      miscIncome: [makeIncome({ amount: 10_000, incomeDate: '2026-05-10' })],
      itemCosts: costs,
      dateFrom: '2026-05-09',
      dateTo: '2026-05-10',
    });
    assert.equal(daily.length, 2);
    assert.equal(daily[1].profitEstimate, 160_000); // 500k - 300k - 50k + 10k

    const monthly = buildFinanceMonthlySeries({
      orders: [order],
      expenses: [makeExpense({ amount: 50_000, expenseDate: '2026-05-10' })],
      miscIncome: [],
      itemCosts: costs,
    });
    assert.equal(monthly.length, 1);
    assert.equal(monthly[0].profitEstimate, 150_000);

    const prods = buildProductProfitStats([order], costs);
    assert.equal(prods.length, 1);
    assert.equal(prods[0].cogsComplete, true);
    assert.equal(prods[0].grossProfit, 250_000);

    assert.equal(computeGrowthPct(150, 100), 50);
    assert.equal(computeGrowthPct(150, 0), null);
    assert.equal(computeGrowthPct(null, 100), null);
  });

  it('exports UTF-8 BOM CSV files and neutralizes formula injection', () => {
    const exp = makeExpense({ title: '=HYPERLINK("http://evil")', notes: '+cmd' });
    const expCsv = generateFinanceExpensesCsv([exp], 'toman', 'IRT');
    assert.ok(expCsv.startsWith('\uFEFF'));
    assert.ok(expCsv.includes("'=HYPERLINK"));
    assert.ok(expCsv.includes("'+cmd"));

    const dailyCsv = generateFinanceDailyCsv([
      {
        dateKey: '2026-05-10',
        label: '۲۰ اردیبهشت',
        netSales: 500_000,
        expenses: 50_000,
        nonInventoryExpenses: 50_000,
        miscIncome: 0,
        cogs: 300_000,
        orders: 1,
        cogsCompleteOrders: 1,
        profitEstimate: 150_000,
      },
    ]);
    assert.ok(dailyCsv.startsWith('\uFEFF'));
    assert.ok(dailyCsv.includes('500000'));

    const ord = computeOrderProfit(makeOrder(), [], []);
    const ordCsv = generateOrderProfitCsv([ord]);
    assert.ok(ordCsv.startsWith('\uFEFF'));
    assert.ok(ordCsv.includes('ناقص'));
  });
});
