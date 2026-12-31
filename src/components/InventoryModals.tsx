import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertTriangle,
  History,
  ImagePlus,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import type {
  FinanceHistoryEntry,
  InventoryIssue,
  InventoryIssueStatus,
  InventoryIssueType,
  InventoryMovement,
  Product,
} from '../types';
import {
  INVENTORY_ISSUE_STATUSES,
  INVENTORY_ISSUE_STATUS_LABELS,
  INVENTORY_ISSUE_STATUS_STYLES,
  INVENTORY_ISSUE_TYPES,
  INVENTORY_ISSUE_TYPE_LABELS,
  INVENTORY_MOVEMENT_TYPE_LABELS,
} from '../utils/inventory';
import { formatJalaliFull, formatNumber, toPersianDigits } from '../utils/analytics';

const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

function readValidatedImageFile(
  file: File,
): Promise<{ dataUrl: string } | { error: string }> {
  return new Promise((resolve) => {
    if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
      resolve({ error: 'فقط تصاویر JPG، PNG یا WebP مجاز هستند.' });
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      resolve({ error: 'حداکثر حجم تصویر مجاز ۲ مگابایت است.' });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string' && /^data:image\/(jpeg|png|webp);base64,/.test(reader.result)) {
        resolve({ dataUrl: reader.result });
      } else {
        resolve({ error: 'خواندن فایل تصویر ناموفق بود.' });
      }
    };
    reader.onerror = () => resolve({ error: 'خطا در خواندن فایل تصویر.' });
    reader.readAsDataURL(file);
  });
}

// --- Create Waste / Discrepancy Issue Modal ---

interface InventoryIssueModalProps {
  open: boolean;
  products: Product[];
  isLiveMode: boolean;
  saving: boolean;
  onClose: () => void;
  onUploadImage: (dataUrl: string) => Promise<{ attachmentId: number | null; attachmentUrl: string } | null>;
  onSubmit: (payload: {
    wcProductId: number | null;
    productName: string;
    sku: string;
    issueType: InventoryIssueType;
    quantity: number;
    description: string;
    attachmentId: number | null;
    attachmentUrl: string;
    adjustmentMovementType: 'waste_out' | 'adjustment_out' | 'adjustment_in' | '';
  }) => Promise<boolean>;
}

export function InventoryIssueModal({
  open,
  products,
  isLiveMode,
  saving,
  onClose,
  onUploadImage,
  onSubmit,
}: InventoryIssueModalProps) {
  const [selectedProductId, setSelectedProductId] = useState<string>('');
  const [customProductName, setCustomProductName] = useState('');
  const [issueType, setIssueType] = useState<InventoryIssueType>('damaged');
  const [quantity, setQuantity] = useState('1');
  const [description, setDescription] = useState('');
  const [adjustmentType, setAdjustmentType] = useState<'waste_out' | 'adjustment_out' | 'adjustment_in' | ''>('waste_out');
  const [imagePreview, setImagePreview] = useState('');
  const [uploadedAttachment, setUploadedAttachment] = useState<{
    attachmentId: number | null;
    attachmentUrl: string;
  }>({ attachmentId: null, attachmentUrl: '' });
  const [uploadingImage, setUploadingImage] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setSelectedProductId(products[0] ? String(products[0].id) : '');
    setCustomProductName('');
    setIssueType('damaged');
    setQuantity('1');
    setDescription('');
    setAdjustmentType('waste_out');
    setImagePreview('');
    setUploadedAttachment({ attachmentId: null, attachmentUrl: '' });
    setUploadingImage(false);
    setError('');
  }, [open, products]);

  if (!open) return null;

  async function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    const result = await readValidatedImageFile(file);
    if ('error' in result) {
      setError(result.error);
      return;
    }
    setUploadingImage(true);
    try {
      const uploaded = await onUploadImage(result.dataUrl);
      if (uploaded) {
        setUploadedAttachment(uploaded);
        setImagePreview(uploaded.attachmentUrl || result.dataUrl);
      } else {
        setError('آپلود تصویر ناموفق بود. می‌توانید بدون تصویر ثبت کنید.');
      }
    } finally {
      setUploadingImage(false);
    }
  }

  async function handleFormSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    const qtyNum = Number(quantity);
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
      setError('مقدار باید عددی بزرگ‌تر از صفر باشد.');
      return;
    }
    if (description.trim().length < 3) {
      setError('لطفاً توضیح کوتاهی درباره مشکل یا ضایعات ثبت کنید.');
      return;
    }
    const chosen = selectedProductId
      ? products.find((p) => String(p.id) === selectedProductId) ?? null
      : null;
    const finalName = chosen ? chosen.name : customProductName.trim();
    if (!finalName) {
      setError('انتخاب محصول یا ورود نام کالا الزامی است.');
      return;
    }

    const ok = await onSubmit({
      wcProductId: chosen ? chosen.id : null,
      productName: finalName,
      sku: chosen?.sku ?? '',
      issueType,
      quantity: qtyNum,
      description: description.trim(),
      attachmentId: uploadedAttachment.attachmentId,
      attachmentUrl: uploadedAttachment.attachmentUrl,
      adjustmentMovementType: adjustmentType,
    });
    if (ok) {
      onClose();
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-[2px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="inv-issue-modal-title"
    >
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-lg shadow-xl overflow-hidden max-h-[90vh] flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <h3 id="inv-issue-modal-title" className="text-base font-bold text-slate-900 dark:text-slate-100">
            ثبت ضایعات، کسری یا مغایرت انبار
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="بستن"
            className="h-9 w-9 rounded-xl flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        <form onSubmit={(e) => void handleFormSubmit(e)} className="p-5 overflow-y-auto space-y-4">
          {error && (
            <div role="alert" className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}

          <div>
            <label htmlFor="inv-issue-product" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              محصول مرتبط
            </label>
            <select
              id="inv-issue-product"
              value={selectedProductId}
              onChange={(e) => setSelectedProductId(e.target.value)}
              className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-slate-100"
            >
              {products.map((p) => (
                <option key={p.id} value={String(p.id)}>
                  {p.name} {p.sku ? `(${p.sku})` : ''}
                </option>
              ))}
              <option value="">کالای آزاد (خارج از لیست محصولات)</option>
            </select>
          </div>

          {!selectedProductId && (
            <div>
              <label htmlFor="inv-issue-custom-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                نام کالا *
              </label>
              <input
                id="inv-issue-custom-name"
                type="text"
                value={customProductName}
                onChange={(e) => setCustomProductName(e.target.value)}
                placeholder="نام کالا را وارد کنید..."
                className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label htmlFor="inv-issue-type" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                نوع گزارش *
              </label>
              <select
                id="inv-issue-type"
                value={issueType}
                onChange={(e) => {
                  const next = e.target.value as InventoryIssueType;
                  setIssueType(next);
                  if (next === 'damaged' || next === 'expired') setAdjustmentType('waste_out');
                  else if (next === 'shortage') setAdjustmentType('adjustment_out');
                  else setAdjustmentType('');
                }}
                className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-slate-100"
              >
                {INVENTORY_ISSUE_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {INVENTORY_ISSUE_TYPE_LABELS[t]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="inv-issue-qty" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                تعداد *
              </label>
              <input
                id="inv-issue-qty"
                type="number"
                dir="ltr"
                min="0.001"
                step="any"
                required
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-slate-100 tabular-nums"
              />
            </div>
          </div>

          <div>
            <label htmlFor="inv-issue-movement" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              ثبت همزمان گردش داخلی (اختیاری)
            </label>
            <select
              id="inv-issue-movement"
              value={adjustmentType}
              onChange={(e) =>
                setAdjustmentType(e.target.value as 'waste_out' | 'adjustment_out' | 'adjustment_in' | '')
              }
              className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100"
            >
              <option value="">فقط ثبت گزارش (بدون تغییر موجودی داخلی)</option>
              <option value="waste_out">کسر به‌عنوان ضایعات و خرابی (خروج داخلی)</option>
              <option value="adjustment_out">اصلاح کاهشی موجودی داخلی</option>
              <option value="adjustment_in">اصلاح افزایشی موجودی داخلی</option>
            </select>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
              این ثبت فقط در دفتر داخلی تراز انجام می‌شود و موجودی ووکامرس را تغییر نمی‌دهد.
            </p>
          </div>

          <div>
            <label htmlFor="inv-issue-desc" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              شرح مشکل / علت *
            </label>
            <textarea
              id="inv-issue-desc"
              rows={3}
              required
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="شرح دقیق آسیب‌دیدگی، انقضا یا مغایرت شمارش..."
              className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-slate-100"
            />
          </div>

          <div className="space-y-2">
            <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              تصویر مستند (اختیاری — JPG/PNG/WebP حداکثر ۲ مگابایت)
            </span>
            {imagePreview ? (
              <div className="relative rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden bg-slate-50 dark:bg-slate-800 p-2 flex items-center gap-3">
                <img
                  src={imagePreview}
                  alt="پیش‌نمایش تصویر مستند"
                  className="h-16 w-16 object-cover rounded-lg border border-slate-200 dark:border-slate-700 shrink-0"
                />
                <div className="min-w-0 flex-1 text-[11px] text-slate-600 dark:text-slate-300">
                  تصویر آماده پیوست به این گزارش است.
                  {!isLiveMode && (
                    <span className="block text-amber-700 dark:text-amber-400 mt-0.5">
                      در حالت آزمایشی، فایل در پیش‌نمایش محلی نگهداری می‌شود؛ ذخیره دائمی در کتابخانه رسانه وردپرس انجام می‌شود.
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setImagePreview('');
                    setUploadedAttachment({ attachmentId: null, attachmentUrl: '' });
                  }}
                  aria-label="حذف تصویر"
                  className="h-8 w-8 rounded-lg flex items-center justify-center text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer shrink-0"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ) : (
              <label className="flex items-center justify-center gap-2 h-11 px-4 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer transition-colors">
                <ImagePlus className="h-4 w-4 text-teal-600" />
                <span>{uploadingImage ? 'در حال بررسی و آپلود...' : 'انتخاب تصویر'}</span>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  disabled={uploadingImage}
                  onChange={(e) => void handleFileChange(e)}
                  className="sr-only"
                />
              </label>
            )}
          </div>

          <div className="pt-2 flex items-center justify-end gap-2 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="h-10 px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              انصراف
            </button>
            <button
              type="submit"
              disabled={saving || uploadingImage}
              className="h-10 px-5 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 text-white text-xs font-semibold disabled:opacity-60 cursor-pointer"
            >
              {saving ? 'در حال ثبت...' : 'ثبت گزارش'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// --- Issue Detail & Resolution Modal ---

interface InventoryIssueDetailModalProps {
  open: boolean;
  issue: InventoryIssue | null;
  saving: boolean;
  onClose: () => void;
  onUpdate: (
    issue: InventoryIssue,
    patch: {
      status: InventoryIssueStatus;
      resolutionNote: string;
      adjustmentMovementType: 'waste_out' | 'adjustment_out' | 'adjustment_in' | '';
    },
  ) => Promise<boolean>;
  onViewHistory: (issue: InventoryIssue) => void;
}

export function InventoryIssueDetailModal({
  open,
  issue,
  saving,
  onClose,
  onUpdate,
  onViewHistory,
}: InventoryIssueDetailModalProps) {
  const [status, setStatus] = useState<InventoryIssueStatus>('open');
  const [resolutionNote, setResolutionNote] = useState('');
  const [adjustmentType, setAdjustmentType] = useState<'waste_out' | 'adjustment_out' | 'adjustment_in' | ''>('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open || !issue) return;
    setStatus(issue.status);
    setResolutionNote(issue.resolutionNote || '');
    setAdjustmentType('');
    setError('');
  }, [open, issue]);

  if (!open || !issue) return null;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!issue) return;
    setError('');
    if ((status === 'resolved' || status === 'dismissed') && resolutionNote.trim().length < 3) {
      setError('برای بستن یا رد کردن گزارش، نوشتن توضیح رسیدگی الزامی است.');
      return;
    }
    const ok = await onUpdate(issue, {
      status,
      resolutionNote: resolutionNote.trim(),
      adjustmentMovementType: adjustmentType,
    });
    if (ok) onClose();
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-[2px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="inv-issue-detail-title"
    >
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-lg shadow-xl overflow-hidden max-h-[90vh] flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 id="inv-issue-detail-title" className="text-base font-bold text-slate-900 dark:text-slate-100">
                گزارش #{toPersianDigits(issue.id)} — {INVENTORY_ISSUE_TYPE_LABELS[issue.issueType]}
              </h3>
              <span className={`px-2 py-0.5 rounded-lg border text-[11px] font-medium ${INVENTORY_ISSUE_STATUS_STYLES[issue.status]}`}>
                {INVENTORY_ISSUE_STATUS_LABELS[issue.status]}
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              {issue.productName} · تعداد: <strong className="tabular-nums">{formatNumber(issue.quantity)}</strong>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="بستن"
            className="h-9 w-9 rounded-xl flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="p-5 overflow-y-auto space-y-4">
          {error && (
            <div role="alert" className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}

          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 text-xs space-y-1.5">
            <p className="text-slate-700 dark:text-slate-200 leading-5">{issue.description}</p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              گزارش‌شده توسط {issue.createdByName} · {formatJalaliFull(issue.reportedAt)}
              {issue.linkedMovementId ? ` · گردش متصل: #${toPersianDigits(issue.linkedMovementId)}` : ''}
            </p>
          </div>

          {issue.attachmentUrl && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden bg-slate-50 dark:bg-slate-800">
              <img
                src={issue.attachmentUrl}
                alt="تصویر مستند ضایعات یا مغایرت"
                className="max-h-56 w-full object-contain"
              />
            </div>
          )}

          <div>
            <label htmlFor="inv-issue-upd-status" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              وضعیت بررسی
            </label>
            <select
              id="inv-issue-upd-status"
              value={status}
              onChange={(e) => setStatus(e.target.value as InventoryIssueStatus)}
              className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-slate-100"
            >
              {INVENTORY_ISSUE_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {INVENTORY_ISSUE_STATUS_LABELS[st]}
                </option>
              ))}
            </select>
          </div>

          {!issue.linkedMovementId && (
            <div>
              <label htmlFor="inv-issue-upd-adj" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                ثبت گردش اصلاحی متصل (اختیاری)
              </label>
              <select
                id="inv-issue-upd-adj"
                value={adjustmentType}
                onChange={(e) =>
                  setAdjustmentType(e.target.value as 'waste_out' | 'adjustment_out' | 'adjustment_in' | '')
                }
                className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100"
              >
                <option value="">بدون ثبت گردش جدید</option>
                <option value="waste_out">خروج بابت ضایعات و خرابی</option>
                <option value="adjustment_out">اصلاح کاهشی داخلی</option>
                <option value="adjustment_in">اصلاح افزایشی داخلی</option>
              </select>
            </div>
          )}

          <div>
            <label htmlFor="inv-issue-upd-note" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              توضیح و نتیجه رسیدگی
            </label>
            <textarea
              id="inv-issue-upd-note"
              rows={3}
              value={resolutionNote}
              onChange={(e) => setResolutionNote(e.target.value)}
              placeholder="اقدام انجام‌شده یا علت بستن گزارش..."
              className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-slate-100"
            />
          </div>

          <div className="pt-2 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={() => onViewHistory(issue)}
              className="h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1.5 cursor-pointer"
            >
              <History className="h-3.5 w-3.5" />
              تاریخچه
            </button>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="h-9 px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                بستن
              </button>
              <button
                type="submit"
                disabled={saving}
                className="h-9 px-5 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 text-white text-xs font-semibold disabled:opacity-60 cursor-pointer"
              >
                {saving ? 'در حال ذخیره...' : 'ذخیره تغییرات'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}

// --- Corrective Reversal Modal ---

interface InventoryReverseModalProps {
  open: boolean;
  movement: InventoryMovement | null;
  saving: boolean;
  onClose: () => void;
  onConfirm: (movement: InventoryMovement, reason: string) => Promise<boolean>;
}

export function InventoryReverseModal({
  open,
  movement,
  saving,
  onClose,
  onConfirm,
}: InventoryReverseModalProps) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setReason('');
    setError('');
  }, [open, movement]);

  if (!open || !movement) return null;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!movement) return;
    if (reason.trim().length < 3) {
      setError('ثبت دلیل اصلاح/برگشت (حداقل ۳ کاراکتر) الزامی است.');
      return;
    }
    const ok = await onConfirm(movement, reason.trim());
    if (ok) onClose();
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-[2px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="inv-reverse-modal-title"
    >
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-md shadow-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <h3 id="inv-reverse-modal-title" className="text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <RotateCcw className="h-4 w-4 text-amber-600" />
            ثبت برگشت / اصلاح گردش #{toPersianDigits(movement.id)}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="بستن"
            className="h-9 w-9 rounded-xl flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="p-5 space-y-4">
          <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 flex gap-2.5 leading-5">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <div>
              سابقه اصلی حذف نمی‌شود. یک ردیف اصلاحی با جهت معکوس ({movement.direction === 'in' ? 'خروج' : 'ورود'}{' '}
              <strong className="tabular-nums">{formatNumber(movement.quantity)}</strong> عدد) ثبت می‌شود تا موجودی داخلی دقیق اصلاح شود.
            </div>
          </div>

          <div className="text-xs text-slate-600 dark:text-slate-300 space-y-1 bg-slate-50 dark:bg-slate-800/60 p-3 rounded-xl">
            <div><strong>کالا:</strong> {movement.productName}</div>
            <div><strong>نوع قبلی:</strong> {INVENTORY_MOVEMENT_TYPE_LABELS[movement.movementType]}</div>
            <div><strong>مرجع:</strong> {movement.referenceCode || '—'}</div>
          </div>

          {error && (
            <div role="alert" className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}

          <div>
            <label htmlFor="inv-reverse-reason" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              دلیل اصلاح / برگشت *
            </label>
            <textarea
              id="inv-reverse-reason"
              rows={3}
              required
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="مثال: ثبت اشتباه تعداد در انبارگردانی..."
              className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-slate-100"
            />
          </div>

          <div className="pt-2 flex items-center justify-end gap-2 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="h-9 px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              انصراف
            </button>
            <button
              type="submit"
              disabled={saving}
              className="h-9 px-5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold disabled:opacity-60 cursor-pointer"
            >
              {saving ? 'در حال ثبت...' : 'تأیید و ثبت برگشت'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// --- Audit History Modal ---

interface InventoryHistoryModalProps {
  open: boolean;
  title: string;
  loading: boolean;
  entries: FinanceHistoryEntry[];
  onClose: () => void;
}

export function InventoryHistoryModal({
  open,
  title,
  loading,
  entries,
  onClose,
}: InventoryHistoryModalProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-[2px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="inv-history-modal-title"
    >
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-lg shadow-xl overflow-hidden max-h-[85vh] flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <h3 id="inv-history-modal-title" className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <History className="h-4 w-4 text-teal-600" />
            {title}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="بستن"
            className="h-8 w-8 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto">
          {loading ? (
            <p className="text-xs text-slate-500 text-center py-8">در حال دریافت تاریخچه...</p>
          ) : entries.length === 0 ? (
            <p className="text-xs text-slate-400 text-center py-8">هنوز رویدادی در تاریخچه ثبت نشده است.</p>
          ) : (
            <ol className="space-y-3">
              {entries.map((entry) => (
                <li
                  key={entry.id}
                  className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs space-y-1"
                >
                  <div className="font-medium text-slate-900 dark:text-slate-100">{entry.message}</div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    {entry.actorName} · {formatJalaliFull(entry.createdAt)}
                  </div>
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>
    </div>
  );
}
