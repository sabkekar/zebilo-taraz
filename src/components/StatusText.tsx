import { useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Package,
  RefreshCcw,
  XCircle,
  AlertCircle,
  PauseCircle,
} from 'lucide-react';
import type { OrderStatus } from '../types';
import { STATUS_LABELS } from '../utils/analytics';

const STATUS_STYLES: Record<OrderStatus, string> = {
  completed: 'text-emerald-700 dark:text-emerald-400',
  processing: 'text-teal-700 dark:text-teal-400',
  'on-hold': 'text-amber-700 dark:text-amber-400',
  pending: 'text-amber-700 dark:text-amber-400',
  cancelled: 'text-rose-700 dark:text-rose-400',
  refunded: 'text-rose-700 dark:text-rose-400',
  failed: 'text-rose-700 dark:text-rose-400',
};

function StatusIcon({ status }: { status: OrderStatus }) {
  const cls = 'h-3.5 w-3.5 shrink-0';
  switch (status) {
    case 'completed':
      return <CheckCircle2 className={cls} aria-hidden="true" />;
    case 'processing':
      return <Clock className={cls} aria-hidden="true" />;
    case 'on-hold':
      return <PauseCircle className={cls} aria-hidden="true" />;
    case 'pending':
      return <AlertCircle className={cls} aria-hidden="true" />;
    case 'refunded':
      return <RefreshCcw className={cls} aria-hidden="true" />;
    case 'cancelled':
    case 'failed':
      return <XCircle className={cls} aria-hidden="true" />;
  }
}

export function StatusText({ status, className = '' }: { status: OrderStatus; className?: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${STATUS_STYLES[status]} ${className}`}
    >
      <StatusIcon status={status} />
      <span>{STATUS_LABELS[status]}</span>
    </span>
  );
}

export function ProductThumb({
  src,
  alt,
  size = 'md',
}: {
  src?: string;
  alt: string;
  size?: 'sm' | 'md' | 'lg';
}) {
  const [failed, setFailed] = useState(false);
  const dims =
    size === 'sm' ? 'h-10 w-10 rounded-lg' : size === 'lg' ? 'h-16 w-16 rounded-xl' : 'h-12 w-12 rounded-xl';

  if (!src || failed) {
    return (
      <div
        className={`${dims} flex shrink-0 items-center justify-center bg-slate-100 text-slate-400 dark:bg-slate-800 dark:text-slate-500 border border-slate-200 dark:border-slate-700`}
        aria-hidden="true"
      >
        <Package className="h-5 w-5" />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`${dims} shrink-0 object-cover bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700`}
    />
  );
}
