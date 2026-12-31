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

// --- Stage 2.2: Order Operations, SLA & Issues ---

export type OrderOpStatus =
  | 'new'
  | 'reviewing'
  | 'preparing'
  | 'ready'
  | 'out_for_delivery'
  | 'delivered'
  | 'cancelled';

export type OrderFulfillmentType = 'delivery' | 'pickup';

export type OrderOpsAlertLevel = 'none' | 'warning' | 'overdue';

export type StorageEngineMode = 'transactional' | 'non_transactional';

export interface OrderOpsSlaThresholds {
  warning: number;
  overdue: number;
}

export interface OrderOpsSla {
  stageEnteredAt: string | null;
  stageElapsedMinutes: number;
  alertLevel: OrderOpsAlertLevel;
  alertThresholds: OrderOpsSlaThresholds | null;
}

export interface OrderOps extends OrderOpsSla {
  orderId: number;
  persisted: boolean;
  opStatus: OrderOpStatus;
  fulfillmentType: OrderFulfillmentType;
  assigneeUserId: number | null;
  assigneeName: string | null;
  prepMinutes: number | null;
  deliveryMinutes: number | null;
  cancelReason: string;
  stockShortage: boolean;
  priceChanged: boolean;
  notes: string;
  opStartedAt: string | null;
  opReadyAt: string | null;
  opOutForDeliveryAt: string | null;
  opDeliveredAt: string | null;
  opCancelledAt: string | null;
  statusChangedAt: string | null;
  version: number;
  updatedBy: number;
  updatedByName: string | null;
  updatedAt: string | null;
  openIssueCount: number;
  linkedTaskCount: number;
  linkedOpenTaskCount: number;
}

export type OrderIssueType =
  | 'stock_shortage'
  | 'price_change'
  | 'customer_unreachable'
  | 'address_error'
  | 'delivery_delay'
  | 'payment_issue'
  | 'damaged_item'
  | 'other';

export type OrderIssueSeverity = 'low' | 'medium' | 'high' | 'critical';

export type OrderIssueStatus = 'open' | 'investigating' | 'resolved' | 'dismissed';

export interface OrderIssue {
  id: number;
  orderId: number;
  issueType: OrderIssueType;
  severity: OrderIssueSeverity;
  description: string;
  status: OrderIssueStatus;
  resolutionNote: string;
  createdBy: number;
  createdByName: string;
  resolvedBy: number | null;
  resolvedByName: string | null;
  resolvedAt: string | null;
  version: number;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface OrderIssueFlags {
  stockShortage: boolean;
  priceChanged: boolean;
}

export interface OrderOpsHistoryEntry {
  id: number;
  eventType: string;
  severity: 'info' | 'warning' | 'error' | string;
  actorId: number;
  actorName: string;
  message: string;
  context: Record<string, unknown> | null;
  createdAt: string | null;
}

export interface OrderOpsHistory {
  ok: boolean;
  orderId: number;
  history: OrderOpsHistoryEntry[];
}

export interface OrderOpsBoardWindow {
  days: number;
  dateFrom: string | null;
  dateTo: string | null;
}

export interface OrderOpsBoardItem {
  order: Order;
  ops: OrderOps;
}

export interface OrderOpsBoard {
  ok: boolean;
  storeTimezone: string;
  serverTime: string;
  window: OrderOpsBoardWindow;
  columns: Record<OrderOpStatus, number>;
  total: number;
  items: OrderOpsBoardItem[];
}

// --- Stage 3: Financial Management & True Profit Calculation ---

export type FinanceDateRangeKey =
  | 'today'
  | 'yesterday'
  | '7d'
  | 'this_month'
  | 'last_month'
  | 'custom';

export type ExpenseCategory =
  | 'inventory_purchase'
  | 'shipping'
  | 'packaging'
  | 'advertising'
  | 'payroll'
  | 'operating'
  | 'other';

export type MiscIncomeCategory = 'side_income' | 'misc_receipt' | 'adjustment';

export interface FinanceExpense {
  id: number;
  title: string;
  amount: number;
  currency: StoreCurrencyCode;
  expenseDate: string; // YYYY-MM-DD
  category: ExpenseCategory;
  orderId: number | null;
  referenceCode: string;
  notes: string;
  version: number;
  createdBy: number;
  createdByName: string;
  updatedBy: number | null;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface FinanceMiscIncome {
  id: number;
  title: string;
  amount: number;
  currency: StoreCurrencyCode;
  incomeDate: string; // YYYY-MM-DD
  category: MiscIncomeCategory;
  referenceCode: string;
  notes: string;
  version: number;
  createdBy: number;
  createdByName: string;
  updatedBy: number | null;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface OrderItemCostRecord {
  id?: number;
  orderId: number;
  productId: number;
  orderItemId: number | null;
  unitPurchaseCost: number | null;
  quantity: number;
  currency: StoreCurrencyCode;
  source: string;
  updatedAt: string;
}

export interface OrderExtraCosts {
  packagingCost: number | null;
  shippingCost: number | null;
  extraCost: number | null;
}

export interface FinanceHistoryEntry {
  id: number;
  eventType: string;
  severity: string;
  actorId: number;
  actorName: string;
  entityType: string;
  entityId: string;
  message: string;
  context: Record<string, unknown> | null;
  createdAt: string;
}

export interface OrderProfitBreakdown {
  orderId: number;
  orderNumber: string;
  orderDate: string;
  status: OrderStatus;
  customerName: string;
  grossTotal: number;
  netSales: number;
  productSalesExShipping: number;
  discount: number;
  shippingCharged: number;
  refunded: number;
  knownCogsTotal: number;
  cogsTotal: number | null;
  cogsComplete: boolean;
  missingCostItemsCount: number;
  linkedExpenses: number;
  opsExtraCosts: number;
  totalDirectExtraCosts: number;
  grossProfit: number | null;
  netProfitEstimate: number | null;
  marginPct: number | null;
}

export interface FinancePeriodSummary {
  dateFrom: string;
  dateTo: string;
  grossSales: number;
  netSales: number;
  productSalesExShipping: number;
  discountTotal: number;
  shippingTotal: number;
  refundedTotal: number;
  miscIncomeTotal: number;
  totalExpenses: number;
  inventoryPurchaseTotal: number;
  nonInventoryExpenses: number;
  opsExtraCostsTotal: number;
  cogsTotal: number;
  orderCount: number;
  cogsCompleteOrderCount: number;
  cogsCoveragePct: number;
  isProfitComplete: boolean;
  avgOrderValue: number;
  grossProfit: number | null;
  estimatedGrossProfit: number | null;
  estimatedNetProfit: number | null;
  expensesByCategory: Partial<Record<ExpenseCategory, number>>;
}

export interface FinanceDailyPoint {
  dateKey: string;
  label: string;
  netSales: number;
  expenses: number;
  nonInventoryExpenses: number;
  miscIncome: number;
  cogs: number;
  orders: number;
  cogsCompleteOrders: number;
  profitEstimate: number | null;
}

export interface FinanceMonthlyPoint {
  monthKey: string;
  label: string;
  netSales: number;
  expenses: number;
  miscIncome: number;
  cogs: number;
  orders: number;
  cogsCompleteOrders: number;
  profitEstimate: number | null;
}

export interface ProductProfitStat {
  productId: number;
  name: string;
  category: string;
  unitsSold: number;
  revenue: number;
  knownCogs: number;
  costedUnits: number;
  missingCostUnits: number;
  cogsComplete: boolean;
  grossProfit: number | null;
  marginPct: number | null;
}
// --- Stage 4: Procurement, Suppliers, Purchase Invoices & Supplier Payments ---

export type PurchaseStatus = 'draft' | 'confirmed' | 'paid' | 'cancelled';

export type SupplierPaymentMethod =
  | 'card_to_card'
  | 'bank_transfer'
  | 'cash'
  | 'check'
  | 'pos'
  | 'other';

export interface Supplier {
  id: number;
  name: string;
  contactName: string;
  phone: string;
  address: string;
  notes: string;
  isActive: boolean;
  version: number;
  invoiceCount: number;
  totalPurchased: number;
  totalPaid: number;
  totalBalanceDue: number;
  createdAt: string;
  updatedAt: string;
}

export interface PurchaseItemInput {
  wcProductId?: number | null;
  productName: string;
  sku?: string;
  quantity: number;
  unitPrice: number;
  discountAmount?: number;
}

export interface PurchaseItem {
  id: number;
  purchaseId: number;
  wcProductId: number | null;
  productName: string;
  sku: string;
  quantity: number;
  unitPrice: number;
  discountAmount: number;
  lineTotal: number;
  allocatedShipping: number;
  allocatedOtherCosts: number;
  landedUnitCost: number;
}

export interface PurchaseInvoice {
  id: number;
  supplierId: number;
  supplierName: string;
  invoiceNumber: string;
  purchaseDate: string; // YYYY-MM-DD
  status: PurchaseStatus;
  subtotal: number;
  discountTotal: number;
  shippingCost: number;
  otherCosts: number;
  grandTotal: number;
  paidAmount: number;
  balanceDue: number;
  currency: StoreCurrencyCode;
  notes: string;
  linkedExpenseId: number | null;
  deletedAt: string | null;
  version: number;
  createdBy: number;
  createdByName: string;
  items: PurchaseItem[];
  createdAt: string;
  updatedAt: string;
}

export interface SupplierPayment {
  id: number;
  purchaseId: number;
  supplierId: number;
  supplierName: string;
  invoiceNumber: string;
  amount: number;
  paymentDate: string; // YYYY-MM-DD
  paymentMethod: SupplierPaymentMethod;
  referenceCode: string;
  notes: string;
  deletedAt: string | null;
  version: number;
  createdBy: number;
  createdByName: string;
  createdAt: string;
}

export interface ProductPurchaseHistoryEntry {
  purchaseId: number;
  invoiceNumber: string;
  purchaseDate: string;
  supplierId: number;
  supplierName: string;
  wcProductId: number | null;
  productName: string;
  sku: string;
  quantity: number;
  unitPrice: number;
  landedUnitCost: number;
}

export interface SupplierDebtSummary {
  supplierId: number;
  supplierName: string;
  invoiceCount: number;
  unpaidInvoiceCount: number;
  totalPurchased: number;
  totalPaid: number;
  totalBalanceDue: number;
  lastPurchaseDate: string | null;
}

export interface ProductPurchaseSummary {
  key: string;
  wcProductId: number | null;
  productName: string;
  sku: string;
  totalQuantity: number;
  totalSpend: number;
  invoiceCount: number;
  latestUnitPrice: number;
  latestLandedCost: number;
  previousLandedCost: number | null;
  priceChangePct: number | null;
  minLandedCost: number;
  maxLandedCost: number;
  avgLandedCost: number;
  lastPurchaseDate: string;
  lastSupplierName: string;
}

export interface ProcurementReportSummary {
  totalPurchases: number;
  totalPaid: number;
  totalBalanceDue: number;
  totalShippingCosts: number;
  totalOtherCosts: number;
  totalDiscounts: number;
  invoiceCount: number;
  draftCount: number;
  confirmedCount: number;
  paidCount: number;
  cancelledCount: number;
  unsettledInvoiceCount: number;
  activeSupplierCount: number;
}

// --- Stage 5: Internal Warehouse Ledger, Waste/Discrepancies & WC Reconciliation ---

export type InventoryMovementType =
  | 'purchase_in'
  | 'purchase_reversal'
  | 'order_out'
  | 'return_in'
  | 'waste_out'
  | 'adjustment_in'
  | 'adjustment_out';

export type InventoryMovementDirection = 'in' | 'out';

export type InventoryReferenceType =
  | 'purchase'
  | 'order'
  | 'issue'
  | 'manual'
  | 'correction';

export type InventoryMovementStatus = 'posted' | 'reversed';

export type InventoryIssueType =
  | 'damaged'
  | 'expired'
  | 'shortage'
  | 'count_mismatch'
  | 'entry_error'
  | 'other';

export type InventoryIssueStatus =
  | 'open'
  | 'investigating'
  | 'resolved'
  | 'dismissed';

export interface InventoryMovement {
  id: number;
  wcProductId: number | null;
  productName: string;
  sku: string;
  movementType: InventoryMovementType;
  direction: InventoryMovementDirection;
  quantity: number;
  movementDate: string; // ISO UTC
  movementDay: string; // YYYY-MM-DD (store timezone)
  referenceType: InventoryReferenceType;
  referenceId: number | null;
  referenceCode: string;
  reversesMovementId: number | null;
  status: InventoryMovementStatus;
  notes: string;
  version: number;
  createdBy: number;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
}

export interface InventoryIssue {
  id: number;
  wcProductId: number | null;
  productName: string;
  sku: string;
  issueType: InventoryIssueType;
  quantity: number;
  description: string;
  attachmentId: number | null;
  attachmentUrl: string;
  status: InventoryIssueStatus;
  resolutionNote: string;
  linkedMovementId: number | null;
  reportedAt: string;
  resolvedBy: number | null;
  resolvedByName: string | null;
  resolvedAt: string | null;
  version: number;
  createdBy: number;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
}

export interface OkalaSyncRun {
  id: number;
  status: 'success' | 'partial' | 'error' | string;
  startedAt: string;
  finishedAt: string | null;
  nextExpectedAt: string | null;
  checkedCount: number;
  updatedCount: number;
  stockChangedCount: number;
  errorCount: number;
  summaryText: string;
}

export interface InventoryReconciliationRow {
  wcProductId: number;
  productName: string;
  sku: string;
  category: string;
  internalStock: number;
  wcStock: number | null;
  variance: number | null; // internalStock - wcStock
  totalIn: number;
  totalOut: number;
  wasteQty: number;
  issueCount: number;
  lastMovementAt: string | null;
  salesUnitsInWindow: number;
  hasMovement: boolean;
}

export interface InventoryDailyPoint {
  dateKey: string;
  label: string;
  inQty: number;
  outQty: number;
  wasteQty: number;
  netQty: number;
  movementCount: number;
}

export interface InventoryOverviewSummary {
  totalInQty: number;
  totalOutQty: number;
  totalWasteQty: number;
  totalReturnQty: number;
  discrepancyCount: number;
  openIssueCount: number;
  zeroMovementCount: number;
  slowMovingCount: number;
  totalMovementsCount: number;
}

