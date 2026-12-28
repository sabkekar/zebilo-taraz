import type { Order, OrderStatus, Product } from '../types';

export const STORE_OWNER_AVATAR = '/src/assets/images/avatar_store_owner_1798400603499.jpg';

export const DEMO_PRODUCTS: Product[] = [
  {
    id: 101,
    name: 'اسپرسوساز نیمه‌صنعتی نوا مدل ۲۳۰',
    sku: 'COF-ESP-230',
    category: 'لوازم قهوه',
    price: 8_950_000,
    stockQuantity: 14,
    lowStockThreshold: 5,
    totalSales: 86,
    imageUrl: '/src/assets/images/prod_espresso_maker_1798400603101.jpg',
  },
  {
    id: 102,
    name: 'هدفون بی‌سیم روگوشی استودیو سری ۵',
    sku: 'AUD-WH-500',
    category: 'دیجیتال و صوتی',
    price: 5_400_000,
    stockQuantity: 4,
    lowStockThreshold: 6,
    totalSales: 112,
    imageUrl: '/src/assets/images/prod_wireless_headphones_1798400603176.jpg',
  },
  {
    id: 103,
    name: 'کیف دوشی چرم طبیعی لپ‌تاپ ۱۵ اینچ',
    sku: 'BAG-LTH-15',
    category: 'کیف و اکسسوری',
    price: 3_850_000,
    stockQuantity: 19,
    lowStockThreshold: 5,
    totalSales: 64,
    imageUrl: '/src/assets/images/prod_leather_bag_1798400603530.jpg',
  },
  {
    id: 104,
    name: 'ست دو عددی ماگ سرامیکی دست‌ساز مات',
    sku: 'HOM-MUG-02',
    category: 'خانه و آشپزخانه',
    price: 680_000,
    stockQuantity: 3,
    lowStockThreshold: 8,
    totalSales: 215,
    imageUrl: '/src/assets/images/prod_ceramic_mug_set_1798400603725.jpg',
  },
  {
    id: 105,
    name: 'آسیاب قهوه دستی برنجی دقیق',
    sku: 'COF-GRD-08',
    category: 'لوازم قهوه',
    price: 1_920_000,
    stockQuantity: 11,
    lowStockThreshold: 4,
    totalSales: 73,
  },
  {
    id: 106,
    name: 'اسپیکر بلوتوثی پرتابل ضدآب',
    sku: 'AUD-SPK-12',
    category: 'دیجیتال و صوتی',
    price: 2_650_000,
    stockQuantity: 0,
    lowStockThreshold: 5,
    totalSales: 95,
  },
  {
    id: 107,
    name: 'کیف پول جیبی چرم گاوی دوخته شده',
    sku: 'BAG-WLT-04',
    category: 'کیف و اکسسوری',
    price: 890_000,
    stockQuantity: 34,
    lowStockThreshold: 10,
    totalSales: 184,
  },
  {
    id: 108,
    name: 'ترازو دیجیتال باریستا با تایمر',
    sku: 'COF-SCL-03',
    category: 'لوازم قهوه',
    price: 1_350_000,
    stockQuantity: 5,
    lowStockThreshold: 6,
    totalSales: 58,
  },
  {
    id: 109,
    name: 'کابل شارژ سریع بافته شده تایپ‌سی',
    sku: 'AUD-CBL-20',
    category: 'دیجیتال و صوتی',
    price: 340_000,
    stockQuantity: 62,
    lowStockThreshold: 15,
    totalSales: 310,
  },
  {
    id: 110,
    name: 'سینی پذیرایی سنگی اسلیت',
    sku: 'HOM-TRY-07',
    category: 'خانه و آشپزخانه',
    price: 760_000,
    stockQuantity: 9,
    lowStockThreshold: 4,
    totalSales: 47,
  },
];

const CUSTOMERS = [
  { id: 1, name: 'محمدحسین کریمی', city: 'تهران', phone: '09123451021', email: 'm.karimi@example.ir', address: 'سعادت‌آباد، بلوار دریا، پلاک ۲۴' },
  { id: 2, name: 'زهرا احمدی', city: 'اصفهان', phone: '09131124567', email: 'z.ahmadi@example.ir', address: 'خیابان چهارباغ بالا، مجتمع سرو' },
  { id: 3, name: 'امیررضا مرادی', city: 'شیراز', phone: '09172238890', email: 'a.moradi@example.ir', address: 'معالی‌آباد، کوچه ۱۴، واحد ۶' },
  { id: 4, name: 'فاطمه نوری', city: 'مشهد', phone: '09154456612', email: 'f.nouri@example.ir', address: 'بلوار وکیل‌آباد، خیابان هنرستان' },
  { id: 5, name: 'پویا جعفری', city: 'تهران', phone: '09128890123', email: 'p.jafari@example.ir', address: 'ونک، خیابان ملاصدرا، پلاک ۱۱۸' },
  { id: 6, name: 'نگار حسینی', city: 'تبریز', phone: '09143317745', email: 'n.hosseini@example.ir', address: 'ولیعصر، خیابان همافر، پلاک ۹' },
  { id: 7, name: 'سعید رحیمی', city: 'کرج', phone: '09126783344', email: 's.rahimi@example.ir', address: 'گوهردشت، فاز دوم، خیابان هشتم' },
  { id: 8, name: 'الهام موسوی', city: 'تهران', phone: '09129901188', email: 'e.mousavi@example.ir', address: 'فرمانیه، خیابان آقایی، پلاک ۳۲' },
  { id: 9, name: 'حسین رضازاده', city: 'رشت', phone: '09112203349', email: 'h.rezazadeh@example.ir', address: 'گلسار، بلوار گیلان، نبش کوچه ۱۵۱' },
  { id: 10, name: 'مریم شریفی', city: 'یزد', phone: '09135567891', email: 'm.sharifi@example.ir', address: 'صفائیه، بلوار دانشگاه، پلاک ۷' },
  { id: 11, name: 'کامران طاهری', city: 'اهواز', phone: '09161194420', email: 'k.taheri@example.ir', address: 'کیانپارس، خیابان ششم غربی' },
  { id: 12, name: 'نسترن باقری', city: 'تهران', phone: '09125548902', email: 'n.bagheri@example.ir', address: 'پاسداران، بوستان پنجم، واحد ۱۲' },
  { id: 13, name: 'مهدی صادقی', city: 'اصفهان', phone: '09138874123', email: 'm.sadeghi@example.ir', address: 'خیابان نظر میانی، پلاک ۴۱' },
  { id: 14, name: 'سمیرا کاظمی', city: 'کرمان', phone: '09139981140', email: 's.kazemi@example.ir', address: 'بلوار جمهوری، خیابان شفا' },
  { id: 15, name: 'رضا فلاح', city: 'تهران', phone: '09127712098', email: 'r.fallah@example.ir', address: 'نیاوران، خیابان باهنر، پلاک ۸۵' },
];

const PAYMENT_METHODS = [
  'درگاه زرین‌پال',
  'درگاه بانک سامان',
  'درگاه به‌پرداخت ملت',
  'پرداخت در محل',
];

function mulberry32(seed: number) {
  let a = seed;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function generateDemoOrders(referenceDate: Date = new Date()): Order[] {
  const rand = mulberry32(20261227);
  const orders: Order[] = [];
  const DAY_MS = 24 * 60 * 60 * 1000;
  const baseDay = new Date(
    referenceDate.getFullYear(),
    referenceDate.getMonth(),
    referenceDate.getDate(),
  );

  let nextId = 5000;
  const productWeights = [0.09, 0.12, 0.08, 0.17, 0.08, 0.06, 0.14, 0.07, 0.13, 0.06];

  function pickProduct(): Product {
    const r = rand();
    let acc = 0;
    for (let i = 0; i < DEMO_PRODUCTS.length; i++) {
      acc += productWeights[i];
      if (r <= acc) return DEMO_PRODUCTS[i];
    }
    return DEMO_PRODUCTS[0];
  }

  function pickPayment(): string {
    const r = rand();
    if (r < 0.48) return PAYMENT_METHODS[0];
    if (r < 0.74) return PAYMENT_METHODS[1];
    if (r < 0.90) return PAYMENT_METHODS[2];
    return PAYMENT_METHODS[3];
  }

  function pickHour(): number {
    const r = rand();
    if (r < 0.08) return Math.floor(rand() * 8);
    if (r < 0.30) return 9 + Math.floor(rand() * 4);
    if (r < 0.56) return 13 + Math.floor(rand() * 4);
    if (r < 0.88) return 17 + Math.floor(rand() * 5);
    return 22 + Math.floor(rand() * 2);
  }

  // Generate 90 days of realistic upward-trending e-commerce orders
  for (let daysAgo = 89; daysAgo >= 0; daysAgo--) {
    const date = new Date(baseDay.getTime() - daysAgo * DAY_MS);
    const dayOfWeek = date.getDay();
    const growthFactor = 1 + (89 - daysAgo) * 0.005;
    const weekendBoost = dayOfWeek === 4 || dayOfWeek === 5 ? 1.25 : 1;
    const baseCount = Math.round((2.4 + rand() * 2.8) * growthFactor * weekendBoost);
    const ordersToday = daysAgo === 0 ? Math.max(4, Math.min(baseCount, 7)) : Math.max(1, Math.min(baseCount, 8));

    for (let j = 0; j < ordersToday; j++) {
      const hour = daysAgo === 0
        ? Math.min(referenceDate.getHours(), Math.max(8, pickHour()))
        : pickHour();
      const minute = Math.floor(rand() * 60);
      const orderDate = new Date(
        date.getFullYear(),
        date.getMonth(),
        date.getDate(),
        hour,
        minute,
      );

      // Repeat customers naturally occur
      const customerIdx = rand() < 0.58
        ? Math.floor(rand() * 7)
        : Math.floor(rand() * CUSTOMERS.length);
      const customer = CUSTOMERS[customerIdx];

      const itemCount = rand() < 0.62 ? 1 : rand() < 0.9 ? 2 : 3;
      const itemsMap = new Map<number, { product: Product; quantity: number }>();
      for (let k = 0; k < itemCount; k++) {
        const p = pickProduct();
        const prev = itemsMap.get(p.id);
        const addQty = p.price < 1_000_000 && rand() < 0.35 ? 2 : 1;
        if (prev) prev.quantity += addQty;
        else itemsMap.set(p.id, { product: p, quantity: addQty });
      }

      const items = Array.from(itemsMap.values()).map(({ product, quantity }) => ({
        productId: product.id,
        name: product.name,
        category: product.category,
        quantity,
        price: product.price,
        total: product.price * quantity,
      }));

      const subtotal = items.reduce((s, item) => s + item.total, 0);
      const hasDiscount = rand() < 0.24;
      const discountTotal = hasDiscount ? Math.round((subtotal * (0.05 + rand() * 0.1)) / 10000) * 10000 : 0;
      const shippingTotal = subtotal >= 3_500_000 ? 0 : 75_000;
      const total = Math.max(0, subtotal - discountTotal + shippingTotal);

      let status: OrderStatus;
      const sr = rand();
      if (daysAgo === 0) {
        if (sr < 0.45) status = 'processing';
        else if (sr < 0.68) status = 'pending';
        else if (sr < 0.88) status = 'completed';
        else status = 'on-hold';
      } else if (daysAgo <= 2) {
        if (sr < 0.42) status = 'processing';
        else if (sr < 0.78) status = 'completed';
        else if (sr < 0.90) status = 'on-hold';
        else status = 'cancelled';
      } else {
        if (sr < 0.79) status = 'completed';
        else if (sr < 0.86) status = 'processing';
        else if (sr < 0.92) status = 'cancelled';
        else if (sr < 0.97) status = 'refunded';
        else status = 'failed';
      }

      const refundedTotal = status === 'refunded'
        ? total
        : status === 'completed' && rand() < 0.03
          ? Math.round(total * 0.2)
          : 0;

      nextId += 1;
      const notes = status === 'processing' && rand() < 0.4
        ? [
            {
              id: `note-${nextId}`,
              text: 'بسته‌بندی انجام شد؛ آماده تحویل به تیپاکس.',
              createdAt: orderDate.toISOString(),
            },
          ]
        : [];

      orders.push({
        id: nextId,
        number: String(nextId),
        status,
        dateCreated: orderDate.toISOString(),
        total,
        shippingTotal,
        discountTotal,
        refundedTotal,
        paymentMethodTitle: pickPayment(),
        customerName: customer.name,
        customerEmail: customer.email,
        customerPhone: customer.phone,
        city: customer.city,
        address: customer.address,
        customerId: customer.id,
        items,
        notes,
      });
    }
  }

  return orders.sort((a, b) => new Date(b.dateCreated).getTime() - new Date(a.dateCreated).getTime());
}
