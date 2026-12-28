export type OrderStatus =
  | 'pending'
  | 'processing'
  | 'on-hold'
  | 'completed'
  | 'cancelled'
  | 'refunded'
  | 'failed';

export type NavTab = 'overview' | 'orders' | 'reports' | 'products' | 'settings';

export type DateRangeKey = 'today' | '7d' | '30d' | '90d';

export type CurrencyUnit = 'toman' | 'rial';

export type StoreCurrencyCode = 'IRT' | 'IRR';

export type StoreMode = 'demo' | 'live';

export type AuthMode = 'none' | 'wp-plugin' | 'wp-session' | 'api-key-session';

export interface PaginationMeta {
  page: number;
  perPage: number;
  total: number;
  totalPages: number;
  hasMore: boolean;
}

export interface StorePagination {
  orders: PaginationMeta;
  products: PaginationMeta;
}

export interface WpUserInfo {
  id: number;
  displayName: string;
  username: string;
}

export interface OrderItem {
  productId: number;
  name: string;
  category: string;
  quantity: number;
  price: number;
  subtotal?: number;
  total: number;
}

export interface OrderNote {
  id: string;
  text: string;
  createdAt: string;
  customerNote?: boolean;
}

export interface Order {
  id: number;
  number: string;
  status: OrderStatus;
  dateCreated: string;
  total: number;
  shippingTotal: number;
  discountTotal: number;
  refundedTotal: number;
  paymentMethodTitle: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  city: string;
  address: string;
  customerId: number;
  items: OrderItem[];
  notes: OrderNote[];
  notesLoaded?: boolean;
}

export interface Product {
  id: number;
  name: string;
  sku: string;
  category: string;
  price: number;
  manageStock?: boolean;
  stockStatus?: 'instock' | 'outofstock' | 'onbackorder';
  stockQuantity: number | null;
  lowStockThreshold: number;
  totalSales: number;
  imageUrl?: string;
}

export interface StoreConnection {
  mode: StoreMode;
  authMode?: AuthMode;
  siteUrl: string;
  consumerKey: string;
  consumerSecret: string;
  storeName: string;
  storeCurrencyCode: StoreCurrencyCode;
  pushSecret: string;
  rememberOnDevice: boolean;
  useServerEnv?: boolean;
  wpUser?: WpUserInfo | null;
  lastSyncedAt: string | null;
}

export interface DailySalesPoint {
  dateKey: string;
  label: string;
  revenue: number;
  grossRevenue: number;
  orders: number;
  avgOrderValue: number;
  refunds: number;
}

export interface KpiSummary {
  netRevenue: number;
  grossRevenue: number;
  refundedAmount: number;
  discountAmount: number;
  shippingAmount: number;
  orderCount: number;
  completedCount: number;
  processingCount: number;
  pendingCount: number;
  cancelledCount: number;
  avgOrderValue: number;
  completionRate: number;
  revenueGrowthPct: number | null;
  ordersGrowthPct: number | null;
  aovGrowthPct: number | null;
}

export interface BreakdownItem {
  name: string;
  revenue: number;
  count: number;
  sharePct: number;
}

export interface TopProductStat {
  productId: number;
  name: string;
  category: string;
  unitsSold: number;
  revenue: number;
  imageUrl?: string;
}

export interface TopCustomerStat {
  key: string;
  name: string;
  city: string;
  ordersCount: number;
  totalSpent: number;
  lastOrderDate: string;
  isRepeat: boolean;
}

export interface HourlySalesPoint {
  hour: number;
  label: string;
  orders: number;
  revenue: number;
}
