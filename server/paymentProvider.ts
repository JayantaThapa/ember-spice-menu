import crypto from 'node:crypto';
import type { ValidatedOrder } from '../src/types/menu.ts';
import { toPaise } from '../src/utils/payment.ts';

export type PaymentProviderMode = 'unconfigured' | 'razorpay' | 'webhook';

export interface ProviderInitiationResponse {
  configured: boolean;
  mode: 'live' | 'placeholder';
  provider: string;
  providerOrderId: string | null;
  providerKeyId: string | null;
  checkoutUrl: string | null;
  message: string;
  transitionToPendingVerification: boolean;
}

export interface ParsedWebhookEvent {
  eventId: string;
  paymentReference: string;
  transactionId: string;
  outcome: 'succeeded' | 'failed' | 'cancelled' | 'pending';
  amountPaise: number;
  currency: string;
  note?: string;
}

export function getPaymentProviderConfig(): {
  provider: PaymentProviderMode;
  apiKey: string;
  apiSecret: string;
  webhookSecret: string;
  merchantVpa: string;
  merchantName: string;
} {
  const rawProvider = (process.env.PAYMENT_PROVIDER ?? 'unconfigured')
    .trim()
    .toLowerCase();
  const provider: PaymentProviderMode =
    rawProvider === 'razorpay'
      ? 'razorpay'
      : rawProvider === 'webhook'
        ? 'webhook'
        : 'unconfigured';

  return {
    provider,
    apiKey: (process.env.PAYMENT_API_KEY ?? '').trim(),
    apiSecret: (process.env.PAYMENT_API_SECRET ?? '').trim(),
    webhookSecret: (process.env.PAYMENT_WEBHOOK_SECRET ?? '').trim(),
    merchantVpa: (process.env.UPI_MERCHANT_VPA ?? '').trim(),
    merchantName: (process.env.UPI_MERCHANT_NAME ?? 'EMBER & SPICE').trim(),
  };
}

/**
 * Initiates a payment session with the configured authorised UPI payment provider.
 * When credentials are not configured, returns an explicit placeholder response and
 * NEVER fabricates a successful payment or auto-verifies an order.
 */
export async function initiatePaymentWithProvider(
  order: ValidatedOrder
): Promise<ProviderInitiationResponse> {
  const config = getPaymentProviderConfig();
  const amountPaise = toPaise(order.payment.requiredAmount);

  if (config.provider === 'razorpay' && config.apiKey && config.apiSecret) {
    const basicAuth = Buffer.from(
      `${config.apiKey}:${config.apiSecret}`
    ).toString('base64');

    const response = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basicAuth}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        amount: amountPaise,
        currency: order.payment.currency || 'INR',
        receipt: order.payment.paymentReference,
        notes: {
          orderRef: order.orderRef,
          paymentReference: order.payment.paymentReference,
          paymentMethod: order.payment.method,
        },
      }),
      signal: AbortSignal.timeout(10000),
    });

    if (!response.ok) {
      throw new Error('Payment provider rejected order creation.');
    }

    const data = (await response.json()) as { id?: string };
    if (!data.id) {
      throw new Error('Payment provider did not return an order ID.');
    }

    return {
      configured: true,
      mode: 'live',
      provider: 'razorpay',
      providerOrderId: data.id,
      providerKeyId: config.apiKey,
      checkoutUrl: null,
      message:
        'Payment session created with Razorpay. Complete UPI payment and wait for server verification.',
      transitionToPendingVerification: true,
    };
  }

  if (config.provider === 'webhook' && config.webhookSecret) {
    return {
      configured: true,
      mode: 'live',
      provider: 'webhook',
      providerOrderId: null,
      providerKeyId: null,
      checkoutUrl: null,
      message:
        'Order registered with webhook verification enabled. Complete payment through your authorised merchant gateway; this order will confirm automatically once the signed payment webhook arrives.',
      transitionToPendingVerification: true,
    };
  }

  return {
    configured: false,
    mode: 'placeholder',
    provider: 'unconfigured',
    providerOrderId: null,
    providerKeyId: null,
    checkoutUrl: null,
    message:
      'Automatic UPI payment verification is not connected yet. Configure an authorised merchant payment provider (such as Razorpay, Cashfree, or PhonePe PG) on the server to process live UPI payments. A static Google Pay Business QR code cannot auto-verify orders.',
    transitionToPendingVerification: false,
  };
}

/**
 * Verifies an HMAC-SHA256 webhook signature against the raw request body using timing-safe comparison.
 */
export function verifyWebhookSignature(
  rawBody: Buffer,
  signatureHeader: string | undefined
): { valid: boolean; reason?: string } {
  const { webhookSecret } = getPaymentProviderConfig();
  if (!webhookSecret) {
    return { valid: false, reason: 'WEBHOOK_SECRET_NOT_CONFIGURED' };
  }
  if (!signatureHeader || typeof signatureHeader !== 'string') {
    return { valid: false, reason: 'MISSING_SIGNATURE' };
  }

  const normalizedSig = signatureHeader.trim().replace(/^sha256=/i, '');
  const expectedHex = crypto
    .createHmac('sha256', webhookSecret)
    .update(rawBody)
    .digest('hex');

  const expectedBuf = Buffer.from(expectedHex, 'hex');
  let providedBuf: Buffer;
  try {
    providedBuf = Buffer.from(normalizedSig, 'hex');
  } catch {
    return { valid: false, reason: 'INVALID_SIGNATURE_FORMAT' };
  }

  if (
    expectedBuf.length === 0 ||
    providedBuf.length !== expectedBuf.length
  ) {
    return { valid: false, reason: 'INVALID_SIGNATURE' };
  }

  const valid = crypto.timingSafeEqual(expectedBuf, providedBuf);
  return valid ? { valid: true } : { valid: false, reason: 'SIGNATURE_MISMATCH' };
}

/**
 * Normalizes both standard provider-agnostic webhook payloads and Razorpay webhook payloads.
 */
export function parseWebhookEvent(payload: unknown): ParsedWebhookEvent | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const obj = payload as Record<string, unknown>;

  // Razorpay-compatible payload format
  if (
    typeof obj.event === 'string' &&
    typeof obj.payload === 'object' &&
    obj.payload !== null
  ) {
    const rzPayload = obj.payload as {
      payment?: {
        entity?: {
          id?: string;
          amount?: number;
          currency?: string;
          notes?: { paymentReference?: string };
        };
      };
    };
    const entity = rzPayload.payment?.entity;
    const paymentReference = entity?.notes?.paymentReference?.trim();
    const transactionId = entity?.id?.trim() ?? '';
    const amountPaise =
      typeof entity?.amount === 'number' && Number.isFinite(entity.amount)
        ? Math.round(entity.amount)
        : -1;
    if (!paymentReference || amountPaise < 0) return null;

    let outcome: ParsedWebhookEvent['outcome'] | null = null;
    if (obj.event === 'payment.captured' || obj.event === 'order.paid') {
      outcome = 'succeeded';
    } else if (obj.event === 'payment.failed') {
      outcome = 'failed';
    } else if (obj.event === 'payment.authorized') {
      outcome = 'pending';
    } else {
      return null;
    }

    const eventId = `${obj.event}:${transactionId || paymentReference}`;
    return {
      eventId,
      paymentReference,
      transactionId,
      outcome,
      amountPaise,
      currency: typeof entity?.currency === 'string' ? entity.currency : 'INR',
    };
  }

  // Provider-agnostic normalised format
  const eventId = typeof obj.eventId === 'string' ? obj.eventId.trim() : '';
  const paymentReference =
    typeof obj.paymentReference === 'string' ? obj.paymentReference.trim() : '';
  const transactionId =
    typeof obj.transactionId === 'string' ? obj.transactionId.trim() : '';
  const rawStatus =
    typeof obj.status === 'string' ? obj.status.trim().toLowerCase() : '';
  const amountPaise =
    typeof obj.amountPaise === 'number' && Number.isInteger(obj.amountPaise)
      ? obj.amountPaise
      : -1;

  if (!eventId || !paymentReference || amountPaise < 0) {
    return null;
  }

  let outcome: ParsedWebhookEvent['outcome'] | null = null;
  if (rawStatus === 'succeeded' || rawStatus === 'paid' || rawStatus === 'captured') {
    outcome = 'succeeded';
  } else if (rawStatus === 'failed') {
    outcome = 'failed';
  } else if (rawStatus === 'cancelled' || rawStatus === 'canceled') {
    outcome = 'cancelled';
  } else if (rawStatus === 'pending') {
    outcome = 'pending';
  } else {
    return null;
  }

  return {
    eventId,
    paymentReference,
    transactionId,
    outcome,
    amountPaise,
    currency: typeof obj.currency === 'string' ? obj.currency.trim() : 'INR',
    note: typeof obj.note === 'string' ? obj.note.trim().slice(0, 240) : undefined,
  };
}
