import crypto from 'node:crypto';
import type {
  AdminUser,
  NotificationType,
} from '../src/types/admin.ts';
import type {
  CashCollectionStatus,
  OrderStatus,
  OrderStatusHistoryEntry,
  PaymentStatus,
  ValidatedOrder,
  ValidatedOrderItem,
} from '../src/types/menu.ts';
import { isPaymentVerified, roundCurrency } from '../src/utils/payment.ts';
import { getDb, normalizePhoneKey, runInTransaction } from './db.ts';
import { broadcastAdminEvent } from './events.ts';

export interface StoredOrderRecord {
  order: ValidatedOrder;
  idempotencyKey: string;
  accessTokenHash: string;
  processedEventIds: string[];
}

interface OrderRow {
  order_ref: string;
  customer_id: string | null;
  customer_name: string;
  customer_phone: string;
  customer_notes: string;
  status: OrderStatus;
  cancel_reason: string | null;
  cart_fingerprint: string;
  idempotency_key: string | null;
  access_token_hash: string;
  pickup_address: string;
  delivery_address: string;
  delivery_lat: number;
  delivery_lng: number;
  distance_meters: number;
  distance_km: number;
  billed_km: number;
  duration_seconds: number;
  max_radius_km: number;
  subtotal: number;
  delivery_fee: number;
  total: number;
  is_free_delivery: number;
  free_delivery_threshold: number;
  fee_per_km: number;
  currency: string;
  payment_method: 'ONLINE_UPI' | 'COD';
  payment_status: PaymentStatus;
  required_amount: number;
  amount_received: number;
  remaining_amount: number;
  payment_reference: string;
  transaction_id: string | null;
  paid_at: string | null;
  provider: string;
  provider_mode: 'live' | 'placeholder';
  provider_order_id: string | null;
  provider_message: string | null;
  cod_advance_amount: number;
  cod_cash_amount: number;
  cod_cash_status: CashCollectionStatus;
  cod_collected_by_admin_id: string | null;
  cod_collected_by_name: string | null;
  cod_collected_at: string | null;
  status_history_json: string;
  processed_event_ids_json: string;
  created_at: string;
  updated_at: string;
}

interface OrderItemRow {
  menu_item_id: string;
  name: string;
  unit_price: number;
  quantity: number;
  line_total: number;
}

function hashAccessToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function generateAccessToken(): string {
  return crypto.randomBytes(24).toString('base64url');
}

function getRestaurantNameFromSettings(): string {
  const row = getDb()
    .prepare(`SELECT restaurant_name FROM restaurant_settings WHERE id = 1`)
    .get() as { restaurant_name: string } | undefined;
  return row?.restaurant_name ?? 'EMBER & SPICE';
}

function loadOrderItems(orderRef: string): ValidatedOrderItem[] {
  const rows = getDb()
    .prepare(
      `SELECT menu_item_id, name, unit_price, quantity, line_total FROM order_items WHERE order_ref = ? ORDER BY id ASC`
    )
    .all(orderRef) as unknown as OrderItemRow[];
  return rows.map((r) => ({
    id: r.menu_item_id,
    name: r.name,
    unitPrice: r.unit_price,
    quantity: r.quantity,
    lineTotal: r.line_total,
  }));
}

function hydrateOrderRow(row: OrderRow, restaurantName: string, items: ValidatedOrderItem[]): StoredOrderRecord {
  let history: OrderStatusHistoryEntry[] = [];
  let processedEventIds: string[] = [];
  try {
    history = JSON.parse(row.status_history_json) as OrderStatusHistoryEntry[];
  } catch {
    history = [];
  }
  try {
    processedEventIds = JSON.parse(row.processed_event_ids_json) as string[];
  } catch {
    processedEventIds = [];
  }

  return {
    idempotencyKey: row.idempotency_key ?? '',
    accessTokenHash: row.access_token_hash,
    processedEventIds,
    order: {
      orderRef: row.order_ref,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      status: row.status,
      cancelReason: row.cancel_reason,
      cartFingerprint: row.cart_fingerprint,
      restaurant: {
        name: restaurantName,
        pickupAddress: row.pickup_address,
      },
      customer: {
        name: row.customer_name,
        phone: row.customer_phone,
        notes: row.customer_notes,
      },
      delivery: {
        address: row.delivery_address,
        lat: row.delivery_lat,
        lng: row.delivery_lng,
        distanceMeters: row.distance_meters,
        distanceKm: row.distance_km,
        billedKm: row.billed_km,
        durationSeconds: row.duration_seconds,
        maxRadiusKm: row.max_radius_km,
      },
      items,
      pricing: {
        subtotal: row.subtotal,
        deliveryFee: row.delivery_fee,
        total: row.total,
        isFreeDelivery: row.is_free_delivery === 1,
        freeDeliveryThreshold: row.free_delivery_threshold,
        feePerKm: row.fee_per_km,
        currency: row.currency,
      },
      payment: {
        method: row.payment_method,
        status: row.payment_status,
        requiredAmount: row.required_amount,
        amountReceived: row.amount_received,
        remainingAmount: row.remaining_amount,
        currency: row.currency,
        paymentReference: row.payment_reference,
        transactionId: row.transaction_id,
        paidAt: row.paid_at,
        provider: row.provider,
        providerMode: row.provider_mode,
        providerOrderId: row.provider_order_id,
        providerMessage: row.provider_message,
        cod: {
          advanceAmount: row.cod_advance_amount,
          cashCollectionAmount: row.cod_cash_amount,
          cashCollectionStatus: row.cod_cash_status,
          collectedByAdminId: row.cod_collected_by_admin_id,
          collectedByName: row.cod_collected_by_name,
          collectedAt: row.cod_collected_at,
        },
      },
      statusHistory: history,
    },
  };
}

function createNotificationAndBroadcast(params: {
  type: NotificationType;
  title: string;
  message: string;
  orderRef: string | null;
}): void {
  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  getDb()
    .prepare(`
      INSERT INTO notifications (id, type, title, message, order_ref, is_read, created_at)
      VALUES (?, ?, ?, ?, ?, 0, ?)
    `)
    .run(id, params.type, params.title, params.message, params.orderRef, createdAt);

  broadcastAdminEvent('notification:new', {
    id,
    type: params.type,
    title: params.title,
    message: params.message,
    orderRef: params.orderRef,
    isRead: false,
    createdAt,
  });
}

const ALLOWED_STATUS_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  'Awaiting payment': [
    'Payment pending verification',
    'Confirmed',
    'Payment failed',
    'Cancelled',
  ],
  'Payment pending verification': [
    'Confirmed',
    'Payment failed',
    'Cancelled',
  ],
  Confirmed: ['Preparing', 'Cancelled'],
  Preparing: ['Ready for pickup', 'Cancelled'],
  'Ready for pickup': ['Out for delivery', 'Cancelled'],
  'Out for delivery': ['Delivered', 'Cancelled'],
  Delivered: [],
  Cancelled: [],
  'Payment failed': ['Awaiting payment', 'Payment pending verification', 'Cancelled'],
};

export function createOrderRecord(params: {
  idempotencyKey: string;
  buildOrder: (orderRef: string, paymentReference: string) => ValidatedOrder;
}): { record: StoredOrderRecord; accessToken: string; duplicate: boolean } {
  const restaurantName = getRestaurantNameFromSettings();

  const result = runInTransaction((db) => {
    const existingRow = db
      .prepare(`SELECT * FROM orders WHERE idempotency_key = ?`)
      .get(params.idempotencyKey) as OrderRow | undefined;

    if (existingRow) {
      const nextToken = generateAccessToken();
      db.prepare(`UPDATE orders SET access_token_hash = ? WHERE order_ref = ?`).run(
        hashAccessToken(nextToken),
        existingRow.order_ref
      );
      const updated = db
        .prepare(`SELECT * FROM orders WHERE order_ref = ?`)
        .get(existingRow.order_ref) as unknown as OrderRow;
      return {
        record: hydrateOrderRow(updated, restaurantName, loadOrderItems(updated.order_ref)),
        accessToken: nextToken,
        duplicate: true,
      };
    }

    const seqRow = db
      .prepare(`SELECT value FROM meta WHERE key = 'next_order_sequence'`)
      .get() as { value?: string } | undefined;
    const nextSeq = Math.max(1001, Number(seqRow?.value ?? '1001'));
    db.prepare(`INSERT OR REPLACE INTO meta (key, value) VALUES ('next_order_sequence', ?)`).run(
      String(nextSeq + 1)
    );

    const orderRef = `ES-${nextSeq}`;
    const randomSuffix = crypto.randomBytes(4).toString('hex').toUpperCase();
    const paymentReference = `PAY-${orderRef}-${randomSuffix}`;
    const accessToken = generateAccessToken();
    const order = params.buildOrder(orderRef, paymentReference);

    // Upsert customer record by normalized phone
    const phoneNorm = normalizePhoneKey(order.customer.phone);
    let customerId: string | null = null;
    if (phoneNorm) {
      const existingCust = db
        .prepare(`SELECT id FROM customers WHERE phone_normalized = ?`)
        .get(phoneNorm) as { id: string } | undefined;
      if (existingCust) {
        customerId = existingCust.id;
        db.prepare(`UPDATE customers SET name = ?, phone_display = ?, updated_at = ? WHERE id = ?`).run(
          order.customer.name,
          order.customer.phone,
          order.updatedAt,
          customerId
        );
      } else {
        customerId = crypto.randomUUID();
        db.prepare(`
          INSERT INTO customers (id, phone_normalized, name, phone_display, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?)
        `).run(customerId, phoneNorm, order.customer.name, order.customer.phone, order.createdAt, order.updatedAt);
      }
    }

    db.prepare(`
      INSERT INTO orders (
        order_ref, customer_id, customer_name, customer_phone, customer_notes,
        status, cancel_reason, cart_fingerprint, idempotency_key, access_token_hash,
        pickup_address, delivery_address, delivery_lat, delivery_lng,
        distance_meters, distance_km, billed_km, duration_seconds, max_radius_km,
        subtotal, delivery_fee, total, is_free_delivery, free_delivery_threshold, fee_per_km, currency,
        payment_method, payment_status, required_amount, amount_received, remaining_amount,
        payment_reference, transaction_id, paid_at, provider, provider_mode, provider_order_id, provider_message,
        cod_advance_amount, cod_cash_amount, cod_cash_status,
        status_history_json, processed_event_ids_json, created_at, updated_at
      ) VALUES (
        ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?,
        ?, ?, ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, '[]', ?, ?
      )
    `).run(
      order.orderRef,
      customerId,
      order.customer.name,
      order.customer.phone,
      order.customer.notes,
      order.status,
      order.cartFingerprint,
      params.idempotencyKey,
      hashAccessToken(accessToken),
      order.restaurant.pickupAddress,
      order.delivery.address,
      order.delivery.lat,
      order.delivery.lng,
      order.delivery.distanceMeters,
      order.delivery.distanceKm,
      order.delivery.billedKm,
      order.delivery.durationSeconds,
      order.delivery.maxRadiusKm,
      order.pricing.subtotal,
      order.pricing.deliveryFee,
      order.pricing.total,
      order.pricing.isFreeDelivery ? 1 : 0,
      order.pricing.freeDeliveryThreshold,
      order.pricing.feePerKm,
      order.pricing.currency,
      order.payment.method,
      order.payment.status,
      order.payment.requiredAmount,
      order.payment.amountReceived,
      order.payment.remainingAmount,
      order.payment.paymentReference,
      order.payment.transactionId,
      order.payment.paidAt,
      order.payment.provider,
      order.payment.providerMode,
      order.payment.providerOrderId,
      order.payment.providerMessage,
      order.payment.cod.advanceAmount,
      order.payment.cod.cashCollectionAmount,
      order.payment.cod.cashCollectionStatus,
      JSON.stringify(order.statusHistory),
      order.createdAt,
      order.updatedAt
    );

    const insertItem = db.prepare(`
      INSERT INTO order_items (order_ref, menu_item_id, name, unit_price, quantity, line_total)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    for (const item of order.items) {
      insertItem.run(order.orderRef, item.id, item.name, item.unitPrice, item.quantity, item.lineTotal);
    }

    // Record initial pending payment transaction
    db.prepare(`
      INSERT INTO payment_transactions (
        id, order_ref, payment_reference, event_id, transaction_id,
        tx_type, status, required_amount, amount_received, currency,
        provider, note, created_at
      ) VALUES (?, ?, ?, NULL, NULL, ?, ?, ?, 0, ?, ?, ?, ?)
    `).run(
      crypto.randomUUID(),
      order.orderRef,
      order.payment.paymentReference,
      order.payment.method === 'COD' ? 'cod_advance' : 'online_upi',
      'AWAITING_PAYMENT',
      order.payment.requiredAmount,
      order.payment.currency,
      order.payment.provider,
      order.payment.method === 'COD'
        ? 'Order placed with 50% COD advance required.'
        : 'Order placed awaiting full online UPI payment.',
      order.createdAt
    );

    return {
      record: {
        order,
        idempotencyKey: params.idempotencyKey,
        accessTokenHash: hashAccessToken(accessToken),
        processedEventIds: [],
      },
      accessToken,
      duplicate: false,
    };
  });

  if (!result.duplicate) {
    createNotificationAndBroadcast({
      type: 'new_order',
      title: `New order ${result.record.order.orderRef}`,
      message: `${result.record.order.customer.name} · ₹${result.record.order.pricing.total} (${result.record.order.payment.method === 'COD' ? 'COD 50% advance' : 'UPI'})`,
      orderRef: result.record.order.orderRef,
    });
    broadcastAdminEvent('order:updated', { orderRef: result.record.order.orderRef });
  }

  return result;
}

export function getOrderRecordById(orderRef: string): StoredOrderRecord | null {
  const row = getDb()
    .prepare(`SELECT * FROM orders WHERE order_ref = ?`)
    .get(orderRef) as OrderRow | undefined;
  if (!row) return null;
  return hydrateOrderRow(row, getRestaurantNameFromSettings(), loadOrderItems(row.order_ref));
}

export function getOrderRecordByPaymentRef(paymentRef: string): StoredOrderRecord | null {
  const row = getDb()
    .prepare(`SELECT * FROM orders WHERE payment_reference = ?`)
    .get(paymentRef) as OrderRow | undefined;
  if (!row) return null;
  return hydrateOrderRow(row, getRestaurantNameFromSettings(), loadOrderItems(row.order_ref));
}

export function listAllOrders(): ValidatedOrder[] {
  const db = getDb();
  const restaurantName = getRestaurantNameFromSettings();
  const rows = db
    .prepare(`SELECT * FROM orders ORDER BY created_at DESC`)
    .all() as unknown as OrderRow[];

  if (rows.length === 0) return [];

  const allItems = db
    .prepare(`SELECT order_ref, menu_item_id, name, unit_price, quantity, line_total FROM order_items ORDER BY id ASC`)
    .all() as unknown as Array<OrderItemRow & { order_ref: string }>;

  const itemsByOrder = new Map<string, ValidatedOrderItem[]>();
  for (const item of allItems) {
    const list = itemsByOrder.get(item.order_ref) ?? [];
    list.push({
      id: item.menu_item_id,
      name: item.name,
      unitPrice: item.unit_price,
      quantity: item.quantity,
      lineTotal: item.line_total,
    });
    itemsByOrder.set(item.order_ref, list);
  }

  return rows.map((row) =>
    hydrateOrderRow(row, restaurantName, itemsByOrder.get(row.order_ref) ?? []).order
  );
}

export function verifyOrderAccessToken(
  record: StoredOrderRecord,
  suppliedToken: string
): boolean {
  if (!suppliedToken || typeof suppliedToken !== 'string' || !record.accessTokenHash) {
    return false;
  }
  const expected = Buffer.from(record.accessTokenHash, 'hex');
  const actual = Buffer.from(hashAccessToken(suppliedToken), 'hex');
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

export function markPaymentInitiated(params: {
  orderRef: string;
  provider: string;
  providerMode: 'live' | 'placeholder';
  providerOrderId: string | null;
  providerMessage: string;
  transitionToPendingVerification: boolean;
}): ValidatedOrder | null {
  const restaurantName = getRestaurantNameFromSettings();

  const updated = runInTransaction((db) => {
    const row = db
      .prepare(`SELECT * FROM orders WHERE order_ref = ?`)
      .get(params.orderRef) as OrderRow | undefined;
    if (!row) return null;

    const now = new Date().toISOString();
    let history: OrderStatusHistoryEntry[] = [];
    try {
      history = JSON.parse(row.status_history_json) as OrderStatusHistoryEntry[];
    } catch {
      history = [];
    }

    let nextStatus = row.status;
    let nextPaymentStatus = row.payment_status;
    if (params.transitionToPendingVerification && row.status === 'Awaiting payment') {
      nextStatus = 'Payment pending verification';
      nextPaymentStatus = 'PENDING_VERIFICATION';
      history.push({
        status: 'Payment pending verification',
        at: now,
        note: 'Payment initiated with provider; awaiting server verification.',
      });
    }

    db.prepare(`
      UPDATE orders
      SET provider = ?, provider_mode = ?, provider_order_id = ?, provider_message = ?,
          status = ?, payment_status = ?, status_history_json = ?, updated_at = ?
      WHERE order_ref = ?
    `).run(
      params.provider,
      params.providerMode,
      params.providerOrderId,
      params.providerMessage,
      nextStatus,
      nextPaymentStatus,
      JSON.stringify(history),
      now,
      params.orderRef
    );

    const fresh = db
      .prepare(`SELECT * FROM orders WHERE order_ref = ?`)
      .get(params.orderRef) as unknown as OrderRow;
    return hydrateOrderRow(fresh, restaurantName, loadOrderItems(params.orderRef)).order;
  });

  if (updated) {
    broadcastAdminEvent('order:updated', { orderRef: updated.orderRef });
  }
  return updated;
}

export interface WebhookOutcomeResult {
  order: ValidatedOrder | null;
  duplicate: boolean;
  reason?: string;
}

export function applyVerifiedPaymentOutcome(params: {
  orderRef: string;
  eventId: string;
  transactionId: string;
  outcome: 'succeeded' | 'failed' | 'cancelled' | 'pending';
  amountReceived: number;
  note?: string;
}): WebhookOutcomeResult {
  const restaurantName = getRestaurantNameFromSettings();
  let notifyPayload: {
    type: NotificationType;
    title: string;
    message: string;
    orderRef: string;
  } | null = null;

  const result = runInTransaction((db) => {
    const row = db
      .prepare(`SELECT * FROM orders WHERE order_ref = ?`)
      .get(params.orderRef) as OrderRow | undefined;
    if (!row) {
      return { order: null, duplicate: false, reason: 'ORDER_NOT_FOUND' };
    }

    let processedEventIds: string[] = [];
    let history: OrderStatusHistoryEntry[] = [];
    try {
      processedEventIds = JSON.parse(row.processed_event_ids_json) as string[];
    } catch {
      processedEventIds = [];
    }
    try {
      history = JSON.parse(row.status_history_json) as OrderStatusHistoryEntry[];
    } catch {
      history = [];
    }

    if (processedEventIds.includes(params.eventId)) {
      return {
        order: hydrateOrderRow(row, restaurantName, loadOrderItems(row.order_ref)).order,
        duplicate: true,
        reason: 'DUPLICATE_EVENT',
      };
    }

    if (params.outcome === 'succeeded' && params.transactionId) {
      const existingTxn = db
        .prepare(
          `SELECT id FROM payment_transactions WHERE transaction_id = ? AND status = 'VERIFIED'`
        )
        .get(params.transactionId);
      if (existingTxn) {
        return {
          order: hydrateOrderRow(row, restaurantName, loadOrderItems(row.order_ref)).order,
          duplicate: true,
          reason: 'DUPLICATE_TRANSACTION',
        };
      }
    }

    if (isPaymentVerified(row.payment_status)) {
      processedEventIds.push(params.eventId);
      db.prepare(`UPDATE orders SET processed_event_ids_json = ? WHERE order_ref = ?`).run(
        JSON.stringify(processedEventIds),
        row.order_ref
      );
      return {
        order: hydrateOrderRow(row, restaurantName, loadOrderItems(row.order_ref)).order,
        duplicate: true,
        reason: 'ALREADY_VERIFIED',
      };
    }

    const now = new Date().toISOString();
    processedEventIds.push(params.eventId);
    const isCod = row.payment_method === 'COD';

    let nextOrderStatus: OrderStatus = row.status;
    let nextPaymentStatus: PaymentStatus = row.payment_status;
    let nextAmountReceived = row.amount_received;
    let nextRemaining = row.remaining_amount;
    let nextTxnId = row.transaction_id;
    let nextPaidAt = row.paid_at;
    let txStatus = 'PENDING';

    if (params.outcome === 'succeeded') {
      nextPaymentStatus = isCod ? 'ADVANCE_VERIFIED' : 'VERIFIED';
      nextOrderStatus = 'Confirmed';
      nextAmountReceived = roundCurrency(params.amountReceived);
      nextRemaining = isCod ? row.cod_cash_amount : 0;
      nextTxnId = params.transactionId;
      nextPaidAt = now;
      txStatus = 'VERIFIED';
      history.push({
        status: 'Confirmed',
        at: now,
        note:
          params.note ??
          (isCod
            ? '50% COD advance verified by payment provider.'
            : 'Full UPI payment verified by payment provider.'),
      });

      notifyPayload = isCod
        ? {
            type: 'cod_advance_received',
            title: `COD advance received · ${row.order_ref}`,
            message: `₹${nextAmountReceived} verified. ₹${nextRemaining} remaining on delivery.`,
            orderRef: row.order_ref,
          }
        : {
            type: 'payment_verified',
            title: `Payment verified · ${row.order_ref}`,
            message: `Full UPI payment of ₹${nextAmountReceived} verified.`,
            orderRef: row.order_ref,
          };
    } else if (params.outcome === 'failed') {
      nextPaymentStatus = 'FAILED';
      nextOrderStatus = 'Payment failed';
      nextTxnId = params.transactionId || null;
      txStatus = 'FAILED';
      history.push({
        status: 'Payment failed',
        at: now,
        note: params.note ?? 'Payment provider reported payment failure.',
      });
      notifyPayload = {
        type: 'payment_failed',
        title: `Payment failed · ${row.order_ref}`,
        message: `${row.customer_name}'s payment failed.`,
        orderRef: row.order_ref,
      };
    } else if (params.outcome === 'cancelled') {
      nextPaymentStatus = 'CANCELLED';
      nextOrderStatus = 'Cancelled';
      nextTxnId = params.transactionId || null;
      txStatus = 'CANCELLED';
      history.push({
        status: 'Cancelled',
        at: now,
        note: params.note ?? 'Payment was cancelled before completion.',
      });
      notifyPayload = {
        type: 'order_cancelled',
        title: `Order cancelled · ${row.order_ref}`,
        message: `${row.customer_name}'s order was cancelled before payment completed.`,
        orderRef: row.order_ref,
      };
    } else {
      if (row.status === 'Awaiting payment') {
        nextOrderStatus = 'Payment pending verification';
        nextPaymentStatus = 'PENDING_VERIFICATION';
        history.push({
          status: 'Payment pending verification',
          at: now,
          note: params.note ?? 'Payment is still pending verification with the bank.',
        });
      }
      txStatus = 'PENDING_VERIFICATION';
    }

    db.prepare(`
      UPDATE orders
      SET status = ?, payment_status = ?, amount_received = ?, remaining_amount = ?,
          transaction_id = ?, paid_at = ?, status_history_json = ?, processed_event_ids_json = ?,
          updated_at = ?
      WHERE order_ref = ?
    `).run(
      nextOrderStatus,
      nextPaymentStatus,
      nextAmountReceived,
      nextRemaining,
      nextTxnId,
      nextPaidAt,
      JSON.stringify(history),
      JSON.stringify(processedEventIds),
      now,
      row.order_ref
    );

    db.prepare(`
      INSERT INTO payment_transactions (
        id, order_ref, payment_reference, event_id, transaction_id,
        tx_type, status, required_amount, amount_received, currency,
        provider, note, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      crypto.randomUUID(),
      row.order_ref,
      row.payment_reference,
      params.eventId,
      params.transactionId || null,
      isCod ? 'cod_advance' : 'online_upi',
      txStatus,
      row.required_amount,
      params.outcome === 'succeeded' ? nextAmountReceived : 0,
      row.currency,
      row.provider,
      params.note ?? `Webhook outcome: ${params.outcome}`,
      now
    );

    const fresh = db
      .prepare(`SELECT * FROM orders WHERE order_ref = ?`)
      .get(row.order_ref) as unknown as OrderRow;
    return {
      order: hydrateOrderRow(fresh, restaurantName, loadOrderItems(row.order_ref)).order,
      duplicate: false,
    };
  });

  if (notifyPayload) {
    createNotificationAndBroadcast(notifyPayload);
  }
  if (result.order && !result.duplicate) {
    broadcastAdminEvent('order:updated', { orderRef: result.order.orderRef });
  }
  return result;
}

export function cancelUnverifiedOrder(
  orderRef: string,
  note = 'Cancelled by customer before payment verification.'
): { order: ValidatedOrder | null; error?: string } {
  const restaurantName = getRestaurantNameFromSettings();
  let didCancel = false;

  const outcome = runInTransaction((db) => {
    const row = db
      .prepare(`SELECT * FROM orders WHERE order_ref = ?`)
      .get(orderRef) as OrderRow | undefined;
    if (!row) return { order: null, error: 'ORDER_NOT_FOUND' };

    if (isPaymentVerified(row.payment_status)) {
      return {
        order: hydrateOrderRow(row, restaurantName, loadOrderItems(row.order_ref)).order,
        error: 'Cannot cancel an already verified paid order from checkout.',
      };
    }
    if (row.status === 'Cancelled') {
      return {
        order: hydrateOrderRow(row, restaurantName, loadOrderItems(row.order_ref)).order,
      };
    }

    const now = new Date().toISOString();
    let history: OrderStatusHistoryEntry[] = [];
    try {
      history = JSON.parse(row.status_history_json) as OrderStatusHistoryEntry[];
    } catch {
      history = [];
    }
    history.push({ status: 'Cancelled', at: now, note });

    db.prepare(`
      UPDATE orders
      SET status = 'Cancelled', payment_status = 'CANCELLED', cancel_reason = ?,
          status_history_json = ?, updated_at = ?
      WHERE order_ref = ?
    `).run(note, JSON.stringify(history), now, orderRef);

    didCancel = true;
    const fresh = db
      .prepare(`SELECT * FROM orders WHERE order_ref = ?`)
      .get(orderRef) as unknown as OrderRow;
    return {
      order: hydrateOrderRow(fresh, restaurantName, loadOrderItems(row.order_ref)).order,
    };
  });

  if (didCancel && outcome.order) {
    createNotificationAndBroadcast({
      type: 'order_cancelled',
      title: `Order cancelled · ${outcome.order.orderRef}`,
      message: `${outcome.order.customer.name}: ${note}`,
      orderRef: outcome.order.orderRef,
    });
    broadcastAdminEvent('order:updated', { orderRef: outcome.order.orderRef });
  }
  return outcome;
}

export function updateOrderStatusByStaff(params: {
  orderRef: string;
  nextStatus?: OrderStatus;
  cancelReason?: string;
  cashCollectionStatus?: CashCollectionStatus;
  note?: string;
  actor?: AdminUser;
}): { order: ValidatedOrder | null; error?: string } {
  const restaurantName = getRestaurantNameFromSettings();
  let didCancel = false;

  const outcome = runInTransaction((db) => {
    const row = db
      .prepare(`SELECT * FROM orders WHERE order_ref = ?`)
      .get(params.orderRef) as OrderRow | undefined;
    if (!row) return { order: null, error: 'ORDER_NOT_FOUND' };

    const now = new Date().toISOString();
    let history: OrderStatusHistoryEntry[] = [];
    try {
      history = JSON.parse(row.status_history_json) as OrderStatusHistoryEntry[];
    } catch {
      history = [];
    }

    let nextOrderStatus: OrderStatus = row.status;
    let nextCancelReason = row.cancel_reason;
    let nextCashStatus = row.cod_cash_status;
    let nextRemaining = row.remaining_amount;
    let nextCollectedById = row.cod_collected_by_admin_id;
    let nextCollectedByName = row.cod_collected_by_name;
    let nextCollectedAt = row.cod_collected_at;

    if (params.nextStatus && params.nextStatus !== row.status) {
      const needsVerifiedPayment: OrderStatus[] = [
        'Confirmed',
        'Preparing',
        'Ready for pickup',
        'Out for delivery',
        'Delivered',
      ];
      if (
        needsVerifiedPayment.includes(params.nextStatus) &&
        !isPaymentVerified(row.payment_status)
      ) {
        return {
          order: null,
          error: 'Cannot confirm or fulfil an order before required payment verification.',
        };
      }

      if (params.nextStatus === 'Cancelled') {
        const reason = params.cancelReason?.trim() || params.note?.trim() || '';
        if (!reason) {
          return {
            order: null,
            error: 'Please provide a reason before cancelling an order.',
          };
        }
        nextCancelReason = reason;
        didCancel = true;
      }

      const allowed = ALLOWED_STATUS_TRANSITIONS[row.status] ?? [];
      if (!allowed.includes(params.nextStatus)) {
        return {
          order: null,
          error: `Invalid status transition from "${row.status}" to "${params.nextStatus}".`,
        };
      }

      nextOrderStatus = params.nextStatus;
      history.push({
        status: params.nextStatus,
        at: now,
        note: params.cancelReason?.trim() || params.note,
      });
    }

    if (params.cashCollectionStatus) {
      if (row.payment_method !== 'COD') {
        return {
          order: null,
          error: 'Cash collection status applies only to Cash on Delivery orders.',
        };
      }
      if (params.cashCollectionStatus === 'COLLECTED') {
        if (!isPaymentVerified(row.payment_status)) {
          return {
            order: null,
            error: 'COD advance must be verified before recording cash collection.',
          };
        }
        if (nextOrderStatus !== 'Delivered') {
          return {
            order: null,
            error: 'Cash balance can only be marked collected once the order is Delivered.',
          };
        }
        if (row.cod_cash_status === 'COLLECTED') {
          return {
            order: null,
            error: 'COD cash balance has already been recorded as collected.',
          };
        }
        nextCashStatus = 'COLLECTED';
        nextRemaining = 0;
        nextCollectedById = params.actor?.id ?? null;
        nextCollectedByName = params.actor?.name ?? 'Authorized Admin';
        nextCollectedAt = now;

        db.prepare(`
          INSERT INTO payment_transactions (
            id, order_ref, payment_reference, event_id, transaction_id,
            tx_type, status, required_amount, amount_received, currency,
            provider, recorded_by_admin_id, recorded_by_name, note, created_at
          ) VALUES (?, ?, ?, NULL, NULL, 'cod_cash', 'COLLECTED', ?, ?, ?, 'cash', ?, ?, ?, ?)
        `).run(
          crypto.randomUUID(),
          row.order_ref,
          `${row.payment_reference}-CASH`,
          row.cod_cash_amount,
          row.cod_cash_amount,
          row.currency,
          nextCollectedById,
          nextCollectedByName,
          params.note ?? `Remaining COD cash collected by ${nextCollectedByName}.`,
          now
        );
      } else {
        nextCashStatus = params.cashCollectionStatus;
      }
    }

    db.prepare(`
      UPDATE orders
      SET status = ?, cancel_reason = ?, cod_cash_status = ?, remaining_amount = ?,
          cod_collected_by_admin_id = ?, cod_collected_by_name = ?, cod_collected_at = ?,
          status_history_json = ?, updated_at = ?
      WHERE order_ref = ?
    `).run(
      nextOrderStatus,
      nextCancelReason,
      nextCashStatus,
      nextRemaining,
      nextCollectedById,
      nextCollectedByName,
      nextCollectedAt,
      JSON.stringify(history),
      now,
      params.orderRef
    );

    const fresh = db
      .prepare(`SELECT * FROM orders WHERE order_ref = ?`)
      .get(params.orderRef) as unknown as OrderRow;
    return {
      order: hydrateOrderRow(fresh, restaurantName, loadOrderItems(params.orderRef)).order,
    };
  });

  if (didCancel && outcome.order) {
    createNotificationAndBroadcast({
      type: 'order_cancelled',
      title: `Order cancelled · ${outcome.order.orderRef}`,
      message: outcome.order.cancelReason ?? 'Order cancelled by restaurant admin.',
      orderRef: outcome.order.orderRef,
    });
  }
  if (outcome.order) {
    broadcastAdminEvent('order:updated', { orderRef: outcome.order.orderRef });
  }
  return outcome;
}
