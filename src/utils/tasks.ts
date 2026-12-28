import type {
  TaskCategory,
  TaskItem,
  TaskPriority,
  TaskRecurrenceRule,
  TaskStatus,
} from '../types';

export const DEFAULT_TASK_CATEGORIES: TaskCategory[] = [
  { key: 'procurement', label: 'خرید و تأمین کالا' },
  { key: 'order_prep', label: 'آماده‌سازی سفارش' },
  { key: 'packaging_delivery', label: 'بسته‌بندی و تحویل' },
  { key: 'support', label: 'پشتیبانی مشتری' },
  { key: 'store_management', label: 'مدیریت فروشگاه' },
  { key: 'technical', label: 'امور فنی' },
  { key: 'management', label: 'امور مدیریتی' },
  { key: 'general', label: 'سایر' },
];

export const TASK_PRIORITY_LABELS: Record<TaskPriority, string> = {
  urgent: 'فوری',
  high: 'بالا',
  normal: 'معمولی',
  low: 'پایین',
};

export const TASK_PRIORITY_ORDER: Record<TaskPriority, number> = {
  urgent: 0,
  high: 1,
  normal: 2,
  low: 3,
};

export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  todo: 'انجام‌نشده',
  in_progress: 'در حال انجام',
  done: 'انجام‌شده',
  cancelled: 'لغوشده',
};

export const TASK_RECURRENCE_LABELS: Record<TaskRecurrenceRule, string> = {
  none: 'بدون تکرار',
  daily: 'روزانه',
  weekly: 'هفتگی',
  monthly: 'ماهانه',
};

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isValidIsoDate(raw: string): boolean {
  const m = raw.trim().match(DATE_RE);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, mo - 1, d, 12, 0, 0));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === mo - 1 &&
    dt.getUTCDate() === d
  );
}

/**
 * Format an ISO YYYY-MM-DD date into Jalali display format safely without timezone shift.
 */
export function formatIsoDateToJalali(isoDate: string): string {
  const m = isoDate.trim().match(DATE_RE);
  if (!m) return isoDate;
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0));
  return new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(dt);
}

/**
 * Get YYYY-MM-DD string for "now" in a given IANA timezone (defaults to Asia/Tehran).
 */
export function getDateInTimezone(date: Date, timeZone = 'Asia/Tehran'): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
    const y = parts.find((p) => p.type === 'year')?.value ?? '2026';
    const mo = parts.find((p) => p.type === 'month')?.value ?? '01';
    const d = parts.find((p) => p.type === 'day')?.value ?? '01';
    return `${y}-${mo}-${d}`;
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

export function addDaysToIsoDate(isoDate: string, days: number): string {
  const m = isoDate.trim().match(DATE_RE);
  if (!m) return isoDate;
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

/**
 * Compute next occurrence date for a recurring task with month-end clamping
 * (e.g. 2026-01-31 -> 2026-02-28 -> 2026-03-31 when anchorDay=31).
 */
export function computeNextRecurrenceDate(
  baseIsoDate: string,
  rule: TaskRecurrenceRule,
  anchorDay?: number,
): string | null {
  if (rule === 'none' || !isValidIsoDate(baseIsoDate)) return null;
  if (rule === 'daily') return addDaysToIsoDate(baseIsoDate, 1);
  if (rule === 'weekly') return addDaysToIsoDate(baseIsoDate, 7);

  const m = baseIsoDate.trim().match(DATE_RE)!;
  let year = Number(m[1]);
  let month = Number(m[2]) + 1;
  const targetDay = Math.max(1, Math.min(31, anchorDay ?? Number(m[3])));
  if (month > 12) {
    month = 1;
    year += 1;
  }
  const daysInMonth = new Date(Date.UTC(year, month, 0, 12, 0, 0)).getUTCDate();
  const clampedDay = Math.min(targetDay, daysInMonth);
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
}

export function buildRecurrenceInstanceKey(parentTaskId: number, instanceDate: string): string {
  return `rec:${parentTaskId}:${instanceDate}`;
}

/**
 * Determine whether a task is overdue relative to the store's timezone "today".
 */
export function isTaskOverdue(
  task: Pick<TaskItem, 'taskDate' | 'status' | 'deletedAt'>,
  storeToday: string,
): boolean {
  if (task.deletedAt) return false;
  if (task.status !== 'todo' && task.status !== 'in_progress') return false;
  return task.taskDate < storeToday;
}

export function canPostponeTask(
  task: Pick<TaskItem, 'status' | 'deletedAt'>,
): boolean {
  if (task.deletedAt) return false;
  return task.status === 'todo' || task.status === 'in_progress';
}

export function sortTasksByPriorityAndDate(tasks: TaskItem[]): TaskItem[] {
  return [...tasks].sort((a, b) => {
    const pDiff = TASK_PRIORITY_ORDER[a.priority] - TASK_PRIORITY_ORDER[b.priority];
    if (pDiff !== 0) return pDiff;
    if (a.taskDate !== b.taskDate) return a.taskDate.localeCompare(b.taskDate);
    if (Boolean(a.dueTime) !== Boolean(b.dueTime)) return a.dueTime ? -1 : 1;
    if (a.dueTime && b.dueTime && a.dueTime !== b.dueTime) {
      return a.dueTime.localeCompare(b.dueTime);
    }
    return b.id - a.id;
  });
}

/**
 * Pure simulation helper for recurring instance materialization with duplicate protection.
 */
export function materializeRecurringDates(
  template: Pick<TaskItem, 'id' | 'taskDate' | 'recurrenceRule' | 'parentTaskId' | 'deletedAt'>,
  existingKeys: Set<string>,
  targetDate: string,
): { instanceKey: string; taskDate: string }[] {
  if (
    template.deletedAt ||
    template.parentTaskId !== null ||
    template.recurrenceRule === 'none' ||
    !isValidIsoDate(template.taskDate) ||
    !isValidIsoDate(targetDate) ||
    template.taskDate >= targetDate
  ) {
    return [];
  }

  const anchorDay = Number(template.taskDate.slice(8, 10));
  const out: { instanceKey: string; taskDate: string }[] = [];
  let cursor = computeNextRecurrenceDate(template.taskDate, template.recurrenceRule, anchorDay);
  let guard = 0;

  while (cursor && cursor <= targetDate && guard < 62) {
    guard += 1;
    const key = buildRecurrenceInstanceKey(template.id, cursor);
    if (!existingKeys.has(key)) {
      existingKeys.add(key);
      out.push({ instanceKey: key, taskDate: cursor });
    }
    const next = computeNextRecurrenceDate(cursor, template.recurrenceRule, anchorDay);
    if (!next || next <= cursor) break;
    cursor = next;
  }

  return out;
}

/**
 * Pure idempotency deduplication guard for client mutation testing.
 */
export function createIdempotencyRegistry() {
  const seen = new Map<string, string>();
  return {
    execute<T>(key: string, scope: string, fn: () => T): { deduplicated: boolean; result: T } {
      const composite = `${scope}:${key}`;
      if (seen.has(composite)) {
        return { deduplicated: true, result: JSON.parse(seen.get(composite)!) as T };
      }
      const result = fn();
      seen.set(composite, JSON.stringify(result));
      return { deduplicated: false, result };
    },
  };
}

export function getCategoryLabel(key: string, categories: TaskCategory[]): string {
  const found = categories.find((c) => c.key === key);
  return found?.label ?? DEFAULT_TASK_CATEGORIES.find((c) => c.key === key)?.label ?? 'سایر';
}
