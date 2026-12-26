import type { OrderStatus } from '../../types/menu';
import type { PaymentLedgerDisplayStatus } from '../../types/admin';

export function formatINR(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: Number.isInteger(safe) ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(safe);
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function orderStatusTone(status: OrderStatus): string {
  switch (status) {
    case 'Delivered':
      return 'text-emerald-400';
    case 'Confirmed':
    case 'Preparing':
    case 'Ready for pickup':
    case 'Out for delivery':
      return 'text-[#F5C16C]';
    case 'Cancelled':
    case 'Payment failed':
      return 'text-rose-400';
    case 'Payment pending verification':
      return 'text-sky-400';
    default:
      return 'text-neutral-300';
  }
}

export function orderStatusDot(status: OrderStatus): string {
  switch (status) {
    case 'Delivered':
      return 'bg-emerald-400';
    case 'Confirmed':
    case 'Preparing':
    case 'Ready for pickup':
    case 'Out for delivery':
      return 'bg-[#E59B3B]';
    case 'Cancelled':
    case 'Payment failed':
      return 'bg-rose-400';
    case 'Payment pending verification':
      return 'bg-sky-400';
    default:
      return 'bg-neutral-500';
  }
}

export function paymentStatusTone(status: PaymentLedgerDisplayStatus): string {
  switch (status) {
    case 'Paid online':
    case 'Cash collected':
    case 'Advance verified':
      return 'text-emerald-400';
    case 'Cash pending':
      return 'text-[#F5C16C]';
    case 'Payment failed':
    case 'Cancelled':
      return 'text-rose-400';
    default:
      return 'text-neutral-300';
  }
}

export function paymentMethodLabel(method: 'ONLINE_UPI' | 'COD'): string {
  return method === 'ONLINE_UPI' ? 'Pay Online (UPI)' : 'COD (50% advance)';
}
