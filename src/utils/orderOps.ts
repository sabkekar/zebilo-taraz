import type {
  Order,
  OrderFulfillmentType,
  OrderIssue,
  OrderIssueSeverity,
  OrderIssueStatus,
  OrderIssueType,
  OrderOpStatus,
  OrderOps,
  OrderOpsAlertLevel,
  OrderOpsBoardItem,
  OrderOpsHistoryEntry,
  OrderOpsSlaThresholds,
  OrderStatus,
  TaskItem,
  TaskStaffMember,
} from '../types';
import { toPersianDigits } from './analytics';

/**
 * Ordered 7 Kanban stages (strictly no separate "issue" column).
 */
export const ORDER_OP_STAGES: OrderOpStatus[] = [
  'new',
  'reviewing',
  'preparing',
  'ready',
  'out_for_delivery',
  'delivered',
  'cancelled',
];

export const TERMINAL_ORDER_OP_STATUSES: ReadonlySet<OrderOpStatus> = new Set([
  'delivered',
  'cancelled',
]);

export const ORDER_OP_STATUS_LABELS: Record<OrderOpStatus, string> = {
  new: 'جدید',
  reviewing: 'در حال بررسی',
  preparing: 'در حال آماده‌سازی',
  ready: 'آماده تحویل',
  out_for_delivery: 'در مسیر ارسال',
  delivered: 'تحویل‌شده',
  cancelled: 'لغوشده',
};

export const ORDER_FULFILLMENT_LABELS: Record<OrderFulfillmentType, string> = {
  delivery: 'ارسال',
  pickup: 'دریافت حضوری',
};

export const ORDER_ISSUE_TYPE_LABELS: Record<OrderIssueType, string> = {
  stock_shortage: 'کسری موجودی',
  price_change: 'تغییر قیمت',
  customer_unreachable: 'عدم پاسخ مشتری',
  address_error: 'نقص یا خطای آدرس',
  delivery_delay: 'تأخیر در ارسال',
  payment_issue: 'مشکل پرداخت',
  damaged_item: 'آسیب‌دیدگی کالا',
  other: 'سایر موارد',
};

export const ORDER_ISSUE_SEVERITY_LABELS: Record<OrderIssueSeverity, string> = {
  low: 'کم',
  medium: 'متوسط',
  high: 'بالا',
  critical: 'بحرانی',
};

export const ORDER_ISSUE_STATUS_LABELS: Record<OrderIssueStatus, string> = {
  open: 'باز',
  investigating: 'در حال پیگیری',
  resolved: 'حل‌شده',
  dismissed: 'ردشده',
};

export const ORDER_SLA_LABELS: Record<OrderOpsAlertLevel, string> = {
  none: 'عادی',
  warning: 'نزدیک تأخیر',
  overdue: 'تأخیر SLA',
};

export const ORDER_ISSUE_TYPES: OrderIssueType[] = [
  'stock_shortage',
  'price_change',
  'customer_unreachable',
  'address_error',
  'delivery_delay',
  'payment_issue',
  'damaged_item',
  'other',
];

export const ORDER_ISSUE_SEVERITIES: OrderIssueSeverity[] = ['low', 'medium', 'high', 'critical'];

export const ORDER_OPS_WINDOW_OPTIONS: { value: number; label: string }[] = [
  { value: 7, label: '۷ روز اخیر' },
  { value: 14, label: '۱۴ روز اخیر' },
  { value: 30, label: '۳۰ روز اخیر' },
  { value: 90, label: '۹۰ روز اخیر' },
];

/**
 * Mirror of `taraz_order_ops_allowed_transitions()` in WordPress plugin v1.3.0.
 */
export function getAllowedNextStatuses(
  fromStatus: OrderOpStatus,
  fulfillmentType: OrderFulfillmentType,
): OrderOpStatus[] {
  const isPickup = fulfillmentType === 'pickup';
  switch (fromStatus) {
    case 'new':
      return ['reviewing', 'preparing', 'cancelled'];
    case 'reviewing':
      return ['new', 'preparing', 'cancelled'];
    case 'preparing':
      return ['reviewing', 'ready', 'cancelled'];
    case 'ready':
      return isPickup
        ? ['preparing', 'delivered', 'cancelled']
        : ['preparing', 'out_for_delivery', 'cancelled'];
    case 'out_for_delivery':
      return ['ready', 'delivered', 'cancelled'];
    case 'delivered':
      return ['ready', 'preparing', 'reviewing'];
    case 'cancelled':
      return ['new', 'reviewing'];
    default:
      return [];
  }
}

/**
 * Mirror of `taraz_order_ops_validate_transition()` in WordPress plugin v1.3.0.
 */
export function validateOrderOpTransition(
  fromStatus: OrderOpStatus,
  toStatus: OrderOpStatus,
  fulfillmentType: OrderFulfillmentType,
  reason = '',
): { ok: true } | { ok: false; error: string; requiresReason?: boolean } {
  if (fromStatus === toStatus) {
    return { ok: true };
  }
  if (fulfillmentType === 'pickup' && toStatus === 'out_for_delivery') {
    return {
      ok: false,
      error: 'برای سفارش‌های دریافت حضوری، انتقال به «در مسیر ارسال» مجاز نیست.',
    };
  }
  if (fulfillmentType === 'delivery' && fromStatus === 'ready' && toStatus === 'delivered') {
    return {
      ok: false,
      error: 'برای سفارش‌های ارسال، ابتدا باید به مرحله «در مسیر ارسال» منتقل شوند.',
    };
  }
  const allowed = getAllowedNextStatuses(fromStatus, fulfillmentType);
  if (!allowed.includes(toStatus)) {
    return {
      ok: false,
      error: `انتقال مستقیم از «${ORDER_OP_STATUS_LABELS[fromStatus]}» به «${ORDER_OP_STATUS_LABELS[toStatus]}» مجاز نیست.`,
    };
  }
  if (TERMINAL_ORDER_OP_STATUSES.has(fromStatus) && reason.trim().length < 3) {
    return {
      ok: false,
      requiresReason: true,
      error: 'برای بازگشایی سفارش تحویل‌شده یا لغوشده، ثبت دلیل (حداقل ۳ کاراکتر) الزامی است.',
    };
  }
  return { ok: true };
}

export function canChangeFulfillmentType(
  currentStatus: OrderOpStatus,
  nextType: OrderFulfillmentType,
): { ok: true } | { ok: false; error: string } {
  if (nextType === 'pickup' && currentStatus === 'out_for_delivery') {
    return {
      ok: false,
      error: 'برای تغییر روش تحویل به حضوری، ابتدا سفارش را از مرحله «در مسیر ارسال» خارج کنید.',
    };
  }
  return { ok: true };
}

export function isSensitiveOrderOpTransition(
  fromStatus: OrderOpStatus,
  toStatus: OrderOpStatus,
): boolean {
  if (fromStatus === toStatus) return false;
  return toStatus === 'cancelled' || TERMINAL_ORDER_OP_STATUSES.has(fromStatus);
}

export function requiresTransitionReason(fromStatus: OrderOpStatus, toStatus: OrderOpStatus): boolean {
  return fromStatus !== toStatus && TERMINAL_ORDER_OP_STATUSES.has(fromStatus);
}

/**
 * Mirror of `taraz_order_ops_sla_thresholds()` in WordPress plugin v1.3.0.
 */
export function getSlaThresholds(
  opStatus: OrderOpStatus,
  fulfillmentType: OrderFulfillmentType = 'delivery',
): OrderOpsSlaThresholds | null {
  switch (opStatus) {
    case 'new':
      return { warning: 15, overdue: 30 };
    case 'reviewing':
      return { warning: 30, overdue: 60 };
    case 'preparing':
      return { warning: 45, overdue: 90 };
    case 'ready':
      return fulfillmentType === 'pickup'
        ? { warning: 120, overdue: 240 }
        : { warning: 30, overdue: 60 };
    case 'out_for_delivery':
      return { warning: 45, overdue: 90 };
    default:
      return null;
  }
}

export function computeOrderOpsSla(
  opStatus: OrderOpStatus,
  fulfillmentType: OrderFulfillmentType,
  stageEnteredAtIso: string | null,
  nowMs = Date.now(),
): {
  stageElapsedMinutes: number;
  alertLevel: OrderOpsAlertLevel;
  alertThresholds: OrderOpsSlaThresholds | null;
} {
  const thresholds = getSlaThresholds(opStatus, fulfillmentType);
  if (!stageEnteredAtIso) {
    return { stageElapsedMinutes: 0, alertLevel: 'none', alertThresholds: thresholds };
  }
  const enteredMs = Date.parse(stageEnteredAtIso);
  if (!Number.isFinite(enteredMs)) {
    return { stageElapsedMinutes: 0, alertLevel: 'none', alertThresholds: thresholds };
  }
  const elapsed = Math.max(0, Math.floor((nowMs - enteredMs) / 60000));
  let alertLevel: OrderOpsAlertLevel = 'none';
  if (thresholds) {
    if (elapsed >= thresholds.overdue) {
      alertLevel = 'overdue';
    } else if (elapsed >= thresholds.warning) {
      alertLevel = 'warning';
    }
  }
  return { stageElapsedMinutes: elapsed, alertLevel, alertThresholds: thresholds };
}

export function validateIssueUpdate(
  prevStatus: OrderIssueStatus,
  nextStatus: OrderIssueStatus,
  resolutionNote: string,
  reason: string,
): { ok: true } | { ok: false; error: string } {
  if (prevStatus === nextStatus) return { ok: true };
  const closing = nextStatus === 'resolved' || nextStatus === 'dismissed';
  const wasClosed = prevStatus === 'resolved' || prevStatus === 'dismissed';
  if (closing && resolutionNote.trim().length < 2) {
    return { ok: false, error: 'برای بستن مشکل، ثبت نتیجه نهایی (حداقل ۲ کاراکتر) الزامی است.' };
  }
  if (wasClosed && !closing && reason.trim().length < 3) {
    return { ok: false, error: 'برای بازگشایی مشکل بسته‌شده، ثبت دلیل (حداقل ۳ کاراکتر) الزامی است.' };
  }
  return { ok: true };
}

export function formatDurationMinutes(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined || !Number.isFinite(minutes)) return '—';
  const safe = Math.max(0, Math.round(minutes));
  if (safe < 60) {
    return `${toPersianDigits(safe)} دقیقه`;
  }
  const hours = Math.floor(safe / 60);
  const rem = safe % 60;
  if (rem === 0) {
    return `${toPersianDigits(hours)} ساعت`;
  }
  return `${toPersianDigits(hours)} ساعت و ${toPersianDigits(rem)} دقیقه`;
}

export function formatRelativeOrderTime(isoDate: string | null | undefined, nowMs = Date.now()): string {
  if (!isoDate) return '—';
  const ts = Date.parse(isoDate);
  if (!Number.isFinite(ts)) return '—';
  const diffMin = Math.max(0, Math.floor((nowMs - ts) / 60000));
  if (diffMin < 1) return 'لحظاتی پیش';
  if (diffMin < 60) return `${toPersianDigits(diffMin)} دقیقه پیش`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${toPersianDigits(diffHours)} ساعت پیش`;
  const diffDays = Math.floor(diffHours / 24);
  return `${toPersianDigits(diffDays)} روز پیش`;
}

export interface OrderOpsFilterCriteria {
  search?: string;
  assigneeId?: string; // 'all' | 'unassigned' | numeric string
  hasOpenIssue?: boolean;
  issueType?: OrderIssueType | 'all';
  wcStatus?: OrderStatus | 'all';
  fulfillmentType?: OrderFulfillmentType | 'all';
  days?: number;
  nowMs?: number;
}

/**
 * Filter Kanban items with the exact approved Stage 2.2 visibility rules:
 * - Active (non-terminal) internal stages ALWAYS stay visible regardless of age.
 * - Terminal stages (`delivered`, `cancelled`) are restricted to the selected day window.
 */
export function filterOrderOpsBoardItems(
  items: OrderOpsBoardItem[],
  criteria: OrderOpsFilterCriteria,
  openIssueTypesByOrder: Record<number, OrderIssueType[]> = {},
): OrderOpsBoardItem[] {
  const q = (criteria.search ?? '').trim().toLowerCase();
  const days = criteria.days ?? 14;
  const nowMs = criteria.nowMs ?? Date.now();
  const cutoffMs = nowMs - days * 24 * 60 * 60 * 1000;

  return items.filter(({ order, ops }) => {
    if (TERMINAL_ORDER_OP_STATUSES.has(ops.opStatus)) {
      const refIso = ops.statusChangedAt ?? ops.updatedAt ?? order.dateCreated;
      const refMs = Date.parse(refIso);
      if (Number.isFinite(refMs) && refMs < cutoffMs) {
        return false;
      }
    }

    if (criteria.wcStatus && criteria.wcStatus !== 'all' && order.status !== criteria.wcStatus) {
      return false;
    }

    if (
      criteria.fulfillmentType &&
      criteria.fulfillmentType !== 'all' &&
      ops.fulfillmentType !== criteria.fulfillmentType
    ) {
      return false;
    }

    if (criteria.assigneeId === 'unassigned') {
      if (ops.assigneeUserId !== null) return false;
    } else if (criteria.assigneeId && criteria.assigneeId !== 'all') {
      if (String(ops.assigneeUserId ?? '') !== criteria.assigneeId) return false;
    }

    if (criteria.hasOpenIssue && ops.openIssueCount <= 0) {
      return false;
    }

    if (criteria.issueType && criteria.issueType !== 'all') {
      const types = openIssueTypesByOrder[order.id] ?? [];
      if (!types.includes(criteria.issueType)) return false;
    }

    if (q) {
      const haystack = [order.number, order.customerName, order.customerPhone, order.city]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }

    return true;
  });
}

export function countItemsByOpStage(items: OrderOpsBoardItem[]): Record<OrderOpStatus, number> {
  const counts: Record<OrderOpStatus, number> = {
    new: 0,
    reviewing: 0,
    preparing: 0,
    ready: 0,
    out_for_delivery: 0,
    delivered: 0,
    cancelled: 0,
  };
  for (const item of items) {
    counts[item.ops.opStatus] = (counts[item.ops.opStatus] ?? 0) + 1;
  }
  return counts;
}

export interface DemoOrderOpsDataset {
  staff: TaskStaffMember[];
  items: OrderOpsBoardItem[];
  issuesByOrder: Record<number, OrderIssue[]>;
  historyByOrder: Record<number, OrderOpsHistoryEntry[]>;
  tasksByOrder: Record<number, TaskItem[]>;
}

/**
 * Deterministic preview dataset for demo mode so the Operations Board, filters,
 * issue lifecycle, history timeline, and follow-up tasks can be exercised without a live WP backend.
 */
export function buildDemoOrderOpsDataset(orders: Order[], nowMs = Date.now()): DemoOrderOpsDataset {
  const staff: TaskStaffMember[] = [
    { id: 1, displayName: 'احمد پوررستمی', username: 'owner', role: 'owner' },
    { id: 2, displayName: 'سارا محمدی', username: 'manager', role: 'manager' },
  ];

  const issuesByOrder: Record<number, OrderIssue[]> = {};
  const historyByOrder: Record<number, OrderOpsHistoryEntry[]> = {};
  const tasksByOrder: Record<number, TaskItem[]> = {};
  let issueSeq = 100;
  let historySeq = 1000;

  const isoAgo = (minutes: number) => new Date(nowMs - minutes * 60000).toISOString();

  const items: OrderOpsBoardItem[] = orders.slice(0, 28).map((order, idx) => {
    const activeStages: OrderOpStatus[] = [
      'new',
      'reviewing',
      'preparing',
      'ready',
      'out_for_delivery',
    ];
    const stage: OrderOpStatus =
      order.status === 'cancelled' || order.status === 'refunded' || order.status === 'failed'
        ? 'cancelled'
        : order.status === 'completed'
          ? idx < 18
            ? activeStages[idx % activeStages.length]
            : 'delivered'
          : activeStages[idx % activeStages.length];

    const fulfillmentType: OrderFulfillmentType = idx % 4 === 1 ? 'pickup' : 'delivery';
    const finalStage: OrderOpStatus =
      fulfillmentType === 'pickup' && stage === 'out_for_delivery' ? 'ready' : stage;

    const assignee = idx % 3 === 0 ? staff[0] : idx % 3 === 1 ? staff[1] : null;
    const enteredAgo =
      finalStage === 'new'
        ? idx % 2 === 0
          ? 38
          : 12
        : finalStage === 'reviewing'
          ? 42
          : finalStage === 'preparing'
            ? 98
            : finalStage === 'ready'
              ? 25
              : finalStage === 'out_for_delivery'
                ? 55
                : idx * 180 + 120;

    const stageEnteredAt = isoAgo(enteredAgo);
    const sla = computeOrderOpsSla(finalStage, fulfillmentType, stageEnteredAt, nowMs);

    const openIssues: OrderIssue[] = [];
    if (idx === 1 || idx === 6) {
      openIssues.push({
        id: issueSeq++,
        orderId: order.id,
        issueType: 'stock_shortage',
        severity: 'high',
        description: 'موجودی یکی از اقلام سفارش در انبار اصلی کمتر از تعداد درخواستی است.',
        status: idx === 1 ? 'open' : 'investigating',
        resolutionNote: '',
        createdBy: staff[1].id,
        createdByName: staff[1].displayName,
        resolvedBy: null,
        resolvedByName: null,
        resolvedAt: null,
        version: 1,
        createdAt: isoAgo(50),
        updatedAt: isoAgo(40),
      });
    } else if (idx === 2) {
      openIssues.push({
        id: issueSeq++,
        orderId: order.id,
        issueType: 'price_change',
        severity: 'medium',
        description: 'قیمت تأمین جدید کالا نسبت به فاکتور تغییر کرده است؛ نیاز به هماهنگی.',
        status: 'open',
        resolutionNote: '',
        createdBy: staff[0].id,
        createdByName: staff[0].displayName,
        resolvedBy: null,
        resolvedByName: null,
        resolvedAt: null,
        version: 1,
        createdAt: isoAgo(35),
        updatedAt: isoAgo(35),
      });
    } else if (idx === 4) {
      openIssues.push({
        id: issueSeq++,
        orderId: order.id,
        issueType: 'customer_unreachable',
        severity: 'high',
        description: 'در دو تماس تلفنی برای هماهنگی ساعت ارسال پاسخی دریافت نشد.',
        status: 'open',
        resolutionNote: '',
        createdBy: staff[1].id,
        createdByName: staff[1].displayName,
        resolvedBy: null,
        resolvedByName: null,
        resolvedAt: null,
        version: 1,
        createdAt: isoAgo(22),
        updatedAt: isoAgo(22),
      });
    }

    if (openIssues.length > 0) {
      issuesByOrder[order.id] = openIssues;
    }

    const opStartedAt = finalStage !== 'new' ? isoAgo(enteredAgo + 65) : null;
    const opReadyAt = ['ready', 'out_for_delivery', 'delivered'].includes(finalStage)
      ? isoAgo(enteredAgo + 30)
      : null;
    const opOutForDeliveryAt =
      fulfillmentType === 'delivery' && ['out_for_delivery', 'delivered'].includes(finalStage)
        ? isoAgo(enteredAgo + 15)
        : null;
    const opDeliveredAt = finalStage === 'delivered' ? stageEnteredAt : null;
    const opCancelledAt = finalStage === 'cancelled' ? stageEnteredAt : null;

    const history: OrderOpsHistoryEntry[] = [
      {
        id: historySeq++,
        eventType: 'order_op_status_changed',
        severity: 'info',
        actorId: assignee?.id ?? 1,
        actorName: assignee?.displayName ?? staff[0].displayName,
        message: `مرحله سفارش روی «${ORDER_OP_STATUS_LABELS[finalStage]}» ثبت شد.`,
        context: { toStatus: finalStage, fulfillmentType },
        createdAt: stageEnteredAt,
      },
    ];
    if (openIssues.length > 0) {
      history.unshift({
        id: historySeq++,
        eventType: 'order_issue_created',
        severity: 'warning',
        actorId: openIssues[0].createdBy,
        actorName: openIssues[0].createdByName,
        message: `مشکل «${ORDER_ISSUE_TYPE_LABELS[openIssues[0].issueType]}» ثبت شد.`,
        context: { issueId: openIssues[0].id, issueType: openIssues[0].issueType },
        createdAt: openIssues[0].createdAt,
      });
    }
    historyByOrder[order.id] = history;

    if (idx === 1) {
      tasksByOrder[order.id] = [
        {
          id: -901,
          title: `پیگیری تأمین کسری سفارش #${order.number}`,
          notes: 'تماس با تأمین‌کننده پیش از عصر امروز.',
          taskDate: new Date(nowMs).toISOString().slice(0, 10),
          dueTime: '15:00',
          priority: 'high',
          category: 'procurement',
          status: 'todo',
          assigneeUserId: staff[1].id,
          assigneeName: staff[1].displayName,
          completionNote: '',
          linkedOrderId: order.id,
          recurrenceRule: 'none',
          parentTaskId: null,
          postponeCount: 0,
          source: 'manual',
          completedAt: null,
          deletedAt: null,
          createdBy: staff[0].id,
          createdByName: staff[0].displayName,
          createdAt: isoAgo(30),
          updatedAt: isoAgo(30),
        },
      ];
    }

    const linkedTasks = tasksByOrder[order.id] ?? [];
    const ops: OrderOps = {
      orderId: order.id,
      persisted: true,
      opStatus: finalStage,
      fulfillmentType,
      assigneeUserId: assignee?.id ?? null,
      assigneeName: assignee?.displayName ?? null,
      prepMinutes: opReadyAt ? 28 + (idx % 17) : null,
      deliveryMinutes:
        fulfillmentType === 'delivery' && finalStage === 'delivered' ? 22 + (idx % 24) : null,
      cancelReason: finalStage === 'cancelled' ? 'انصراف مشتری پیش از ارسال' : '',
      stockShortage: openIssues.some((i) => i.issueType === 'stock_shortage'),
      priceChanged: openIssues.some((i) => i.issueType === 'price_change'),
      notes: idx === 2 ? 'بسته‌بندی مقاوم برای اقلام شکننده لحاظ شود.' : '',
      opStartedAt,
      opReadyAt,
      opOutForDeliveryAt,
      opDeliveredAt,
      opCancelledAt,
      statusChangedAt: stageEnteredAt,
      stageEnteredAt,
      stageElapsedMinutes: sla.stageElapsedMinutes,
      alertLevel: sla.alertLevel,
      alertThresholds: sla.alertThresholds,
      version: 1,
      updatedBy: assignee?.id ?? 1,
      updatedByName: assignee?.displayName ?? staff[0].displayName,
      updatedAt: stageEnteredAt,
      openIssueCount: openIssues.length,
      linkedTaskCount: linkedTasks.length,
      linkedOpenTaskCount: linkedTasks.filter((t) => t.status === 'todo' || t.status === 'in_progress').length,
    };

    return { order, ops };
  });

  return { staff, items, issuesByOrder, historyByOrder, tasksByOrder };
}
