export type OrderStatus =
  | 'pending'
  | 'processing'
  | 'on-hold'
  | 'completed'
  | 'cancelled'
  | 'refunded'
  | 'failed';

export type NavTab = 'overview' | 'tasks' | 'orders' | 'reports' | 'products' | 'settings';

export type UserRole = 'owner' | 'manager';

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
  role?: UserRole;
}

export type TaskPriority = 'urgent' | 'high' | 'normal' | 'low';

export type TaskStatus = 'todo' | 'in_progress' | 'done' | 'cancelled';

export type TaskRecurrenceRule = 'none' | 'daily' | 'weekly' | 'monthly';

export interface TaskCategory {
  key: string;
  label: string;
  isCustom?: boolean;
}

export interface TaskStaffMember {
  id: number;
  displayName: string;
  username: string;
  role: UserRole;
}

export interface TaskItem {
  id: number;
  title: string;
  notes: string;
  taskDate: string; // YYYY-MM-DD in store timezone
  dueTime: string | null; // HH:MM
  priority: TaskPriority;
  category: string;
  status: TaskStatus;
  assigneeUserId: number | null;
  assigneeName: string | null;
  completionNote: string;
  linkedOrderId: number | null;
  recurrenceRule: TaskRecurrenceRule;
  recurrenceInstanceKey?: string | null;
  parentTaskId: number | null;
  postponeCount: number;
  source: 'manual' | 'recurring' | 'journal' | string;
  completedAt: string | null;
  deletedAt: string | null;
  createdBy: number;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
}

export interface TaskCounts {
  active: number;
  today: number;
  todayDone: number;
  overdue: number;
  todo: number;
  inProgress: number;
  done: number;
  cancelled: number;
  deleted: number;
}

export interface TaskHistoryEntry {
  id: number;
  eventType: string;
  actorName: string;
  message: string;
  context: Record<string, unknown> | null;
  createdAt: string;
}

export interface TasksMeta {
  storeTimezone: string;
  storeToday: string;
  storeTomorrow: string;
  categories: TaskCategory[];
  staff: TaskStaffMember[];
  currentRole: UserRole;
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
  storeTimezone?: string;
  storeToday?: string;
  usesWpPlugin?: boolean;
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
