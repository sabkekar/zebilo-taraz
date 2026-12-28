import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Calendar,
  CalendarArrowUp,
  Check,
  CheckCircle2,
  Clock,
  History,
  Pencil,
  Plus,
  RefreshCw,
  Repeat,
  Search,
  Trash2,
  User,
  X,
} from 'lucide-react';
import type {
  Order,
  PaginationMeta,
  StoreConnection,
  TaskCategory,
  TaskCounts,
  TaskHistoryEntry,
  TaskItem,
  TaskPriority,
  TaskRecurrenceRule,
  TaskStaffMember,
  TaskStatus,
} from '../types';
import { formatJalaliFull, formatNumber, toPersianDigits } from '../utils/analytics';
import {
  DEFAULT_TASK_CATEGORIES,
  TASK_PRIORITY_LABELS,
  TASK_RECURRENCE_LABELS,
  TASK_STATUS_LABELS,
  addDaysToIsoDate,
  canPostponeTask,
  formatIsoDateToJalali,
  getCategoryLabel,
  getDateInTimezone,
  isTaskOverdue,
} from '../utils/tasks';
import {
  addCustomTaskCategory,
  canUseTarazBackend,
  createTask,
  deleteTaskSoft,
  fetchTaskHistory,
  fetchTasksList,
  fetchTasksMeta,
  materializeRecurringTasks,
  postponeTask,
  updateTask,
} from '../lib/tarazClient';
import { generateClientRequestId } from '../lib/wooClient';

interface TasksViewProps {
  connection: StoreConnection;
  orders: Order[];
  onGoToSettings: () => void;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

type QuickTab = 'all' | 'overdue' | 'today' | 'todo' | 'in_progress' | 'done' | 'cancelled' | 'deleted';

const PRIORITY_STYLE: Record<TaskPriority, string> = {
  urgent: 'text-rose-700 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-800',
  high: 'text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-800',
  normal: 'text-teal-700 dark:text-teal-300 bg-teal-50 dark:bg-teal-950/40 border-teal-200 dark:border-teal-800',
  low: 'text-slate-600 dark:text-slate-400 bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700',
};

const STATUS_STYLE: Record<TaskStatus, string> = {
  todo: 'text-slate-700 dark:text-slate-300',
  in_progress: 'text-amber-700 dark:text-amber-400',
  done: 'text-emerald-700 dark:text-emerald-400',
  cancelled: 'text-slate-400 dark:text-slate-500 line-through',
};

function createDemoPreviewTasks(todayIso: string): TaskItem[] {
  const yesterday = addDaysToIsoDate(todayIso, -1);
  return [
    {
      id: -1,
      title: 'بررسی سفارش‌های جدید و هماهنگی ارسال',
      notes: 'سفارش‌های ثبت‌شده صبح را پیش از ساعت ۱۱ بررسی کنید.',
      taskDate: todayIso,
      dueTime: '10:30',
      priority: 'urgent',
      category: 'order_prep',
      status: 'todo',
      assigneeUserId: null,
      assigneeName: null,
      completionNote: '',
      linkedOrderId: null,
      recurrenceRule: 'daily',
      parentTaskId: null,
      postponeCount: 0,
      source: 'manual',
      completedAt: null,
      deletedAt: null,
      createdBy: 0,
      createdByName: 'نمونه نمایشی',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
    {
      id: -2,
      title: 'پیگیری تأمین کالاهای کسری انبار',
      notes: 'بررسی موجودی تأمین‌کننده محلی پیش از تکمیل سبدهای معوق.',
      taskDate: yesterday,
      dueTime: '14:00',
      priority: 'high',
      category: 'procurement',
      status: 'in_progress',
      assigneeUserId: null,
      assigneeName: null,
      completionNote: '',
      linkedOrderId: null,
      recurrenceRule: 'none',
      parentTaskId: null,
      postponeCount: 1,
      source: 'manual',
      completedAt: null,
      deletedAt: null,
      createdBy: 0,
      createdByName: 'نمونه نمایشی',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
    {
      id: -3,
      title: 'پاسخ‌گویی به پیام‌های پشتیبانی مشتریان',
      notes: '',
      taskDate: todayIso,
      dueTime: '16:00',
      priority: 'normal',
      category: 'support',
      status: 'done',
      assigneeUserId: null,
      assigneeName: null,
      completionNote: 'تمام پیام‌ها پاسخ داده شدند.',
      linkedOrderId: null,
      recurrenceRule: 'none',
      parentTaskId: null,
      postponeCount: 0,
      source: 'manual',
      completedAt: new Date().toISOString(),
      deletedAt: null,
      createdBy: 0,
      createdByName: 'نمونه نمایشی',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
  ];
}

const EMPTY_COUNTS: TaskCounts = {
  active: 0,
  today: 0,
  todayDone: 0,
  overdue: 0,
  todo: 0,
  inProgress: 0,
  done: 0,
  cancelled: 0,
  deleted: 0,
};

export function TasksView({ connection, orders, onGoToSettings, onNotify }: TasksViewProps) {
  const backendReady = canUseTarazBackend(connection);
  const isOwner = connection.wpUser?.role === 'owner';

  const fallbackToday = useMemo(
    () => connection.storeToday || getDateInTimezone(new Date(), connection.storeTimezone || 'Asia/Tehran'),
    [connection.storeToday, connection.storeTimezone],
  );

  const [storeTimezone, setStoreTimezone] = useState(connection.storeTimezone || 'Asia/Tehran');
  const [storeToday, setStoreToday] = useState(fallbackToday);
  const [storeTomorrow, setStoreTomorrow] = useState(addDaysToIsoDate(fallbackToday, 1));
  const [categories, setCategories] = useState<TaskCategory[]>(DEFAULT_TASK_CATEGORIES);
  const [staff, setStaff] = useState<TaskStaffMember[]>([]);

  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [counts, setCounts] = useState<TaskCounts>(EMPTY_COUNTS);
  const [pagination, setPagination] = useState<PaginationMeta | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState('');

  // Filters
  const [quickTab, setQuickTab] = useState<QuickTab>('all');
  const [priorityFilter, setPriorityFilter] = useState<TaskPriority | 'all'>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [assigneeFilter, setAssigneeFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Create/Edit Modal
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<TaskItem | null>(null);
  const [editorRequestId, setEditorRequestId] = useState('');
  const [savingEditor, setSavingEditor] = useState(false);
  const [formTitle, setFormTitle] = useState('');
  const [formNotes, setFormNotes] = useState('');
  const [formDate, setFormDate] = useState(fallbackToday);
  const [formTime, setFormTime] = useState('');
  const [formPriority, setFormPriority] = useState<TaskPriority>('normal');
  const [formCategory, setFormCategory] = useState('general');
  const [formStatus, setFormStatus] = useState<TaskStatus>('todo');
  const [formAssignee, setFormAssignee] = useState<string>('');
  const [formRecurrence, setFormRecurrence] = useState<TaskRecurrenceRule>('none');
  const [formLinkedOrder, setFormLinkedOrder] = useState<string>('');
  const [formCompletionNote, setFormCompletionNote] = useState('');
  const [formError, setFormError] = useState('');

  // Postpone dialog
  const [postponeTarget, setPostponeTarget] = useState<TaskItem | null>(null);
  const [postponeDate, setPostponeDate] = useState(addDaysToIsoDate(fallbackToday, 1));
  const [postponeReason, setPostponeReason] = useState('');
  const [submittingPostpone, setSubmittingPostpone] = useState(false);

  // Soft delete confirm dialog
  const [deleteTarget, setDeleteTarget] = useState<TaskItem | null>(null);
  const [submittingDelete, setSubmittingDelete] = useState(false);

  // History modal (lazy-loaded)
  const [historyTask, setHistoryTask] = useState<TaskItem | null>(null);
  const [historyEntries, setHistoryEntries] = useState<TaskHistoryEntry[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  // Custom category (owner only)
  const [newCategoryLabel, setNewCategoryLabel] = useState('');
  const [addingCategory, setAddingCategory] = useState(false);

  // Busy task row for quick actions
  const [busyTaskId, setBusyTaskId] = useState<number | null>(null);

  useEffect(() => {
    if (!editorOpen && !postponeTarget && !deleteTarget && !historyTask) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (editorOpen) setEditorOpen(false);
      else if (postponeTarget) setPostponeTarget(null);
      else if (deleteTarget) setDeleteTarget(null);
      else if (historyTask) setHistoryTask(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editorOpen, postponeTarget, deleteTarget, historyTask]);

  const loadTasks = useCallback(
    async (page = 1, append = false) => {
      if (!backendReady) {
        const demo = createDemoPreviewTasks(fallbackToday);
        setTasks(demo);
        setCounts({
          active: demo.length,
          today: demo.filter((t) => t.taskDate === fallbackToday).length,
          todayDone: demo.filter((t) => t.taskDate === fallbackToday && t.status === 'done').length,
          overdue: demo.filter((t) => isTaskOverdue(t, fallbackToday)).length,
          todo: demo.filter((t) => t.status === 'todo').length,
          inProgress: demo.filter((t) => t.status === 'in_progress').length,
          done: demo.filter((t) => t.status === 'done').length,
          cancelled: 0,
          deleted: 0,
        });
        setPagination(null);
        setLoadError('');
        return;
      }

      if (append) {
        setLoadingMore(true);
      } else {
        setLoading(true);
      }
      setLoadError('');

      try {
        const res = await fetchTasksList(connection, {
          page,
          perPage: 50,
          status:
            quickTab === 'todo' || quickTab === 'in_progress' || quickTab === 'done' || quickTab === 'cancelled'
              ? quickTab
              : 'all',
          priority: priorityFilter,
          category: categoryFilter,
          assigneeId: assigneeFilter,
          overdue: quickTab === 'overdue',
          date: quickTab === 'today' ? storeToday : undefined,
          onlyDeleted: quickTab === 'deleted' && isOwner,
          search: searchQuery,
        });
        setStoreTimezone(res.storeTimezone);
        setStoreToday(res.storeToday);
        setStoreTomorrow(res.storeTomorrow);
        setCounts(res.counts);
        setPagination(res.pagination);
        setTasks((prev) => {
          if (!append) return res.tasks;
          const seen = new Set(prev.map((t) => t.id));
          return [...prev, ...res.tasks.filter((t) => !seen.has(t.id))];
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'خطا در دریافت وظایف.';
        setLoadError(msg);
        onNotify(msg, 'error');
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [
      backendReady,
      connection,
      fallbackToday,
      quickTab,
      priorityFilter,
      categoryFilter,
      assigneeFilter,
      searchQuery,
      storeToday,
      isOwner,
      onNotify,
    ],
  );

  useEffect(() => {
    if (!backendReady) {
      void loadTasks(1, false);
      return;
    }
    void fetchTasksMeta(connection)
      .then((meta) => {
        setStoreTimezone(meta.storeTimezone);
        setStoreToday(meta.storeToday);
        setStoreTomorrow(meta.storeTomorrow);
        setCategories(meta.categories.length > 0 ? meta.categories : DEFAULT_TASK_CATEGORIES);
        setStaff(meta.staff);
      })
      .catch(() => {
        // Metadata fallback stays harmless; list call surfaces real errors
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [backendReady, connection.siteUrl]);

  useEffect(() => {
    void loadTasks(1, false);
  }, [loadTasks]);

  const openCreateModal = () => {
    setEditingTask(null);
    setEditorRequestId(generateClientRequestId('tsk'));
    setFormTitle('');
    setFormNotes('');
    setFormDate(storeToday);
    setFormTime('');
    setFormPriority('normal');
    setFormCategory('general');
    setFormStatus('todo');
    setFormAssignee('');
    setFormRecurrence('none');
    setFormLinkedOrder('');
    setFormCompletionNote('');
    setFormError('');
    setEditorOpen(true);
  };

  const openEditModal = (task: TaskItem) => {
    setEditingTask(task);
    setEditorRequestId(generateClientRequestId('tsku'));
    setFormTitle(task.title);
    setFormNotes(task.notes);
    setFormDate(task.taskDate);
    setFormTime(task.dueTime || '');
    setFormPriority(task.priority);
    setFormCategory(task.category);
    setFormStatus(task.status);
    setFormAssignee(task.assigneeUserId ? String(task.assigneeUserId) : '');
    setFormRecurrence(task.recurrenceRule);
    setFormLinkedOrder(task.linkedOrderId ? String(task.linkedOrderId) : '');
    setFormCompletionNote(task.completionNote);
    setFormError('');
    setEditorOpen(true);
  };

  const handleSaveTask = async (e: FormEvent) => {
    e.preventDefault();
    if (!backendReady) {
      onNotify('برای ثبت و ذخیره واقعی وظایف، ابتدا با حساب وردپرس متصل به افزونه ۱.۲ وارد شوید.', 'error');
      return;
    }
    const cleanTitle = formTitle.trim();
    if (cleanTitle.length < 2) {
      setFormError('عنوان وظیفه حداقل باید ۲ کاراکتر باشد.');
      return;
    }
    setSavingEditor(true);
    setFormError('');
    try {
      const payload = {
        title: cleanTitle,
        notes: formNotes.trim(),
        taskDate: formDate || storeToday,
        dueTime: formTime.trim() || null,
        priority: formPriority,
        category: formCategory,
        status: formStatus,
        assigneeUserId: formAssignee ? Number(formAssignee) : null,
        linkedOrderId: formLinkedOrder ? Number(formLinkedOrder) : null,
        completionNote: formCompletionNote.trim(),
        ...(editingTask?.parentTaskId ? {} : { recurrenceRule: formRecurrence }),
      };

      if (editingTask) {
        await updateTask(connection, editingTask.id, payload, editorRequestId);
        onNotify('وظیفه با موفقیت ویرایش شد.', 'success');
      } else {
        await createTask(connection, payload, editorRequestId);
        onNotify('وظیفه جدید ثبت شد.', 'success');
      }
      setEditorOpen(false);
      await loadTasks(1, false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'خطا در ذخیره وظیفه.';
      setFormError(msg);
      onNotify(msg, 'error');
    } finally {
      setSavingEditor(false);
    }
  };

  const handleToggleDone = async (task: TaskItem) => {
    if (!backendReady) {
      onNotify('این بخش در حالت دمو فقط پیش‌نمایش است.', 'error');
      return;
    }
    const nextStatus: TaskStatus = task.status === 'done' ? 'todo' : 'done';
    setBusyTaskId(task.id);
    try {
      await updateTask(connection, task.id, { status: nextStatus });
      onNotify(nextStatus === 'done' ? 'وظیفه تکمیل شد.' : 'وظیفه به انجام‌نشده برگشت.', 'success');
      await loadTasks(1, false);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'خطا در تغییر وضعیت وظیفه.', 'error');
    } finally {
      setBusyTaskId(null);
    }
  };

  const handleConfirmPostpone = async (e: FormEvent) => {
    e.preventDefault();
    if (!postponeTarget || !backendReady) return;
    setSubmittingPostpone(true);
    try {
      await postponeTask(connection, postponeTarget.id, postponeDate || storeTomorrow, postponeReason.trim());
      onNotify(`وظیفه به تاریخ ${formatIsoDateToJalali(postponeDate || storeTomorrow)} منتقل شد.`, 'success');
      setPostponeTarget(null);
      setPostponeReason('');
      await loadTasks(1, false);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'خطا در انتقال وظیفه.', 'error');
    } finally {
      setSubmittingPostpone(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || !backendReady) return;
    setSubmittingDelete(true);
    try {
      await deleteTaskSoft(connection, deleteTarget.id);
      onNotify('وظیفه حذف شد و سابقه آن برای مالک حفظ گردید.', 'success');
      setDeleteTarget(null);
      await loadTasks(1, false);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'خطا در حذف وظیفه.', 'error');
    } finally {
      setSubmittingDelete(false);
    }
  };

  const handleOpenHistory = async (task: TaskItem) => {
    setHistoryTask(task);
    setHistoryEntries([]);
    if (!backendReady) return;
    setLoadingHistory(true);
    try {
      const entries = await fetchTaskHistory(connection, task.id);
      setHistoryEntries(entries);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'خطا در دریافت تاریخچه وظیفه.', 'error');
    } finally {
      setLoadingHistory(false);
    }
  };

  const handleMaterializeRecurring = async () => {
    if (!backendReady) return;
    setLoading(true);
    try {
      const res = await materializeRecurringTasks(connection, storeToday);
      onNotify(
        res.created > 0
          ? `${formatNumber(res.created)} وظیفه تکرارشونده جدید تولید شد.`
          : 'وظایف تکرارشونده تا امروز به‌روز هستند.',
        'success',
      );
      await loadTasks(1, false);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'خطا در بررسی وظایف تکرارشونده.', 'error');
      setLoading(false);
    }
  };

  const handleAddCategory = async (e: FormEvent) => {
    e.preventDefault();
    const label = newCategoryLabel.trim();
    if (!label || !backendReady || !isOwner) return;
    setAddingCategory(true);
    try {
      const res = await addCustomTaskCategory(connection, label);
      setCategories(res.categories);
      setNewCategoryLabel('');
      onNotify('دسته‌بندی جدید اضافه شد.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'خطا در افزودن دسته‌بندی.', 'error');
    } finally {
      setAddingCategory(false);
    }
  };

  const progressPct = counts.today > 0 ? Math.round((counts.todayDone / counts.today) * 100) : 0;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl font-bold text-slate-900 dark:text-slate-100">مدیریت وظایف</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
            امروز فروشگاه: {formatIsoDateToJalali(storeToday)} · منطقه زمانی:{' '}
            <span dir="ltr" className="inline-block font-mono-code">
              {storeTimezone}
            </span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          {backendReady && (
            <button
              type="button"
              disabled={loading}
              onClick={() => void handleMaterializeRecurring()}
              className="min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60 whitespace-nowrap"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>بررسی تکرارشونده‌ها</span>
            </button>
          )}
          <button
            type="button"
            onClick={openCreateModal}
            className="min-h-[42px] px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>وظیفه جدید</span>
          </button>
        </div>
      </div>

      {/* Backend connection notice when not connected to WP Plugin v1.2+ */}
      {!backendReady && (
        <div className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <p className="text-xs text-amber-900 dark:text-amber-200 leading-6">
            نمایش فعلی <strong>پیش‌نمایش نمونه</strong> است. برای ذخیره دائمی وظایف در دیتابیس وردپرس، افزونه تراز نسخه <strong>۱.۲</strong> را روی سایت نصب کرده و با حساب وردپرس وارد شوید.
          </p>
          <button
            type="button"
            onClick={onGoToSettings}
            className="min-h-[36px] px-4 rounded-xl bg-amber-700 hover:bg-amber-800 text-white text-xs font-medium self-start sm:self-auto whitespace-nowrap cursor-pointer"
          >
            رفتن به تنظیمات ورود
          </button>
        </div>
      )}

      {/* Summary KPI strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3" aria-label="خلاصه وضعیت وظایف">
        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <p className="text-xs text-slate-500 dark:text-slate-400">وظایف امروز</p>
          <p className="text-2xl font-bold text-slate-900 dark:text-slate-100 mt-1 tabular-nums">
            {formatNumber(counts.today)}
          </p>
        </div>
        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <p className="text-xs text-slate-500 dark:text-slate-400">تکمیل‌شده امروز</p>
          <p className="text-2xl font-bold text-emerald-700 dark:text-emerald-400 mt-1 tabular-nums">
            {formatNumber(counts.todayDone)}{' '}
            <span className="text-xs font-medium text-slate-400">({formatNumber(progressPct)}٪)</span>
          </p>
        </div>
        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <p className="text-xs text-slate-500 dark:text-slate-400">عقب‌افتاده</p>
          <p
            className={`text-2xl font-bold mt-1 tabular-nums ${
              counts.overdue > 0
                ? 'text-rose-700 dark:text-rose-400'
                : 'text-slate-900 dark:text-slate-100'
            }`}
          >
            {formatNumber(counts.overdue)}
          </p>
        </div>
        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <p className="text-xs text-slate-500 dark:text-slate-400">کل وظایف فعال</p>
          <p className="text-2xl font-bold text-slate-900 dark:text-slate-100 mt-1 tabular-nums">
            {formatNumber(counts.active)}
          </p>
        </div>
      </section>

      {/* Quick tabs */}
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1" role="tablist">
        {(
          [
            { key: 'all', label: `همه (${formatNumber(counts.active)})` },
            { key: 'overdue', label: `عقب‌افتاده (${formatNumber(counts.overdue)})` },
            { key: 'today', label: `امروز (${formatNumber(counts.today)})` },
            { key: 'todo', label: `انجام‌نشده (${formatNumber(counts.todo)})` },
            { key: 'in_progress', label: `در حال انجام (${formatNumber(counts.inProgress)})` },
            { key: 'done', label: `انجام‌شده (${formatNumber(counts.done)})` },
            { key: 'cancelled', label: `لغوشده (${formatNumber(counts.cancelled)})` },
            ...(isOwner ? [{ key: 'deleted' as QuickTab, label: `حذف‌شده‌ها (${formatNumber(counts.deleted)})` }] : []),
          ] as { key: QuickTab; label: string }[]
        ).map((tab) => {
          const active = quickTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setQuickTab(tab.key)}
              className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors tabular-nums ${
                active
                  ? tab.key === 'overdue'
                    ? 'bg-rose-700 text-white'
                    : 'bg-teal-700 text-white dark:bg-teal-600'
                  : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Filters bar */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
        <div className="relative">
          <Search
            className="h-4 w-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="جستجوی عنوان یا توضیحات..."
            className="w-full min-h-[42px] ps-9 pe-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600/35"
          />
        </div>

        <select
          value={priorityFilter}
          onChange={(e) => setPriorityFilter(e.target.value as TaskPriority | 'all')}
          aria-label="فیلتر اولویت"
          className="min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100"
        >
          <option value="all">همه اولویت‌ها</option>
          {(Object.keys(TASK_PRIORITY_LABELS) as TaskPriority[]).map((p) => (
            <option key={p} value={p}>
              اولویت: {TASK_PRIORITY_LABELS[p]}
            </option>
          ))}
        </select>

        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          aria-label="فیلتر دسته‌بندی"
          className="min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100"
        >
          <option value="all">همه دسته‌بندی‌ها</option>
          {categories.map((c) => (
            <option key={c.key} value={c.key}>
              {c.label}
            </option>
          ))}
        </select>

        <select
          value={assigneeFilter}
          onChange={(e) => setAssigneeFilter(e.target.value)}
          aria-label="فیلتر مسئول"
          className="min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100"
        >
          <option value="all">همه مسئولان</option>
          <option value="unassigned">بدون مسئول</option>
          {staff.map((m) => (
            <option key={m.id} value={String(m.id)}>
              {m.displayName} ({m.role === 'owner' ? 'مالک' : 'مدیر داخلی'})
            </option>
          ))}
        </select>
      </div>

      {/* Error Banner */}
      {loadError && (
        <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-800 dark:text-rose-200 flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{loadError}</span>
        </div>
      )}

      {/* Task List */}
      {loading && tasks.length === 0 ? (
        <div className="p-10 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center text-xs text-slate-500">
          در حال دریافت فهرست وظایف...
        </div>
      ) : tasks.length === 0 ? (
        <div className="p-10 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center space-y-2">
          <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            وظیفه‌ای مطابق فیلتر انتخاب‌شده یافت نشد
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            فیلترها را تغییر دهید یا یک وظیفه جدید ثبت کنید.
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {tasks.map((task) => {
            const overdue = isTaskOverdue(task, storeToday);
            const isDeleted = Boolean(task.deletedAt);
            const busy = busyTaskId === task.id;
            return (
              <article
                key={task.id}
                className={`p-4 rounded-2xl bg-white dark:bg-slate-900 border transition-colors ${
                  isDeleted
                    ? 'border-rose-200 dark:border-rose-900/60 opacity-75'
                    : overdue
                      ? 'border-rose-300 dark:border-rose-800'
                      : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                <div className="flex items-start gap-3">
                  {/* Complete checkbox */}
                  {!isDeleted && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleToggleDone(task)}
                      aria-label={task.status === 'done' ? 'برگرداندن به انجام‌نشده' : 'علامت‌گذاری به‌عنوان انجام‌شده'}
                      className={`mt-0.5 h-6 w-6 rounded-lg border flex items-center justify-center shrink-0 cursor-pointer transition-colors disabled:opacity-50 ${
                        task.status === 'done'
                          ? 'bg-emerald-600 border-emerald-600 text-white'
                          : 'border-slate-300 dark:border-slate-600 hover:border-teal-600'
                      }`}
                    >
                      {task.status === 'done' && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
                    </button>
                  )}

                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 space-y-0.5">
                        <h3 className={`text-sm font-bold leading-snug ${STATUS_STYLE[task.status]}`}>
                          {task.title}
                        </h3>
                        {task.notes && (
                          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                            {task.notes}
                          </p>
                        )}
                      </div>
                      <span
                        className={`text-[11px] font-medium px-2 py-0.5 rounded-lg border whitespace-nowrap ${PRIORITY_STYLE[task.priority]}`}
                      >
                        {TASK_PRIORITY_LABELS[task.priority]}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      <span className={`inline-flex items-center gap-1 ${overdue ? 'text-rose-700 dark:text-rose-400 font-semibold' : ''}`}>
                        <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{formatIsoDateToJalali(task.taskDate)}</span>
                        {overdue && <span>(عقب‌افتاده)</span>}
                      </span>
                      {task.dueTime && (
                        <span className="inline-flex items-center gap-1">
                          <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{toPersianDigits(task.dueTime)}</span>
                        </span>
                      )}
                      <span>{getCategoryLabel(task.category, categories)}</span>
                      <span>· {TASK_STATUS_LABELS[task.status]}</span>
                      <span className="inline-flex items-center gap-1">
                        <User className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{task.assigneeName || 'بدون مسئول'}</span>
                      </span>
                      {(task.recurrenceRule !== 'none' || task.parentTaskId) && (
                        <span className="inline-flex items-center gap-1 text-teal-700 dark:text-teal-400">
                          <Repeat className="h-3 w-3" aria-hidden="true" />
                          <span>
                            {task.parentTaskId
                              ? `نمونه تکرار (مادر #${formatNumber(task.parentTaskId)})`
                              : TASK_RECURRENCE_LABELS[task.recurrenceRule]}
                          </span>
                        </span>
                      )}
                      {task.linkedOrderId && (
                        <span>سفارش #{toPersianDigits(String(task.linkedOrderId))}</span>
                      )}
                      {task.postponeCount > 0 && (
                        <span className="text-amber-700 dark:text-amber-400">
                          {formatNumber(task.postponeCount)} بار منتقل‌شده
                        </span>
                      )}
                      {isDeleted && task.deletedAt && (
                        <span className="text-rose-700 dark:text-rose-400 font-medium">
                          حذف‌شده در {formatJalaliFull(task.deletedAt)}
                        </span>
                      )}
                    </div>

                    {task.completionNote && (
                      <p className="text-[11px] text-emerald-800 dark:text-emerald-300 bg-emerald-50/80 dark:bg-emerald-950/30 border border-emerald-200/70 dark:border-emerald-900 rounded-lg px-2.5 py-1.5 inline-flex items-center gap-1.5">
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>{task.completionNote}</span>
                      </p>
                    )}

                    {/* Row Actions */}
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      {!isDeleted && (
                        <>
                          <button
                            type="button"
                            onClick={() => openEditModal(task)}
                            className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Pencil className="h-3 w-3" aria-hidden="true" />
                            <span>ویرایش</span>
                          </button>
                          {canPostponeTask(task) && (
                            <button
                              type="button"
                              onClick={() => {
                                setPostponeTarget(task);
                                setPostponeDate(storeTomorrow);
                                setPostponeReason('');
                              }}
                              className="min-h-[34px] px-2.5 rounded-lg border border-amber-200 dark:border-amber-800 text-[11px] font-medium text-amber-800 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/40 inline-flex items-center gap-1 cursor-pointer"
                            >
                              <CalendarArrowUp className="h-3 w-3" aria-hidden="true" />
                              <span>انتقال به روز بعد</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(task)}
                            className="min-h-[34px] px-2.5 rounded-lg border border-rose-200 dark:border-rose-800 text-[11px] font-medium text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Trash2 className="h-3 w-3" aria-hidden="true" />
                            <span>حذف</span>
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleOpenHistory(task)}
                        className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <History className="h-3 w-3" aria-hidden="true" />
                        <span>تاریخچه</span>
                      </button>
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Pagination */}
      {pagination?.hasMore && (
        <div className="flex justify-center pt-1">
          <button
            type="button"
            disabled={loadingMore}
            onClick={() => void loadTasks(pagination.page + 1, true)}
            className="min-h-[42px] px-5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-800 dark:text-slate-200 cursor-pointer disabled:opacity-60"
          >
            {loadingMore
              ? 'در حال بارگذاری...'
              : `بارگذاری صفحه بعد (${formatNumber(tasks.length)} از ${formatNumber(pagination.total)})`}
          </button>
        </div>
      )}

      {/* Owner-only custom category addition */}
      {backendReady && isOwner && (
        <form
          onSubmit={(e) => void handleAddCategory(e)}
          className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center gap-2.5"
        >
          <span className="text-xs font-semibold text-slate-700 dark:text-slate-300 whitespace-nowrap">
            افزودن دسته‌بندی سفارشی (ویژه مالک):
          </span>
          <input
            type="text"
            value={newCategoryLabel}
            onChange={(e) => setNewCategoryLabel(e.target.value)}
            placeholder="مثلاً: بازاریابی محلی"
            className="flex-1 min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
          />
          <button
            type="submit"
            disabled={addingCategory || newCategoryLabel.trim().length < 2}
            className="min-h-[38px] px-4 rounded-xl bg-slate-900 dark:bg-teal-600 text-white text-xs font-medium cursor-pointer disabled:opacity-50 whitespace-nowrap"
          >
            {addingCategory ? 'در حال ثبت...' : 'افزودن دسته'}
          </button>
        </form>
      )}

      {/* Create/Edit Task Modal */}
      {editorOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/50 p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setEditorOpen(false)}
        >
          <form
            onSubmit={(e) => void handleSaveTask(e)}
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-lg max-h-[90dvh] flex flex-col rounded-t-2xl sm:rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xl overflow-hidden"
          >
            <div className="flex items-center justify-between gap-2 px-5 py-4 border-b border-slate-100 dark:border-slate-800 shrink-0">
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                {editingTask ? 'ویرایش وظیفه' : 'ایجاد وظیفه جدید'}
              </h3>
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                aria-label="بستن"
                className="h-9 w-9 rounded-xl flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3">
              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  عنوان وظیفه *
                </label>
                <input
                  type="text"
                  required
                  value={formTitle}
                  onChange={(e) => setFormTitle(e.target.value)}
                  placeholder="مثلاً: بررسی سفارش‌های جدید"
                  className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  توضیحات
                </label>
                <textarea
                  rows={2}
                  value={formNotes}
                  onChange={(e) => setFormNotes(e.target.value)}
                  placeholder="جزئیات اختیاری..."
                  className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    دسته‌بندی
                  </label>
                  <select
                    value={formCategory}
                    onChange={(e) => setFormCategory(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                  >
                    {categories.map((c) => (
                      <option key={c.key} value={c.key}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    اولویت
                  </label>
                  <select
                    value={formPriority}
                    onChange={(e) => setFormPriority(e.target.value as TaskPriority)}
                    className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                  >
                    {(Object.keys(TASK_PRIORITY_LABELS) as TaskPriority[]).map((p) => (
                      <option key={p} value={p}>
                        {TASK_PRIORITY_LABELS[p]}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    تاریخ سررسید ({formDate ? formatIsoDateToJalali(formDate) : ''})
                  </label>
                  <input
                    type="date"
                    dir="ltr"
                    value={formDate}
                    onChange={(e) => setFormDate(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono-code"
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    ساعت سررسید (اختیاری)
                  </label>
                  <input
                    type="time"
                    dir="ltr"
                    value={formTime}
                    onChange={(e) => setFormTime(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono-code"
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    وضعیت
                  </label>
                  <select
                    value={formStatus}
                    onChange={(e) => setFormStatus(e.target.value as TaskStatus)}
                    className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                  >
                    {(Object.keys(TASK_STATUS_LABELS) as TaskStatus[]).map((s) => (
                      <option key={s} value={s}>
                        {TASK_STATUS_LABELS[s]}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    مسئول انجام (اختیاری)
                  </label>
                  <select
                    value={formAssignee}
                    onChange={(e) => setFormAssignee(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                  >
                    <option value="">بدون مسئول</option>
                    {staff.map((m) => (
                      <option key={m.id} value={String(m.id)}>
                        {m.displayName} ({m.role === 'owner' ? 'مالک' : 'مدیر داخلی'})
                      </option>
                    ))}
                  </select>
                </div>

                {!editingTask?.parentTaskId && (
                  <div className="space-y-1">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      قانون تکرار
                    </label>
                    <select
                      value={formRecurrence}
                      onChange={(e) => setFormRecurrence(e.target.value as TaskRecurrenceRule)}
                      className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                    >
                      {(Object.keys(TASK_RECURRENCE_LABELS) as TaskRecurrenceRule[]).map((r) => (
                        <option key={r} value={r}>
                          {TASK_RECURRENCE_LABELS[r]}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="space-y-1">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    ارتباط با سفارش (اختیاری)
                  </label>
                  <select
                    value={formLinkedOrder}
                    onChange={(e) => setFormLinkedOrder(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                  >
                    <option value="">بدون ارتباط با سفارش</option>
                    {orders.slice(0, 50).map((ord) => (
                      <option key={ord.id} value={String(ord.id)}>
                        #{toPersianDigits(ord.number)} — {ord.customerName}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  یادداشت تکمیلی (اختیاری)
                </label>
                <textarea
                  rows={2}
                  value={formCompletionNote}
                  onChange={(e) => setFormCompletionNote(e.target.value)}
                  placeholder="نتیجه انجام یا توضیح تکمیلی..."
                  className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                />
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-100 dark:border-slate-800 bg-white dark:bg-slate-900 shrink-0 space-y-2 pb-safe">
              {formError && <p className="text-xs font-medium text-rose-700 dark:text-rose-400">{formError}</p>}
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditorOpen(false)}
                  className="min-h-[42px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer"
                >
                  انصراف
                </button>
                <button
                  type="submit"
                  disabled={savingEditor}
                  className="min-h-[42px] px-5 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 text-white text-xs font-medium cursor-pointer disabled:opacity-60"
                >
                  {savingEditor ? 'در حال ذخیره...' : editingTask ? 'ذخیره تغییرات' : 'ثبت وظیفه'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Postpone Confirm Modal */}
      {postponeTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setPostponeTarget(null)}
        >
          <form
            onSubmit={(e) => void handleConfirmPostpone(e)}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-xl"
          >
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
              انتقال وظیفه به روز بعد
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-6">
              آیا مطمئن هستید که می‌خواهید وظیفه «<strong>{postponeTarget.title}</strong>» را منتقل کنید؟ سابقه این انتقال در تاریخچه ثبت می‌شود.
            </p>
            <div className="space-y-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                تاریخ مقصد ({formatIsoDateToJalali(postponeDate)})
              </label>
              <input
                type="date"
                dir="ltr"
                value={postponeDate}
                onChange={(e) => setPostponeDate(e.target.value)}
                className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono-code"
              />
              <input
                type="text"
                value={postponeReason}
                onChange={(e) => setPostponeReason(e.target.value)}
                placeholder="علت انتقال (اختیاری)"
                className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
              />
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setPostponeTarget(null)}
                className="min-h-[40px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer"
              >
                انصراف
              </button>
              <button
                type="submit"
                disabled={submittingPostpone}
                className="min-h-[40px] px-4 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-medium cursor-pointer disabled:opacity-60"
              >
                {submittingPostpone ? 'در حال انتقال...' : 'تأیید انتقال'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Soft Delete Confirm Modal */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setDeleteTarget(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-xl"
          >
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">تأیید حذف وظیفه</h3>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-6">
              آیا از حذف وظیفه «<strong>{deleteTarget.title}</strong>» مطمئن هستید؟ این حذف به‌صورت نرم انجام می‌شود و سابقه آن برای مالک فروشگاه قابل مشاهده می‌ماند.
            </p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="min-h-[40px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer"
              >
                انصراف
              </button>
              <button
                type="button"
                disabled={submittingDelete}
                onClick={() => void handleConfirmDelete()}
                className="min-h-[40px] px-4 rounded-xl bg-rose-700 hover:bg-rose-800 text-white text-xs font-medium cursor-pointer disabled:opacity-60"
              >
                {submittingDelete ? 'در حال حذف...' : 'تأیید حذف'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* History Modal */}
      {historyTask && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setHistoryTask(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md max-h-[85dvh] overflow-y-auto rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                تاریخچه تغییرات: {historyTask.title}
              </h3>
              <button
                type="button"
                onClick={() => setHistoryTask(null)}
                aria-label="بستن"
                className="h-8 w-8 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {!backendReady ? (
              <p className="text-xs text-slate-500">تاریخچه واقعی پس از اتصال به افزونه وردپرس نمایش داده می‌شود.</p>
            ) : loadingHistory ? (
              <p className="text-xs text-slate-500">در حال دریافت تاریخچه...</p>
            ) : historyEntries.length === 0 ? (
              <p className="text-xs text-slate-500">سابقه‌ای برای این وظیفه ثبت نشده است.</p>
            ) : (
              <ol className="space-y-2.5">
                {historyEntries.map((entry) => (
                  <li
                    key={entry.id}
                    className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800 space-y-1 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-800 dark:text-slate-100">
                        {entry.message}
                      </span>
                      <span className="text-[10px] text-slate-400 tabular-nums shrink-0">
                        {formatJalaliFull(entry.createdAt)}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      توسط: {entry.actorName}
                    </p>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
