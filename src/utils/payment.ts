import type {
  OrderStatus,
  PaymentBreakdown,
  PaymentMethod,
  PaymentStatus,
} from '../types/menu.ts';

/**
 * Standard currency rounding to two decimal places (paise precision).
 */
export function roundCurrency(amount: number): number {
  return Math.round((amount + Number.EPSILON) * 100) / 100;
}

/**
 * Converts a rupee amount to integer paise for exact payment gateway comparison.
 */
export function toPaise(amount: number): number {
  return Math.round(roundCurrency(amount) * 100);
}

/**
 * Calculates required online payment and remaining cash balance.
 * - ONLINE_UPI: 100% online, 0 cash remaining
 * - COD: 50% advance online (rounded to 2 decimals), remaining 50% cash on delivery
 */
export function calculatePaymentBreakdown(
  finalTotal: number,
  paymentMethod: PaymentMethod
): PaymentBreakdown {
  const safeTotal = roundCurrency(Math.max(0, finalTotal));
  const codAdvance = roundCurrency(safeTotal * 0.5);
  const codRemaining = roundCurrency(safeTotal - codAdvance);

  if (paymentMethod === 'COD') {
    return {
      finalTotal: safeTotal,
      paymentMethod: 'COD',
      requiredAmount: codAdvance,
      remainingAmount: codRemaining,
      codAdvance,
      codRemaining,
    };
  }

  return {
    finalTotal: safeTotal,
    paymentMethod: 'ONLINE_UPI',
    requiredAmount: safeTotal,
    remainingAmount: 0,
    codAdvance,
    codRemaining,
  };
}

/**
 * Deterministic fingerprint of cart items, destination coordinates, and payment method
 * used to detect if the customer changes their cart or delivery pin after initiating payment.
 */
export function buildCartFingerprint(
  items: Array<{ id: string; quantity: number }>,
  destLat: number,
  destLng: number,
  paymentMethod: PaymentMethod
): string {
  const sortedItems = [...items]
    .map((entry) => `${entry.id}:${entry.quantity}`)
    .sort()
    .join(',');
  return `${sortedItems}|${destLat.toFixed(5)},${destLng.toFixed(5)}|${paymentMethod}`;
}

export function isPaymentVerified(status: PaymentStatus): boolean {
  return status === 'VERIFIED' || status === 'ADVANCE_VERIFIED';
}

export function isOrderConfirmedForNotification(
  orderStatus: OrderStatus,
  paymentStatus: PaymentStatus
): boolean {
  const confirmedStatuses: OrderStatus[] = [
    'Confirmed',
    'Preparing',
    'Ready for pickup',
    'Out for delivery',
    'Delivered',
  ];
  return (
    confirmedStatuses.includes(orderStatus) && isPaymentVerified(paymentStatus)
  );
}

export function getPaymentMethodLabel(method: PaymentMethod): string {
  return method === 'COD' ? 'Cash on Delivery' : 'Pay Online (UPI)';
}

export function getPaymentStatusLabel(status: PaymentStatus): string {
  switch (status) {
    case 'AWAITING_PAYMENT':
      return 'Awaiting payment';
    case 'PENDING_VERIFICATION':
      return 'Pending verification';
    case 'VERIFIED':
      return 'VERIFIED';
    case 'ADVANCE_VERIFIED':
      return 'ADVANCE VERIFIED';
    case 'FAILED':
      return 'Payment failed';
    case 'CANCELLED':
      return 'Cancelled';
  }
}

export function getOrderStatusTone(
  status: OrderStatus
): 'success' | 'warning' | 'danger' | 'neutral' {
  switch (status) {
    case 'Confirmed':
    case 'Preparing':
    case 'Ready for pickup':
    case 'Out for delivery':
    case 'Delivered':
      return 'success';
    case 'Awaiting payment':
    case 'Payment pending verification':
      return 'warning';
    case 'Payment failed':
      return 'danger';
    case 'Cancelled':
      return 'neutral';
  }
}
