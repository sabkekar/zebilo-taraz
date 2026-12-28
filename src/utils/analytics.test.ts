import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCategoryBreakdown,
  buildDailySalesSeries,
  buildPaymentBreakdown,
  buildTopCustomers,
  buildTopProducts,
  computeKpiSummary,
  filterOrders,
  filterOrdersByPreviousRange,
  filterOrdersByRange,
  formatCompactCurrency,
  generateOrdersCsv,
  toPersianDigits,
  validateStoreUrlClient,
} from './analytics';
import type { Order, Product } from '../types';

const refDate = new Date('2026-12-27T18:00:00.000Z');

const sampleProducts: Product[] = [
  {
    id: 1,
    name: 'اسپرسوساز',
    sku: 'ESP-1',
    category: 'لوازم قهوه',
    price: 4_500_000,
    stockQuantity: 10,
    lowStockThreshold: 5,
    totalSales: 20,
  },
  {
    id: 2,
    name: 'ماگ سرامیکی',
    sku: 'MUG-2',
    category: 'ظروف',
    price: 500_000,
    stockQuantity: 3,
    lowStockThreshold: 5,
    totalSales: 50,
  },
];

const sampleOrders: Order[] = [
  {
    id: 101,
    number: '4001',
    status: 'completed',
    dateCreated: '2026-12-27T10:15:00.000Z',
    total: 5_000_000,
    shippingTotal: 100_000,
    discountTotal: 200_000,
    refundedTotal: 0,
    paymentMethodTitle: 'زرین‌پال',
    customerName: 'علی رضایی',
    customerEmail: 'ali@example.com',
    customerPhone: '09121111111',
    city: 'تهران',
    address: 'خیابان ولیعصر',
    customerId: 1,
    items: [
      { productId: 1, name: 'اسپرسوساز', category: 'لوازم قهوه', quantity: 1, price: 4_500_000, total: 4_500_000 },
      { productId: 2, name: 'ماگ سرامیکی', category: 'ظروف', quantity: 1, price: 500_000, total: 500_000 },
    ],
    notes: [],
  },
  {
    id: 102,
    number: '4002',
    status: 'processing',
    dateCreated: '2026-12-26T14:30:00.000Z',
    total: 1_000_000,
    shippingTotal: 50_000,
    discountTotal: 0,
    refundedTotal: 200_000,
    paymentMethodTitle: 'درگاه سامان',
    customerName: 'علی رضایی',
    customerEmail: 'ali@example.com',
    customerPhone: '09121111111',
    city: 'تهران',
    address: 'خیابان ولیعصر',
    customerId: 1,
    items: [
      { productId: 2, name: 'ماگ سرامیکی', category: 'ظروف', quantity: 2, price: 500_000, total: 1_000_000 },
    ],
    notes: [],
  },
  {
    id: 103,
    number: '4003',
    status: 'cancelled',
    dateCreated: '2026-12-25T09:00:00.000Z',
    total: 2_000_000,
    shippingTotal: 0,
    discountTotal: 0,
    refundedTotal: 0,
    paymentMethodTitle: 'زرین‌پال',
    customerName: 'سارا محمدی',
    customerEmail: 'sara@example.com',
    customerPhone: '09122222222',
    city: 'اصفهان',
    address: 'چهارباغ',
    customerId: 2,
    items: [
      { productId: 2, name: 'ماگ سرامیکی', category: 'ظروف', quantity: 4, price: 500_000, total: 2_000_000 },
    ],
    notes: [],
  },
  {
    id: 104,
    number: '3990',
    status: 'completed',
    dateCreated: '2026-12-18T12:00:00.000Z',
    total: 4_000_000,
    shippingTotal: 0,
    discountTotal: 0,
    refundedTotal: 0,
    paymentMethodTitle: 'زرین‌پال',
    customerName: 'مریم کاظمی',
    customerEmail: 'maryam@example.com',
    customerPhone: '09123333333',
    city: 'شیراز',
    address: 'بلوار زند',
    customerId: 3,
    items: [
      { productId: 1, name: 'اسپرسوساز', category: 'لوازم قهوه', quantity: 1, price: 4_000_000, total: 4_000_000 },
    ],
    notes: [],
  },
];

test('computeKpiSummary excludes cancelled orders and subtracts refunds', () => {
  const current = filterOrdersByRange(sampleOrders, '7d', refDate);
  const previous = filterOrdersByPreviousRange(sampleOrders, '7d', refDate);
  const kpi = computeKpiSummary(current, previous);

  assert.equal(current.length, 3);
  assert.equal(previous.length, 1);
  assert.equal(kpi.grossRevenue, 6_000_000);
  assert.equal(kpi.netRevenue, 5_800_000);
  assert.equal(kpi.refundedAmount, 200_000);
  assert.equal(kpi.completedCount, 1);
  assert.equal(kpi.processingCount, 1);
  assert.equal(kpi.cancelledCount, 1);
  assert.equal(kpi.avgOrderValue, 2_900_000);
  assert.equal(Math.round(kpi.revenueGrowthPct ?? 0), 45);
});

test('buildDailySalesSeries fills zero-sale days across the window', () => {
  const series = buildDailySalesSeries(sampleOrders, 7, refDate);
  assert.equal(series.length, 7);
  const totalSeriesRevenue = series.reduce((sum, p) => sum + p.revenue, 0);
  assert.equal(totalSeriesRevenue, 5_800_000);
  assert.equal(series[series.length - 1].orders, 1);
  assert.equal(series[0].orders, 0);
  assert.equal(series[0].revenue, 0);
});

test('breakdowns and top aggregations exclude cancelled orders', () => {
  const current = filterOrdersByRange(sampleOrders, '7d', refDate);
  const payments = buildPaymentBreakdown(current);
  assert.equal(payments[0].name, 'زرین‌پال');
  assert.equal(payments[0].revenue, 5_000_000);

  const categories = buildCategoryBreakdown(current);
  assert.equal(categories[0].name, 'لوازم قهوه');
  assert.equal(categories[1].name, 'ظروف');
  assert.equal(categories[1].count, 3);

  const topProducts = buildTopProducts(current, sampleProducts);
  assert.equal(topProducts[0].productId, 1);
  assert.equal(topProducts[0].revenue, 4_500_000);

  const { customers, repeatRatePct } = buildTopCustomers(current);
  assert.equal(customers.length, 1);
  assert.equal(customers[0].ordersCount, 2);
  assert.equal(repeatRatePct, 100);
});

test('filterOrders matches status and Persian search query', () => {
  const byStatus = filterOrders(sampleOrders, 'processing', '');
  assert.equal(byStatus.length, 1);
  assert.equal(byStatus[0].number, '4002');

  const byCity = filterOrders(sampleOrders, 'all', 'شیراز');
  assert.equal(byCity.length, 1);
  assert.equal(byCity[0].number, '3990');
});

test('CSV export neutralizes formula injection and adds UTF-8 BOM', () => {
  const riskyOrder: Order = {
    ...sampleOrders[0],
    customerName: '=HYPERLINK("http://evil")',
  };
  const csv = generateOrdersCsv([riskyOrder], 'toman');
  assert.equal(csv.startsWith('\uFEFF'), true);
  assert.ok(csv.includes('"\'=HYPERLINK(""http://evil"")"'));
});

test('formatting and URL validation helpers work as expected', () => {
  assert.equal(toPersianDigits('4001'), '۴۰۰۱');
  assert.equal(formatCompactCurrency(5_500_000, 'toman'), '۵.۵ م');
  assert.equal(validateStoreUrlClient('https://shop.example.ir'), null);
  assert.ok(validateStoreUrlClient('ftp://shop.example.ir') !== null);
  assert.ok(validateStoreUrlClient('') !== null);
});
