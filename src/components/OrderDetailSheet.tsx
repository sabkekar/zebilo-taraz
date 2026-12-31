import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Check,
  CheckSquare,
  Clock,
  Copy,
  History,
  Mail,
  MapPin,
  MessageSquarePlus,
  PackageCheck,
  Phone,
  Plus,
  RefreshCw,
  Truck,
  User,
  X,
} from 'lucide-react';
import type {
  CurrencyUnit,
  InventoryMovement,
  Order,
  OrderFulfillmentType,
  OrderIssue,
  OrderIssueSeverity,
  OrderIssueStatus,
  OrderIssueType,
  OrderOpStatus,
  OrderOps,
  OrderOpsHistoryEntry,
  OrderProfitBreakdown,
  OrderStatus,
  StoreCurrencyCode,
  TaskItem,
  TaskPriority,
  TaskStaffMember,
} from '../types';
import {
  STATUS_LABELS,
  formatCurrency,
  formatJalaliFull,
  formatNumber,
  toPersianDigits,
} from '../utils/analytics';
import {
  ORDER_FULFILLMENT_LABELS,
  ORDER_ISSUE_SEVERITIES,
  ORDER_ISSUE_SEVERITY_LABELS,
  ORDER_ISSUE_STATUS_LABELS,
  ORDER_ISSUE_TYPES,
  ORDER_ISSUE_TYPE_LABELS,
  ORDER_OP_STAGES,
  ORDER_OP_STATUS_LABELS,
  ORDER_SLA_LABELS,
  TERMINAL_ORDER_OP_STATUSES,
  canChangeFulfillmentType,
  formatDurationMinutes,
  isSensitiveOrderOpTransition,
  requiresTransitionReason,
  validateIssueUpdate,
  validateOrderOpTransition,
} from '../utils/orderOps';
import {
  canDispatchOrderStatus,
  getOrderDispatchedProductIds,
} from '../utils/inventory';
import { StatusText } from './StatusText';

export type OrderDetailTab = 'summary' | 'ops' | 'issues' | 'history';

export interface IssueConflictState {
  issueId: number;
  message: string;
  currentIssue: OrderIssue;
}

export interface OpsConflictState {
  orderId: number;
  message: string;
  currentOps: OrderOps;
}

interface OrderDetailSheetProps {
  order: Order | null;
  ops: OrderOps | null;
  issues: OrderIssue[];
  history: OrderOpsHistoryEntry[];
  linkedTasks: TaskItem[];
  staff: TaskStaffMember[];
  initialTab?: OrderDetailTab;
  storeToday?: string;
  currency: CurrencyUnit;
  baseCurrency?: StoreCurrencyCode;
  loadingNotes?: boolean;
  loadingOpsDetails?: boolean;
  opsDetailError?: string | null;
  saving: boolean;
  savingOps: boolean;
  savingIssueId: number | null;
  creatingIssue: boolean;
  creatingTaskForIssueId: number | null;
  opsConflict: OpsConflictState | null;
  issueConflict: IssueConflictState | null;
  onClose: () => void;
  onUpdateStatus: (orderId: number, status: OrderStatus) => Promise<void>;
  onAddNote: (orderId: number, note: string, customerNote: boolean) => Promise<void>;
  onUpdateOps: (
    orderId: number,
    patch: {
      opStatus?: OrderOpStatus;
      fulfillmentType?: OrderFulfillmentType;
      assigneeUserId?: number | null;
      notes?: string;
      reason?: string;
      cancelReason?: string;
    },
  ) => Promise<boolean>;
  onApplyConflictOps: (orderId: number, ops: OrderOps) => void;
  onDismissOpsConflict: () => void;
  onCreateIssue: (
    orderId: number,
    payload: { issueType: OrderIssueType; severity: OrderIssueSeverity; description: string },
  ) => Promise<boolean>;
  onUpdateIssue: (
    orderId: number,
    issueId: number,
    patch: {
      status?: OrderIssueStatus;
      resolutionNote?: string;
      reason?: string;
    },
  ) => Promise<boolean>;
  onApplyConflictIssue: (orderId: number, issue: OrderIssue) => void;
  onDismissIssueConflict: () => void;
  onCreateFollowUpTask: (
    orderId: number,
    payload: {
      issueId: number;
      title: string;
      notes: string;
      taskDate: string;
      priority: TaskPriority;
      assigneeUserId: number | null;
    },
  ) => Promise<boolean>;
  onRefreshOpsTab: (orderId: number) => void;
  orderProfitBreakdown?: OrderProfitBreakdown | null;
  onOpenFinanceForOrder?: (orderId: number) => void;
  warehouseMovements?: InventoryMovement[];
  savingWarehouse?: boolean;
  onDispatchOrderFromWarehouse?: (order: Order) => Promise<void>;
  onReturnOrderItemToWarehouse?: (payload: {
    order: Order;
    wcProductId: number;
    productName: string;
    sku: string;
    quantity: number;
    notes: string;
  }) => Promise<boolean>;
  onNotify: (message: string, tone?: 'success' | 'error') => void;
}

const ACTIONABLE_STATUSES: OrderStatus[] = [
  'pending',
  'on-hold',
  'processing',
  'completed',
  'cancelled',
  'refunded',
];

const SEVERITY_TEXT_STYLES: Record<OrderIssueSeverity, string> = {
  low: 'text-slate-600 dark:text-slate-400',
  medium: 'text-amber-700 dark:text-amber-400',
  high: 'text-orange-700 dark:text-orange-400',
  critical: 'text-rose-700 dark:text-rose-400',
};

const ISSUE_STATUS_STYLES: Record<OrderIssueStatus, string> = {
  open: 'bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800',
  investigating: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800',
  resolved: 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800',
  dismissed: 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700',
};

const TASK_STATUS_LABELS: Record<string, string> = {
  todo: 'برای انجام',
  in_progress: 'در حال انجام',
  done: 'انجام‌شده',
  cancelled: 'لغوشده',
};

function severityToTaskPriority(sev: OrderIssueSeverity): TaskPriority {
  if (sev === 'critical') return 'urgent';
  if (sev === 'high') return 'high';
  if (sev === 'low') return 'low';
  return 'normal';
}

export function OrderDetailSheet({
  order,
  ops,
  issues,
  history,
  linkedTasks,
  staff,
  initialTab = 'summary',
  storeToday,
  currency,
  baseCurrency = 'IRT',
  loadingNotes = false,
  loadingOpsDetails = false,
  opsDetailError = null,
  saving,
  savingOps,
  savingIssueId,
  creatingIssue,
  creatingTaskForIssueId,
  opsConflict,
  issueConflict,
  onClose,
  onUpdateStatus,
  onAddNote,
  onUpdateOps,
  onApplyConflictOps,
  onDismissOpsConflict,
  onCreateIssue,
  onUpdateIssue,
  onApplyConflictIssue,
  onDismissIssueConflict,
  onCreateFollowUpTask,
  onRefreshOpsTab,
  orderProfitBreakdown = null,
  onOpenFinanceForOrder,
  warehouseMovements = [],
  savingWarehouse = false,
  onDispatchOrderFromWarehouse,
  onReturnOrderItemToWarehouse,
  onNotify,
}: OrderDetailSheetProps) {
  const [activeTab, setActiveTab] = useState<OrderDetailTab>(initialTab);

  // WooCommerce note state (preserved 100%)
  const [noteText, setNoteText] = useState('');
  const [customerNote, setCustomerNote] = useState(false);
  const [noteError, setNoteError] = useState('');

  // Internal ops transition confirmation state
  const [pendingStage, setPendingStage] = useState<OrderOpStatus | null>(null);
  const [stageReason, setStageReason] = useState('');
  const [stageError, setStageError] = useState('');

  // Assignee & fulfillment & internal note draft state
  const [assigneeDraft, setAssigneeDraft] = useState<string>('unassigned');
  const [pendingFulfillment, setPendingFulfillment] = useState<OrderFulfillmentType | null>(null);
  const [fulfillmentError, setFulfillmentError] = useState('');
  const [opsNotesDraft, setOpsNotesDraft] = useState('');

  // Issue create state
  const [showNewIssueForm, setShowNewIssueForm] = useState(false);
  const [newIssueType, setNewIssueType] = useState<OrderIssueType>('stock_shortage');
  const [newIssueSeverity, setNewIssueSeverity] = useState<OrderIssueSeverity>('high');
  const [newIssueDesc, setNewIssueDesc] = useState('');
  const [newIssueError, setNewIssueError] = useState('');

  // Issue lifecycle action state
  const [issueAction, setIssueAction] = useState<{
    issueId: number;
    targetStatus: OrderIssueStatus;
    text: string;
    error: string;
  } | null>(null);

  // Follow-up task creation from inside an issue
  const [taskDraft, setTaskDraft] = useState<{
    issueId: number;
    title: string;
    notes: string;
    taskDate: string;
    priority: TaskPriority;
    assigneeUserId: string;
    error: string;
  } | null>(null);

  const todayStr = storeToday || new Date().toISOString().slice(0, 10);

  useEffect(() => {
    setActiveTab(initialTab);
    setNoteText('');
    setCustomerNote(false);
    setNoteError('');
    setPendingStage(null);
    setStageReason('');
    setStageError('');
    setPendingFulfillment(null);
    setFulfillmentError('');
    setShowNewIssueForm(false);
    setNewIssueDesc('');
    setNewIssueError('');
    setIssueAction(null);
    setTaskDraft(null);
  }, [order?.id, initialTab]);

  useEffect(() => {
    if (!ops) return;
    setAssigneeDraft(ops.assigneeUserId !== null ? String(ops.assigneeUserId) : 'unassigned');
    setOpsNotesDraft(ops.notes || '');
  }, [ops?.orderId, ops?.assigneeUserId, ops?.notes, ops?.version]);

  useEffect(() => {
    if (!order) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [order, onClose]);

  if (!order) return null;

  const subtotal = order.items.reduce((sum, item) => sum + item.total, 0);
  const openIssuesCount = issues.filter((i) => i.status === 'open' || i.status === 'investigating').length;

  const handleCopyAddress = async () => {
    const text = [
      `گیرنده: ${order.customerName}`,
      order.customerPhone ? `تلفن: ${order.customerPhone}` : '',
      `شهر: ${order.city}`,
      order.address ? `آدرس: ${order.address}` : '',
      `سفارش: #${order.number}`,
    ]
      .filter(Boolean)
      .join('\n');
    try {
      await navigator.clipboard.writeText(text);
      onNotify('مشخصات گیرنده و آدرس کپی شد.', 'success');
    } catch {
      onNotify('امکان کپی خودکار در این مرورگر وجود ندارد.', 'error');
    }
  };

  const handleSubmitNote = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = noteText.trim();
    if (!trimmed) {
      setNoteError('لطفاً متن یادداشت یا کد رهگیری را وارد کنید.');
      return;
    }
    setNoteError('');
    await onAddNote(order.id, trimmed, customerNote);
    setNoteText('');
    setCustomerNote(false);
  };

  const handleStageButtonClick = async (target: OrderOpStatus) => {
    if (!ops || ops.opStatus === target) return;
    setStageError('');
    const check = validateOrderOpTransition(ops.opStatus, target, ops.fulfillmentType, '___');
    if (!check.ok && !check.requiresReason) {
      setStageError(check.error);
      return;
    }
    if (isSensitiveOrderOpTransition(ops.opStatus, target)) {
      setPendingStage(target);
      setStageReason('');
      return;
    }
    const ok = await onUpdateOps(order.id, { opStatus: target });
    if (ok) {
      setPendingStage(null);
      setStageReason('');
    }
  };

  const handleConfirmPendingStage = async () => {
    if (!ops || !pendingStage) return;
    const check = validateOrderOpTransition(
      ops.opStatus,
      pendingStage,
      ops.fulfillmentType,
      stageReason,
    );
    if (!check.ok) {
      setStageError(check.error);
      return;
    }
    setStageError('');
    const ok = await onUpdateOps(order.id, {
      opStatus: pendingStage,
      reason: stageReason.trim() || undefined,
      cancelReason: pendingStage === 'cancelled' ? stageReason.trim() || undefined : undefined,
    });
    if (ok) {
      setPendingStage(null);
      setStageReason('');
    }
  };

  const handleSaveAssignee = async () => {
    if (!ops) return;
    const nextAssignee = assigneeDraft === 'unassigned' ? null : Number(assigneeDraft);
    await onUpdateOps(order.id, { assigneeUserId: nextAssignee });
  };

  const handleSelectFulfillment = (nextType: OrderFulfillmentType) => {
    if (!ops || ops.fulfillmentType === nextType) return;
    const check = canChangeFulfillmentType(ops.opStatus, nextType);
    if (!check.ok) {
      setFulfillmentError(check.error);
      setPendingFulfillment(null);
      return;
    }
    setFulfillmentError('');
    setPendingFulfillment(nextType);
  };

  const handleConfirmFulfillment = async () => {
    if (!ops || !pendingFulfillment) return;
    const ok = await onUpdateOps(order.id, { fulfillmentType: pendingFulfillment });
    if (ok) {
      setPendingFulfillment(null);
      setFulfillmentError('');
    }
  };

  const handleSaveOpsNotes = async (e: FormEvent) => {
    e.preventDefault();
    await onUpdateOps(order.id, { notes: opsNotesDraft.trim() });
  };

  const handleSubmitNewIssue = async (e: FormEvent) => {
    e.preventDefault();
    const desc = newIssueDesc.trim();
    if (desc.length < 3) {
      setNewIssueError('توضیحات مشکل باید حداقل ۳ کاراکتر باشد.');
      return;
    }
    setNewIssueError('');
    const ok = await onCreateIssue(order.id, {
      issueType: newIssueType,
      severity: newIssueSeverity,
      description: desc,
    });
    if (ok) {
      setNewIssueDesc('');
      setShowNewIssueForm(false);
    }
  };

  const handleStartIssueAction = async (issue: OrderIssue, targetStatus: OrderIssueStatus) => {
    if (targetStatus === 'investigating' && issue.status === 'open') {
      await onUpdateIssue(order.id, issue.id, { status: 'investigating' });
      return;
    }
    setIssueAction({
      issueId: issue.id,
      targetStatus,
      text: '',
      error: '',
    });
  };

  const handleConfirmIssueAction = async (issue: OrderIssue) => {
    if (!issueAction || issueAction.issueId !== issue.id) return;
    const isClosing =
      issueAction.targetStatus === 'resolved' || issueAction.targetStatus === 'dismissed';
    const check = validateIssueUpdate(
      issue.status,
      issueAction.targetStatus,
      isClosing ? issueAction.text : '',
      isClosing ? '' : issueAction.text,
    );
    if (!check.ok) {
      setIssueAction((prev) => (prev ? { ...prev, error: check.error } : null));
      return;
    }
    const ok = await onUpdateIssue(order.id, issue.id, {
      status: issueAction.targetStatus,
      resolutionNote: isClosing ? issueAction.text.trim() : undefined,
      reason: !isClosing ? issueAction.text.trim() : undefined,
    });
    if (ok) {
      setIssueAction(null);
    }
  };

  const handleOpenTaskDraft = (issue: OrderIssue) => {
    setTaskDraft({
      issueId: issue.id,
      title: `پیگیری ${ORDER_ISSUE_TYPE_LABELS[issue.issueType]} سفارش #${order.number}`,
      notes: `${ORDER_ISSUE_TYPE_LABELS[issue.issueType]}: ${issue.description}`,
      taskDate: todayStr,
      priority: severityToTaskPriority(issue.severity),
      assigneeUserId: ops?.assigneeUserId !== null && ops?.assigneeUserId !== undefined
        ? String(ops.assigneeUserId)
        : 'unassigned',
      error: '',
    });
  };

  const handleSubmitTaskDraft = async (e: FormEvent) => {
    e.preventDefault();
    if (!taskDraft) return;
    if (taskDraft.title.trim().length < 2) {
      setTaskDraft((prev) => (prev ? { ...prev, error: 'عنوان وظیفه الزامی است.' } : null));
      return;
    }
    const ok = await onCreateFollowUpTask(order.id, {
      issueId: taskDraft.issueId,
      title: taskDraft.title.trim(),
      notes: taskDraft.notes.trim(),
      taskDate: taskDraft.taskDate || todayStr,
      priority: taskDraft.priority,
      assigneeUserId:
        taskDraft.assigneeUserId === 'unassigned' ? null : Number(taskDraft.assigneeUserId),
    });
    if (ok) {
      setTaskDraft(null);
    }
  };

  const tabs: { key: OrderDetailTab; label: string; badge?: number }[] = [
    { key: 'summary', label: 'خلاصه و ووکامرس' },
    { key: 'ops', label: 'عملیات داخلی' },
    { key: 'issues', label: 'مشکلات', badge: openIssuesCount > 0 ? openIssuesCount : undefined },
    { key: 'history', label: 'تاریخچه' },
  ];

  const matchingOpsConflict = opsConflict && opsConflict.orderId === order.id ? opsConflict : null;
  const matchingIssueConflict =
    issueConflict && issues.some((i) => i.id === issueConflict.issueId) ? issueConflict : null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:justify-start bg-slate-950/50 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="order-sheet-title"
      onClick={onClose}
    >
      <div
        className="w-full max-h-[92dvh] sm:h-full sm:max-h-full sm:max-w-xl flex flex-col bg-white dark:bg-slate-900 rounded-t-3xl sm:rounded-none sm:border-e border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Mobile grab handle */}
        <div className="flex justify-center pt-2.5 pb-1 sm:hidden">
          <div className="h-1 w-10 rounded-full bg-slate-300 dark:bg-slate-700" aria-hidden="true" />
        </div>

        {/* Header */}
        <div className="flex items-start justify-between gap-4 px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <div className="min-w-0">
            <h2
              id="order-sheet-title"
              className="text-lg font-bold text-slate-900 dark:text-slate-100 tabular-nums"
            >
              سفارش #{toPersianDigits(order.number)}
            </h2>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
              <span>{formatJalaliFull(order.dateCreated)}</span>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1">
                <span>ووکامرس:</span>
                <StatusText status={order.status} />
              </span>
              {ops && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-semibold text-teal-700 dark:text-teal-400">
                    عملیات: {ORDER_OP_STATUS_LABELS[ops.opStatus]}
                  </span>
                </>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="بستن جزئیات سفارش"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Clean 4-Tab Bar */}
        <div
          role="tablist"
          aria-label="بخش‌های جزئیات سفارش"
          className="flex items-center gap-1 px-4 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/80 overflow-x-auto no-scrollbar"
        >
          {tabs.map((tab) => {
            const active = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(tab.key)}
                className={`min-h-[38px] px-3 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  active
                    ? 'bg-teal-700 text-white dark:bg-teal-600'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                }`}
              >
                <span>{tab.label}</span>
                {tab.badge !== undefined && (
                  <span
                    className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold tabular-nums leading-none ${
                      active
                        ? 'bg-white/20 text-white'
                        : 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300'
                    }`}
                  >
                    {formatNumber(tab.badge)}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-5 py-5 space-y-6">
          {/* TAB 1: Summary & WooCommerce (100% preserved) */}
          {activeTab === 'summary' && (
            <>
              <section aria-labelledby="order-status-heading">
                <div className="flex items-center justify-between gap-2 mb-2.5">
                  <h3
                    id="order-status-heading"
                    className="text-xs font-semibold text-slate-500 dark:text-slate-400"
                  >
                    تغییر وضعیت سفارش در ووکامرس
                  </h3>
                  <span className="text-[11px] text-slate-400 dark:text-slate-500">
                    مستقل از مرحله عملیات داخلی
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {ACTIONABLE_STATUSES.map((status) => {
                    const active = order.status === status;
                    return (
                      <button
                        key={status}
                        type="button"
                        disabled={saving || active}
                        onClick={() => void onUpdateStatus(order.id, status)}
                        className={`min-h-[44px] px-3 py-2 rounded-xl text-xs font-medium border flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:cursor-default ${
                          active
                            ? 'bg-teal-700 text-white border-teal-700 dark:bg-teal-600 dark:border-teal-600'
                            : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100 dark:bg-slate-800/70 dark:text-slate-200 dark:border-slate-700 dark:hover:bg-slate-800'
                        }`}
                      >
                        {active && <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
                        <span className="whitespace-nowrap">{STATUS_LABELS[status]}</span>
                      </button>
                    );
                  })}
                </div>
              </section>

              <section className="pt-5 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                    اطلاعات مشتری و ارسال
                  </h3>
                  <button
                    type="button"
                    onClick={() => void handleCopyAddress()}
                    className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Copy className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>کپی آدرس پستی</span>
                  </button>
                </div>
                <div className="space-y-2.5 text-sm">
                  <div className="flex items-center justify-between gap-3">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {order.customerName}
                    </span>
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      {order.paymentMethodTitle}
                    </span>
                  </div>

                  {order.customerPhone && (
                    <a
                      href={`tel:${order.customerPhone.replace(/[^\d+]/g, '')}`}
                      className="min-h-[44px] flex items-center gap-2.5 text-teal-700 dark:text-teal-400 hover:underline"
                    >
                      <Phone className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span className="font-mono-code text-sm" dir="ltr">
                        {order.customerPhone}
                      </span>
                    </a>
                  )}

                  {order.customerEmail && (
                    <div className="flex items-center gap-2.5 text-slate-600 dark:text-slate-300 text-xs">
                      <Mail className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
                      <span className="font-mono-code truncate" dir="ltr">
                        {order.customerEmail}
                      </span>
                    </div>
                  )}

                  <div className="flex items-start gap-2.5 text-slate-600 dark:text-slate-300 text-xs leading-6">
                    <MapPin className="h-4 w-4 shrink-0 text-slate-400 mt-1" aria-hidden="true" />
                    <span>
                      {order.city}
                      {order.address ? `، ${order.address}` : ''}
                    </span>
                  </div>
                </div>
              </section>

              <section className="pt-5 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  اقلام سفارش ({formatNumber(order.items.reduce((s, i) => s + i.quantity, 0))} عدد)
                </h3>
                <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                  {order.items.map((item, idx) => (
                    <li
                      key={`${item.productId}-${idx}`}
                      className="py-3 flex items-start justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                          {item.name}
                        </p>
                        <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                          {formatNumber(item.quantity)} ×{' '}
                          {formatCurrency(item.price, currency, baseCurrency)}
                        </p>
                      </div>
                      <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 tabular-nums whitespace-nowrap shrink-0">
                        {formatCurrency(item.total, currency, baseCurrency)}
                      </span>
                    </li>
                  ))}
                </ul>

                <dl className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2 text-xs">
                  <div className="flex justify-between text-slate-600 dark:text-slate-400">
                    <dt>جمع اقلام</dt>
                    <dd className="tabular-nums">{formatCurrency(subtotal, currency, baseCurrency)}</dd>
                  </div>
                  {order.discountTotal > 0 && (
                    <div className="flex justify-between text-emerald-700 dark:text-emerald-400">
                      <dt>تخفیف</dt>
                      <dd className="tabular-nums">
                        -{formatCurrency(order.discountTotal, currency, baseCurrency)}
                      </dd>
                    </div>
                  )}
                  <div className="flex justify-between text-slate-600 dark:text-slate-400">
                    <dt>هزینه ارسال</dt>
                    <dd className="tabular-nums">
                      {order.shippingTotal === 0
                        ? 'رایگان'
                        : formatCurrency(order.shippingTotal, currency, baseCurrency)}
                    </dd>
                  </div>
                  {order.refundedTotal > 0 && (
                    <div className="flex justify-between text-rose-700 dark:text-rose-400">
                      <dt>مبلغ مسترد شده</dt>
                      <dd className="tabular-nums">
                        -{formatCurrency(order.refundedTotal, currency, baseCurrency)}
                      </dd>
                    </div>
                  )}
                  <div className="flex justify-between pt-2 border-t border-slate-200 dark:border-slate-700 text-sm font-bold text-slate-900 dark:text-slate-100">
                    <dt>مبلغ نهایی سفارش</dt>
                    <dd className="tabular-nums">{formatCurrency(order.total, currency, baseCurrency)}</dd>
                  </div>
                </dl>

                {orderProfitBreakdown && (
                  <div className="mt-4 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80 space-y-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-800 dark:text-slate-200">
                        تحلیل سود سفارش
                      </span>
                      {onOpenFinanceForOrder && (
                        <button
                          type="button"
                          onClick={() => onOpenFinanceForOrder(order.id)}
                          className="text-[11px] font-medium text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
                        >
                          مدیریت در بخش مالی
                        </button>
                      )}
                    </div>
                    <dl className="space-y-1.5">
                      <div className="flex justify-between text-slate-600 dark:text-slate-400">
                        <dt>بهای تمام‌شده کالاها</dt>
                        <dd className="tabular-nums font-medium text-slate-900 dark:text-slate-100">
                          {orderProfitBreakdown.cogsComplete && orderProfitBreakdown.cogsTotal !== null
                            ? formatCurrency(orderProfitBreakdown.cogsTotal, currency, baseCurrency)
                            : 'بهای تمام‌شده ناقص'}
                        </dd>
                      </div>
                      <div className="flex justify-between text-slate-600 dark:text-slate-400">
                        <dt>هزینه‌های مستقیم جانبی</dt>
                        <dd className="tabular-nums">
                          {formatCurrency(orderProfitBreakdown.totalDirectExtraCosts, currency, baseCurrency)}
                        </dd>
                      </div>
                      <div className="flex justify-between text-slate-600 dark:text-slate-400">
                        <dt>سود ناخالص</dt>
                        <dd className="tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                          {orderProfitBreakdown.grossProfit !== null
                            ? formatCurrency(orderProfitBreakdown.grossProfit, currency, baseCurrency)
                            : 'ناقص'}
                        </dd>
                      </div>
                      <div className="flex justify-between pt-1.5 border-t border-slate-200 dark:border-slate-700 font-bold">
                        <dt className="text-slate-800 dark:text-slate-200">سود خالص تخمینی</dt>
                        <dd
                          className={`tabular-nums ${
                            orderProfitBreakdown.netProfitEstimate === null
                              ? 'text-amber-700 dark:text-amber-400 font-medium'
                              : orderProfitBreakdown.netProfitEstimate < 0
                                ? 'text-rose-700 dark:text-rose-400'
                                : 'text-emerald-700 dark:text-emerald-400'
                          }`}
                        >
                          {orderProfitBreakdown.netProfitEstimate !== null
                            ? formatCurrency(orderProfitBreakdown.netProfitEstimate, currency, baseCurrency)
                            : 'ناقص (نیاز به قیمت خرید)'}
                        </dd>
                      </div>
                    </dl>
                  </div>
                )}
              </section>

              <section className="pt-5 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  یادداشت‌های سفارش و کد رهگیری
                </h3>
                {loadingNotes && (
                  <p className="text-xs text-slate-400 dark:text-slate-500">
                    در حال دریافت یادداشت‌ها از ووکامرس...
                  </p>
                )}
                {order.notes.length > 0 && (
                  <ul className="space-y-2">
                    {order.notes.map((note) => (
                      <li
                        key={note.id}
                        className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 text-xs text-slate-700 dark:text-slate-200 space-y-1"
                      >
                        <p className="leading-5">{note.text}</p>
                        <p className="text-[11px] text-slate-400 dark:text-slate-500">
                          {formatJalaliFull(note.createdAt)} ·{' '}
                          {note.customerNote ? 'ارسال‌شده برای مشتری' : 'یادداشت داخلی'}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}

                <form onSubmit={(e) => void handleSubmitNote(e)} className="space-y-2.5">
                  <label htmlFor="order-note-input" className="sr-only">
                    افزودن یادداشت سفارش
                  </label>
                  <textarea
                    id="order-note-input"
                    rows={2}
                    value={noteText}
                    onChange={(e) => setNoteText(e.target.value)}
                    placeholder="مثال: کد رهگیری تیپاکس یا توضیح ارسال..."
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600/40 focus:border-teal-600"
                  />
                  <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={customerNote}
                      onChange={(e) => setCustomerNote(e.target.checked)}
                      className="h-4 w-4 rounded accent-teal-700"
                    />
                    <span>نمایش این یادداشت برای مشتری در ووکامرس</span>
                  </label>
                  {noteError && (
                    <p className="text-xs text-rose-600 dark:text-rose-400">{noteError}</p>
                  )}
                  <button
                    type="submit"
                    disabled={saving}
                    className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white text-sm font-medium flex items-center justify-center gap-2 transition-colors disabled:opacity-60 cursor-pointer"
                  >
                    <MessageSquarePlus className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{customerNote ? 'ثبت و ارسال به مشتری' : 'ثبت یادداشت داخلی'}</span>
                  </button>
                </form>
              </section>
            </>
          )}

          {/* TAB 2: Internal Operations */}
          {activeTab === 'ops' && (
            <>
              {loadingOpsDetails && !ops && (
                <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                  در حال دریافت اطلاعات عملیات سفارش...
                </div>
              )}

              {!ops && !loadingOpsDetails && (
                <div className="p-6 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 text-center space-y-3">
                  <p className={`text-xs ${opsDetailError ? 'text-rose-700 dark:text-rose-300 font-medium' : 'text-slate-600 dark:text-slate-300'}`}>
                    {opsDetailError || 'اطلاعات عملیات داخلی برای این سفارش بارگذاری نشده است.'}
                  </p>
                  <button
                    type="button"
                    onClick={() => onRefreshOpsTab(order.id)}
                    className="min-h-[40px] px-4 rounded-xl bg-teal-700 text-white text-xs font-medium inline-flex items-center gap-2 cursor-pointer"
                  >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>تلاش مجدد</span>
                  </button>
                </div>
              )}

              {ops && opsDetailError && !loadingOpsDetails && (
                <div
                  role="alert"
                  className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 flex items-center justify-between gap-3 text-xs text-amber-900 dark:text-amber-200"
                >
                  <span>{opsDetailError}</span>
                  <button
                    type="button"
                    onClick={() => onRefreshOpsTab(order.id)}
                    className="shrink-0 min-h-[32px] px-2.5 rounded-lg border border-amber-300 dark:border-amber-700 font-medium hover:bg-amber-100 dark:hover:bg-amber-900/40 cursor-pointer"
                  >
                    تلاش مجدد
                  </button>
                </div>
              )}

              {ops && (
                <div className="space-y-6">
                  {/* 409 Conflict Banner */}
                  {matchingOpsConflict && (
                    <div
                      role="alert"
                      className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 space-y-2 text-xs text-rose-900 dark:text-rose-200"
                    >
                      <p className="font-bold flex items-center gap-1.5">
                        <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>تعارض نسخه (کد ۴۰۹)</span>
                      </p>
                      <p>{matchingOpsConflict.message}</p>
                      <p className="tabular-nums">
                        وضعیت فعلی سرور: <strong>{ORDER_OP_STATUS_LABELS[matchingOpsConflict.currentOps.opStatus]}</strong> ·
                        نسخه {formatNumber(matchingOpsConflict.currentOps.version)}
                      </p>
                      <div className="flex items-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() =>
                            onApplyConflictOps(order.id, matchingOpsConflict.currentOps)
                          }
                          className="min-h-[36px] px-3 rounded-lg bg-rose-700 text-white font-medium cursor-pointer"
                        >
                          به‌روزرسانی با وضعیت سرور
                        </button>
                        <button
                          type="button"
                          onClick={onDismissOpsConflict}
                          className="min-h-[36px] px-3 rounded-lg border border-rose-300 dark:border-rose-700 text-rose-800 dark:text-rose-200 cursor-pointer"
                        >
                          بستن
                        </button>
                      </div>
                    </div>
                  )}

                  {/* SLA & Version Summary */}
                  <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div className="flex items-center gap-2">
                      <Clock
                        className={`h-4 w-4 shrink-0 ${
                          ops.alertLevel === 'overdue'
                            ? 'text-rose-600 dark:text-rose-400'
                            : ops.alertLevel === 'warning'
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-teal-600 dark:text-teal-400'
                        }`}
                        aria-hidden="true"
                      />
                      <div>
                        <p className="font-semibold text-slate-900 dark:text-slate-100">
                          {TERMINAL_ORDER_OP_STATUSES.has(ops.opStatus)
                            ? 'سفارش در مرحله نهایی'
                            : `توقف در مرحله فعلی: ${formatDurationMinutes(ops.stageElapsedMinutes)}`}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          وضعیت SLA: {ORDER_SLA_LABELS[ops.alertLevel]} · نسخه رکورد:{' '}
                          {formatNumber(ops.version)}
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* Internal Op Status Transitions */}
                  <section className="space-y-2.5">
                    <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                      تغییر مرحله داخلی سفارش
                    </h3>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {ORDER_OP_STAGES.map((stage) => {
                        const active = ops.opStatus === stage;
                        const check = validateOrderOpTransition(
                          ops.opStatus,
                          stage,
                          ops.fulfillmentType,
                          '___',
                        );
                        const allowed = active || check.ok || Boolean(check.requiresReason);
                        return (
                          <button
                            key={stage}
                            type="button"
                            disabled={savingOps || active || !allowed}
                            onClick={() => void handleStageButtonClick(stage)}
                            title={!allowed ? check.error : undefined}
                            className={`min-h-[44px] px-2.5 py-2 rounded-xl text-xs font-medium border flex items-center justify-center gap-1.5 transition-colors ${
                              active
                                ? 'bg-teal-700 text-white border-teal-700 dark:bg-teal-600 dark:border-teal-600 cursor-default'
                                : allowed
                                  ? 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50 dark:bg-slate-800/70 dark:text-slate-200 dark:border-slate-700 dark:hover:bg-slate-800 cursor-pointer'
                                  : 'bg-slate-50 text-slate-400 border-slate-200/70 dark:bg-slate-900 dark:text-slate-600 dark:border-slate-800 cursor-not-allowed'
                            }`}
                          >
                            {active && <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
                            <span className="truncate">{ORDER_OP_STATUS_LABELS[stage]}</span>
                          </button>
                        );
                      })}
                    </div>

                    {pendingStage && (
                      <div className="p-3.5 rounded-2xl border border-amber-200 dark:border-amber-800 bg-amber-50/80 dark:bg-amber-950/30 space-y-2.5">
                        <p className="text-xs text-amber-900 dark:text-amber-200 leading-5">
                          {pendingStage === 'cancelled'
                            ? 'تأیید لغو داخلی: وضعیت ووکامرس تغییر نمی‌کند و ایمیلی برای مشتری ارسال نمی‌شود.'
                            : `بازگشایی سفارش از «${ORDER_OP_STATUS_LABELS[ops.opStatus]}» به «${ORDER_OP_STATUS_LABELS[pendingStage]}» — ثبت دلیل الزامی است.`}
                        </p>
                        <textarea
                          rows={2}
                          value={stageReason}
                          onChange={(e) => {
                            setStageReason(e.target.value);
                            setStageError('');
                          }}
                          placeholder={
                            requiresTransitionReason(ops.opStatus, pendingStage)
                              ? 'دلیل بازگشایی (حداقل ۳ کاراکتر)...'
                              : 'دلیل لغو (اختیاری)...'
                          }
                          className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                        />
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={savingOps}
                            onClick={() => void handleConfirmPendingStage()}
                            className={`min-h-[40px] px-4 rounded-xl text-white text-xs font-semibold cursor-pointer disabled:opacity-60 ${
                              pendingStage === 'cancelled'
                                ? 'bg-rose-700 hover:bg-rose-800'
                                : 'bg-teal-700 hover:bg-teal-800'
                            }`}
                          >
                            تأیید انتقال
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setPendingStage(null);
                              setStageError('');
                            }}
                            className="min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-200 cursor-pointer"
                          >
                            انصراف
                          </button>
                        </div>
                      </div>
                    )}

                    {stageError && (
                      <p className="text-xs text-rose-600 dark:text-rose-400">{stageError}</p>
                    )}
                  </section>

                  {/* Assignee Selector */}
                  <section className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                    <label
                      htmlFor="ops-assignee-select"
                      className="text-xs font-semibold text-slate-500 dark:text-slate-400 flex items-center gap-1.5"
                    >
                      <User className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>مسئول سفارش</span>
                    </label>
                    <div className="flex items-center gap-2">
                      <select
                        id="ops-assignee-select"
                        value={assigneeDraft}
                        onChange={(e) => setAssigneeDraft(e.target.value)}
                        className="flex-1 min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-slate-100"
                      >
                        <option value="unassigned">بدون مسئول</option>
                        {staff.map((member) => (
                          <option key={member.id} value={String(member.id)}>
                            {member.displayName}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={savingOps}
                        onClick={() => void handleSaveAssignee()}
                        className="min-h-[44px] px-4 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white text-xs font-semibold cursor-pointer disabled:opacity-60 whitespace-nowrap"
                      >
                        ذخیره
                      </button>
                    </div>
                  </section>

                  {/* Fulfillment Type Switcher */}
                  <section className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                    <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                      <Truck className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>روش تحویل</span>
                    </h3>
                    <div className="grid grid-cols-2 gap-2">
                      {(['delivery', 'pickup'] as OrderFulfillmentType[]).map((type) => {
                        const active = ops.fulfillmentType === type;
                        return (
                          <button
                            key={type}
                            type="button"
                            disabled={savingOps || active}
                            onClick={() => handleSelectFulfillment(type)}
                            className={`min-h-[44px] px-3 rounded-xl border text-xs font-semibold transition-colors ${
                              active
                                ? 'bg-teal-700 text-white border-teal-700 dark:bg-teal-600 dark:border-teal-600 cursor-default'
                                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700 cursor-pointer'
                            }`}
                          >
                            {ORDER_FULFILLMENT_LABELS[type]}
                          </button>
                        );
                      })}
                    </div>

                    {pendingFulfillment && (
                      <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 space-y-2 text-xs">
                        <p className="text-amber-900 dark:text-amber-200">
                          آیا روش تحویل سفارش به{' '}
                          <strong>{ORDER_FULFILLMENT_LABELS[pendingFulfillment]}</strong> تغییر کند؟
                        </p>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={savingOps}
                            onClick={() => void handleConfirmFulfillment()}
                            className="min-h-[38px] px-3.5 rounded-lg bg-teal-700 text-white font-semibold cursor-pointer disabled:opacity-60"
                          >
                            تأیید تغییر
                          </button>
                          <button
                            type="button"
                            onClick={() => setPendingFulfillment(null)}
                            className="min-h-[38px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer"
                          >
                            انصراف
                          </button>
                        </div>
                      </div>
                    )}

                    {fulfillmentError && (
                      <p className="text-xs text-rose-600 dark:text-rose-400">{fulfillmentError}</p>
                    )}
                  </section>

                  {/* Durations & Write-Once Milestone Timestamps */}
                  <section className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
                    <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                      زمان‌بندی و مدت‌های عملیاتی
                    </h3>
                    <div className="grid grid-cols-2 gap-2.5">
                      <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">مدت آماده‌سازی</p>
                        <p className="mt-1 text-sm font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                          {formatDurationMinutes(ops.prepMinutes)}
                        </p>
                      </div>
                      <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">مدت ارسال</p>
                        <p className="mt-1 text-sm font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                          {ops.fulfillmentType === 'pickup'
                            ? '—'
                            : formatDurationMinutes(ops.deliveryMinutes)}
                        </p>
                      </div>
                    </div>

                    <dl className="space-y-1.5 text-xs">
                      {[
                        { label: 'اولین شروع عملیات', value: ops.opStartedAt },
                        { label: 'اولین آماده تحویل', value: ops.opReadyAt },
                        {
                          label: 'اولین خروج برای ارسال',
                          value: ops.fulfillmentType === 'pickup' ? null : ops.opOutForDeliveryAt,
                        },
                        { label: 'اولین تحویل نهایی', value: ops.opDeliveredAt },
                        { label: 'اولین لغو داخلی', value: ops.opCancelledAt },
                      ].map((row) => (
                        <div
                          key={row.label}
                          className="flex items-center justify-between gap-3 py-1.5 border-b border-slate-100 dark:border-slate-800 last:border-b-0"
                        >
                          <dt className="text-slate-500 dark:text-slate-400">{row.label}</dt>
                          <dd className="text-slate-800 dark:text-slate-200 tabular-nums text-left">
                            {row.value ? formatJalaliFull(row.value) : '—'}
                          </dd>
                        </div>
                      ))}
                    </dl>
                    <p className="text-[11px] text-slate-400 dark:text-slate-500">
                      زمان‌های اولین ورود به هر مرحله پس از بازگشایی سفارش حفظ و بازنویسی نمی‌شوند.
                    </p>
                  </section>

                  {/* Internal Ops Notes */}
                  <section className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                    <form onSubmit={(e) => void handleSaveOpsNotes(e)} className="space-y-2.5">
                      <label
                        htmlFor="ops-internal-notes"
                        className="block text-xs font-semibold text-slate-500 dark:text-slate-400"
                      >
                        یادداشت داخلی عملیات
                      </label>
                      <textarea
                        id="ops-internal-notes"
                        rows={2}
                        value={opsNotesDraft}
                        onChange={(e) => setOpsNotesDraft(e.target.value)}
                        placeholder="توضیحات بسته‌بندی، هماهنگی پیک یا نکات داخلی..."
                        className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
                      />
                      <button
                        type="submit"
                        disabled={savingOps}
                        className="min-h-[42px] px-4 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                      >
                        ذخیره یادداشت عملیات
                      </button>
                    </form>
                  </section>

                  {/* Internal Warehouse Dispatch / Return (independent of WC stock) */}
                  {onDispatchOrderFromWarehouse && (
                    <section className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                          <PackageCheck className="h-3.5 w-3.5 text-teal-600" aria-hidden="true" />
                          <span>گردش انبار داخلی (مستقل از موجودی ووکامرس)</span>
                        </h3>
                      </div>
                      {(() => {
                        const allowed = canDispatchOrderStatus(ops.opStatus);
                        const dispatchedSet = getOrderDispatchedProductIds(order.id, warehouseMovements ?? []);
                        const allDispatched =
                          order.items.length > 0 && order.items.every((it) => dispatchedSet.has(it.productId));
                        return (
                          <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-2.5 text-xs">
                            <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-5">
                              {allDispatched
                                ? 'خروج تمامی اقلام این سفارش در دفتر انبار داخلی ثبت شده است.'
                                : !allowed
                                  ? 'برای ثبت خروج کالا، ابتدا وضعیت عملیات را از «جدید» یا «لغوشده» تغییر دهید.'
                                  : 'با ثبت خروج، اقلام فقط در دفتر داخلی تراز کسر می‌شوند و موجودی ووکامرس تغییر نمی‌کند.'}
                            </p>
                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                disabled={savingWarehouse || !allowed || allDispatched}
                                onClick={() => void onDispatchOrderFromWarehouse(order)}
                                className="min-h-[38px] px-3.5 rounded-xl bg-indigo-700 hover:bg-indigo-800 text-white text-xs font-semibold disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
                              >
                                {allDispatched ? 'خروج انبار ثبت شده' : 'ثبت خروج از انبار داخلی'}
                              </button>
                              {onReturnOrderItemToWarehouse && order.items.length > 0 && (
                                <button
                                  type="button"
                                  disabled={savingWarehouse}
                                  onClick={() => {
                                    const first = order.items[0];
                                    void onReturnOrderItemToWarehouse({
                                      order,
                                      wcProductId: first.productId,
                                      productName: first.name,
                                      sku: '',
                                      quantity: 1,
                                      notes: `برگشت ۱ عدد از سفارش #${order.number}`,
                                    });
                                  }}
                                  className="min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                >
                                  برگشت ۱ عدد از «{order.items[0].name.slice(0, 20)}»
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })()}
                    </section>
                  )}

                  {/* Linked Tasks */}
                  <section className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                        <CheckSquare className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>وظایف مرتبط با سفارش ({formatNumber(linkedTasks.length)})</span>
                      </h3>
                    </div>
                    {linkedTasks.length === 0 ? (
                      <p className="text-xs text-slate-400 dark:text-slate-500">
                        هنوز وظیفه‌ای به این سفارش متصل نشده است. می‌توانید از تب «مشکلات» وظیفه پیگیری ایجاد کنید.
                      </p>
                    ) : (
                      <ul className="space-y-2">
                        {linkedTasks.map((task) => (
                          <li
                            key={task.id}
                            className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs space-y-1"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-slate-900 dark:text-slate-100">
                                {task.title}
                              </span>
                              <span className="text-[11px] text-teal-700 dark:text-teal-400 shrink-0">
                                {TASK_STATUS_LABELS[task.status] ?? task.status}
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">
                              {task.assigneeName || 'بدون مسئول'} · تاریخ: {task.taskDate}
                            </p>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                </div>
              )}
            </>
          )}

          {/* TAB 3: Order Issues */}
          {activeTab === 'issues' && (
            <div className="space-y-4">
              {matchingIssueConflict && (
                <div
                  role="alert"
                  className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-900 dark:text-rose-200 space-y-2"
                >
                  <p className="font-bold">تعارض نسخه در مشکل #{toPersianDigits(matchingIssueConflict.issueId)}</p>
                  <p>{matchingIssueConflict.message}</p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        onApplyConflictIssue(order.id, matchingIssueConflict.currentIssue)
                      }
                      className="min-h-[34px] px-3 rounded-lg bg-rose-700 text-white font-medium cursor-pointer"
                    >
                      به‌روزرسانی از سرور
                    </button>
                    <button
                      type="button"
                      onClick={onDismissIssueConflict}
                      className="min-h-[34px] px-3 rounded-lg border border-rose-300 dark:border-rose-700 cursor-pointer"
                    >
                      بستن
                    </button>
                  </div>
                </div>
              )}

              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  مشکلات ثبت‌شده ({formatNumber(issues.length)})
                </h3>
                <button
                  type="button"
                  onClick={() => setShowNewIssueForm((prev) => !prev)}
                  className="min-h-[38px] px-3 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{showNewIssueForm ? 'بستن فرم' : 'ثبت مشکل جدید'}</span>
                </button>
              </div>

              {showNewIssueForm && (
                <form
                  onSubmit={(e) => void handleSubmitNewIssue(e)}
                  className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-3"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label htmlFor="new-issue-type" className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                        نوع مشکل
                      </label>
                      <select
                        id="new-issue-type"
                        value={newIssueType}
                        onChange={(e) => setNewIssueType(e.target.value as OrderIssueType)}
                        className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100"
                      >
                        {ORDER_ISSUE_TYPES.map((typeKey) => (
                          <option key={typeKey} value={typeKey}>
                            {ORDER_ISSUE_TYPE_LABELS[typeKey]}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="new-issue-severity" className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                        اهمیت
                      </label>
                      <select
                        id="new-issue-severity"
                        value={newIssueSeverity}
                        onChange={(e) => setNewIssueSeverity(e.target.value as OrderIssueSeverity)}
                        className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100"
                      >
                        {ORDER_ISSUE_SEVERITIES.map((sev) => (
                          <option key={sev} value={sev}>
                            {ORDER_ISSUE_SEVERITY_LABELS[sev]}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div>
                    <label htmlFor="new-issue-desc" className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                      توضیحات مشکل
                    </label>
                    <textarea
                      id="new-issue-desc"
                      rows={2}
                      value={newIssueDesc}
                      onChange={(e) => {
                        setNewIssueDesc(e.target.value);
                        setNewIssueError('');
                      }}
                      placeholder="شرح دقیق مشکل پیش‌آمده برای پیگیری..."
                      className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  {newIssueError && (
                    <p className="text-xs text-rose-600 dark:text-rose-400">{newIssueError}</p>
                  )}
                  <button
                    type="submit"
                    disabled={creatingIssue}
                    className="w-full min-h-[42px] rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                  >
                    {creatingIssue ? 'در حال ثبت مشکل...' : 'ثبت مشکل روی سفارش'}
                  </button>
                </form>
              )}

              {issues.length === 0 ? (
                <div className="p-8 rounded-2xl bg-slate-50 dark:bg-slate-800/40 border border-dashed border-slate-300 dark:border-slate-700 text-center text-xs text-slate-500 dark:text-slate-400">
                  مشکلی برای این سفارش ثبت نشده است.
                </div>
              ) : (
                <ul className="space-y-3">
                  {issues.map((issue) => {
                    const isClosed = issue.status === 'resolved' || issue.status === 'dismissed';
                    const isBusy = savingIssueId === issue.id;
                    const activeAction = issueAction?.issueId === issue.id ? issueAction : null;
                    const activeTaskDraft = taskDraft?.issueId === issue.id ? taskDraft : null;

                    return (
                      <li
                        key={issue.id}
                        className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="space-y-0.5">
                            <p className="text-sm font-bold text-slate-900 dark:text-slate-100">
                              {ORDER_ISSUE_TYPE_LABELS[issue.issueType]}
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">
                              اهمیت:{' '}
                              <span className={`font-semibold ${SEVERITY_TEXT_STYLES[issue.severity]}`}>
                                {ORDER_ISSUE_SEVERITY_LABELS[issue.severity]}
                              </span>{' '}
                              · ثبت توسط {issue.createdByName}
                              {issue.createdAt ? ` · ${formatJalaliFull(issue.createdAt)}` : ''}
                            </p>
                          </div>
                          <span
                            className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold ${ISSUE_STATUS_STYLES[issue.status]}`}
                          >
                            {ORDER_ISSUE_STATUS_LABELS[issue.status]}
                          </span>
                        </div>

                        <p className="text-xs text-slate-700 dark:text-slate-300 leading-6">
                          {issue.description}
                        </p>

                        {issue.resolutionNote && (
                          <div className="p-2.5 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 text-xs text-emerald-900 dark:text-emerald-200">
                            <span className="font-semibold">نتیجه نهایی: </span>
                            {issue.resolutionNote}
                            {issue.resolvedByName && (
                              <span className="block text-[11px] text-emerald-700 dark:text-emerald-400 mt-0.5">
                                بسته شده توسط {issue.resolvedByName}
                                {issue.resolvedAt ? ` · ${formatJalaliFull(issue.resolvedAt)}` : ''}
                              </span>
                            )}
                          </div>
                        )}

                        {/* Lifecycle Action Buttons */}
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          {issue.status === 'open' && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleStartIssueAction(issue, 'investigating')}
                              className="min-h-[36px] px-3 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 text-xs font-medium cursor-pointer disabled:opacity-60"
                            >
                              شروع پیگیری
                            </button>
                          )}
                          {!isClosed && (
                            <>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleStartIssueAction(issue, 'resolved')}
                                className="min-h-[36px] px-3 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-medium cursor-pointer disabled:opacity-60"
                              >
                                حل‌شده
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleStartIssueAction(issue, 'dismissed')}
                                className="min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 text-xs font-medium cursor-pointer disabled:opacity-60"
                              >
                                ردشده
                              </button>
                            </>
                          )}
                          {isClosed && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleStartIssueAction(issue, 'open')}
                              className="min-h-[36px] px-3 rounded-lg border border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-300 text-xs font-medium cursor-pointer disabled:opacity-60"
                            >
                              بازگشایی مشکل
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() =>
                              activeTaskDraft ? setTaskDraft(null) : handleOpenTaskDraft(issue)
                            }
                            className="min-h-[36px] px-3 rounded-lg border border-teal-200 dark:border-teal-800 text-teal-700 dark:text-teal-300 hover:bg-teal-50 dark:hover:bg-teal-950/40 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <CheckSquare className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>ایجاد وظیفه پیگیری</span>
                          </button>
                        </div>

                        {/* Inline Resolution / Reopen Form */}
                        {activeAction && (
                          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-2">
                            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                              {activeAction.targetStatus === 'open'
                                ? 'دلیل بازگشایی مشکل (الزامی، حداقل ۳ کاراکتر)'
                                : `نتیجه نهایی برای وضعیت «${ORDER_ISSUE_STATUS_LABELS[activeAction.targetStatus]}» (الزامی، حداقل ۲ کاراکتر)`}
                            </label>
                            <textarea
                              rows={2}
                              value={activeAction.text}
                              onChange={(e) =>
                                setIssueAction((prev) =>
                                  prev ? { ...prev, text: e.target.value, error: '' } : null,
                                )
                              }
                              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                            />
                            {activeAction.error && (
                              <p className="text-xs text-rose-600 dark:text-rose-400">
                                {activeAction.error}
                              </p>
                            )}
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleConfirmIssueAction(issue)}
                                className="min-h-[38px] px-3.5 rounded-lg bg-teal-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                              >
                                ثبت تغییر وضعیت
                              </button>
                              <button
                                type="button"
                                onClick={() => setIssueAction(null)}
                                className="min-h-[38px] px-3 rounded-lg border border-slate-300 dark:border-slate-600 text-xs cursor-pointer"
                              >
                                انصراف
                              </button>
                            </div>
                          </div>
                        )}

                        {/* Inline Follow-Up Task Form */}
                        {activeTaskDraft && (
                          <form
                            onSubmit={(e) => void handleSubmitTaskDraft(e)}
                            className="p-3.5 rounded-xl bg-teal-50/70 dark:bg-teal-950/30 border border-teal-200 dark:border-teal-800 space-y-2.5"
                          >
                            <p className="text-xs font-bold text-teal-900 dark:text-teal-200">
                              ایجاد وظیفه پیگیری متصل به سفارش #{toPersianDigits(order.number)}
                            </p>
                            <input
                              type="text"
                              value={activeTaskDraft.title}
                              onChange={(e) =>
                                setTaskDraft((prev) =>
                                  prev ? { ...prev, title: e.target.value, error: '' } : null,
                                )
                              }
                              placeholder="عنوان وظیفه"
                              className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100"
                            />
                            <textarea
                              rows={2}
                              value={activeTaskDraft.notes}
                              onChange={(e) =>
                                setTaskDraft((prev) =>
                                  prev ? { ...prev, notes: e.target.value } : null,
                                )
                              }
                              placeholder="توضیحات وظیفه..."
                              className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100"
                            />
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              <input
                                type="date"
                                value={activeTaskDraft.taskDate}
                                onChange={(e) =>
                                  setTaskDraft((prev) =>
                                    prev ? { ...prev, taskDate: e.target.value } : null,
                                  )
                                }
                                className="min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100"
                              />
                              <select
                                value={activeTaskDraft.assigneeUserId}
                                onChange={(e) =>
                                  setTaskDraft((prev) =>
                                    prev ? { ...prev, assigneeUserId: e.target.value } : null,
                                  )
                                }
                                className="min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100"
                              >
                                <option value="unassigned">بدون مسئول</option>
                                {staff.map((m) => (
                                  <option key={m.id} value={String(m.id)}>
                                    {m.displayName}
                                  </option>
                                ))}
                              </select>
                            </div>
                            {activeTaskDraft.error && (
                              <p className="text-xs text-rose-600 dark:text-rose-400">
                                {activeTaskDraft.error}
                              </p>
                            )}
                            <div className="flex items-center gap-2">
                              <button
                                type="submit"
                                disabled={creatingTaskForIssueId === issue.id}
                                className="min-h-[38px] px-3.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                              >
                                {creatingTaskForIssueId === issue.id
                                  ? 'در حال ثبت...'
                                  : 'ثبت وظیفه پیگیری'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setTaskDraft(null)}
                                className="min-h-[38px] px-3 rounded-lg border border-slate-300 dark:border-slate-600 text-xs cursor-pointer"
                              >
                                انصراف
                              </button>
                            </div>
                          </form>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}

          {/* TAB 4: Operations History Timeline */}
          {activeTab === 'history' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                  <History className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>تاریخچه تغییرات عملیات و مشکلات</span>
                </h3>
                <button
                  type="button"
                  onClick={() => onRefreshOpsTab(order.id)}
                  className="text-xs text-teal-700 dark:text-teal-400 hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  <RefreshCw className="h-3 w-3" aria-hidden="true" />
                  <span>تازه‌سازی</span>
                </button>
              </div>

              {loadingOpsDetails && history.length === 0 ? (
                <p className="text-xs text-slate-400 dark:text-slate-500 py-6 text-center">
                  در حال دریافت تاریخچه...
                </p>
              ) : history.length === 0 ? (
                <div className="p-8 rounded-2xl bg-slate-50 dark:bg-slate-800/40 border border-dashed border-slate-300 dark:border-slate-700 text-center text-xs text-slate-500 dark:text-slate-400">
                  هنوز رویدادی در تاریخچه عملیات این سفارش ثبت نشده است.
                </div>
              ) : (
                <ol className="relative border-s-2 border-slate-200 dark:border-slate-700 ps-4 space-y-4">
                  {history.map((entry) => (
                    <li key={entry.id} className="relative space-y-1">
                      <span
                        className={`absolute -start-[21px] top-1.5 h-2.5 w-2.5 rounded-full border-2 border-white dark:border-slate-900 ${
                          entry.severity === 'warning'
                            ? 'bg-amber-500'
                            : entry.severity === 'error'
                              ? 'bg-rose-500'
                              : 'bg-teal-600'
                        }`}
                        aria-hidden="true"
                      />
                      <p className="text-xs font-medium text-slate-900 dark:text-slate-100 leading-5">
                        {entry.message}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {entry.actorName || 'سیستم'} ·{' '}
                        {entry.createdAt ? formatJalaliFull(entry.createdAt) : '—'}
                      </p>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
