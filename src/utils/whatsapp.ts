import { restaurantConfig } from '../data/restaurant.ts';
import type { ValidatedOrder } from '../types/menu.ts';
import { formatCurrency } from './currency.ts';
import { formatDistanceKm } from './delivery.ts';
import { isOrderConfirmedForNotification } from './payment.ts';

/**
 * Strips any accidental punctuation or spaces so the wa.me URL is always valid.
 */
function sanitizeWhatsAppPhone(phone: string): string {
  return phone.replace(/[^\d]/g, '');
}

/**
 * Builds the confirmed restaurant order notification message.
 * STRICT GUARD: Returns null if the order has not passed server-side payment verification.
 */
export function buildWhatsAppOrderMessage(
  order: ValidatedOrder
): string | null {
  if (!isOrderConfirmedForNotification(order.status, order.payment.status)) {
    return null;
  }

  const orderLines = order.items.map(
    (entry, index) =>
      `${index + 1}. ${entry.name} × ${entry.quantity} — ${formatCurrency(entry.lineTotal)}`
  );

  const deliveryLabel = order.pricing.isFreeDelivery
    ? 'FREE'
    : `${formatCurrency(order.pricing.deliveryFee)} (${order.delivery.billedKm} km × ${formatCurrency(order.pricing.feePerKm)})`;

  const notes = order.customer.notes.trim();
  const isCod = order.payment.method === 'COD';

  const paymentLines = isCod
    ? [
        'PAYMENT METHOD: CASH ON DELIVERY',
        `Advance Paid: ${formatCurrency(order.payment.amountReceived)}`,
        `Remaining Cash: ${formatCurrency(order.payment.cod.cashCollectionAmount)}`,
        'Payment Status: ADVANCE VERIFIED',
      ]
    : [
        'PAYMENT METHOD: UPI',
        `Paid Amount: ${formatCurrency(order.payment.amountReceived)}`,
        'Remaining Amount: ₹0',
        'Payment Status: VERIFIED',
      ];

  const sections = [
    `NEW ORDER — ${order.restaurant.name}`,
    '',
    `Order ID: ${order.orderRef}`,
    `Customer: ${order.customer.name}`,
    `Phone: ${order.customer.phone}`,
    `Delivery Address: ${order.delivery.address}`,
    `Maps Link: https://maps.google.com/?q=${order.delivery.lat.toFixed(6)},${order.delivery.lng.toFixed(6)}`,
    ...(notes ? [`Notes: ${notes}`] : []),
    '',
    'ITEMS',
    ...orderLines,
    '',
    `Food Subtotal: ${formatCurrency(order.pricing.subtotal)}`,
    `Delivery Distance: ${formatDistanceKm(order.delivery.distanceKm)} (billed as ${order.delivery.billedKm} km)`,
    `Delivery Charge: ${deliveryLabel}`,
    `FINAL BILL: ${formatCurrency(order.pricing.total)}`,
    '',
    ...paymentLines,
    ...(order.payment.transactionId
      ? [`Transaction ID: ${order.payment.transactionId}`]
      : []),
    `Payment Reference: ${order.payment.paymentReference}`,
    `ORDER STATUS: ${order.status.toUpperCase()}`,
  ];

  return sections.join('\n');
}

/**
 * Generates a valid https://wa.me/PHONE_NUMBER?text=ENCODED_MESSAGE link
 * ONLY when payment has been verified server-side.
 */
export function buildWhatsAppOrderUrl(order: ValidatedOrder): string | null {
  const message = buildWhatsAppOrderMessage(order);
  if (!message) return null;
  const phone = sanitizeWhatsAppPhone(restaurantConfig.restaurantPhone);
  return `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;
}

/**
 * Generates a direct WhatsApp link for general inquiries or quick ordering from the Contact section.
 */
export function buildDirectWhatsAppUrl(
  phoneOverride?: string,
  nameOverride?: string
): string {
  const phone = sanitizeWhatsAppPhone(phoneOverride || restaurantConfig.restaurantPhone);
  const name = nameOverride || restaurantConfig.restaurantName;
  const message = `Hello ${name}! I would like to place an order from your menu.`;
  return `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;
}
