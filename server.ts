import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Request, type Response } from 'express';
import type {
  CashCollectionStatus,
  DeliveryErrorCode,
  DeliveryQuote,
  LatLngPoint,
  MenuItem,
  OrderStatus,
  PaymentInitiationResult,
  PaymentMethod,
  ValidatedOrder,
  ValidatedOrderItem,
} from './src/types/menu.ts';
import {
  calculateDeliveryPricing,
  formatDistanceKm,
  isValidCustomerPhone,
  isValidLatLng,
  MAX_DELIVERY_RADIUS_KM,
  parseRouteDurationSeconds,
} from './src/utils/delivery.ts';
import {
  buildCartFingerprint,
  calculatePaymentBreakdown,
  isPaymentVerified,
  roundCurrency,
  toPaise,
} from './src/utils/payment.ts';
import {
  applyVerifiedPaymentOutcome,
  cancelUnverifiedOrder,
  createOrderRecord,
  getOrderRecordById,
  getOrderRecordByPaymentRef,
  markPaymentInitiated,
  updateOrderStatusByStaff,
  verifyOrderAccessToken,
} from './server/orderStore.ts';
import {
  getPaymentProviderConfig,
  initiatePaymentWithProvider,
  parseWebhookEvent,
  verifyWebhookSignature,
} from './server/paymentProvider.ts';

import { getDb } from './server/db.ts';
import { getRestaurantSettings, listAllMenuItems } from './server/catalogStore.ts';
import { registerStorefrontAndAdminRoutes } from './server/adminRoutes.ts';

const rootDir = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const IS_PRODUCTION = process.env.NODE_ENV === 'production';

// Maps Platform attribution override required for AI Studio environment
const MAPS_SOLUTION_ID = 'gmp_mcp_codeassist_v1_aistudio';
const ROUTES_ENDPOINT = 'https://routes.googleapis.com/directions/v2:computeRoutes';
const GEOCODE_ENDPOINT = 'https://maps.googleapis.com/maps/api/geocode/json';

const ORIGIN_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24h (well under 30-day limit)
const ROUTE_CACHE_TTL_MS = 5 * 60 * 1000; // 5m for cart qty tweaks at same pin
const MAX_ROUTE_CACHE_ENTRIES = 200;

function getLiveMenuById(): Map<string, MenuItem> {
  return new Map<string, MenuItem>(listAllMenuItems().map((item) => [item.id, item]));
}

interface ApiErrorPayload {
  error: string;
  code: DeliveryErrorCode;
  distanceKm?: number;
  maxRadiusKm?: number;
}

class DeliveryApiError extends Error {
  status: number;
  code: DeliveryErrorCode;
  distanceKm?: number;
  maxRadiusKm?: number;

  constructor(
    status: number,
    code: DeliveryErrorCode,
    message: string,
    extra?: { distanceKm?: number; maxRadiusKm?: number }
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.distanceKm = extra?.distanceKm;
    this.maxRadiusKm = extra?.maxRadiusKm;
  }
}

interface RouteMetric {
  distanceMeters: number;
  durationSeconds: number;
  encodedPolyline: string | null;
}

let cachedOrigin: {
  address: string;
  coords: LatLngPoint;
  expiresAt: number;
} | null = null;

const routeQuoteCache = new Map<
  string,
  { metric: RouteMetric; expiresAt: number }
>();

function getServerMapsApiKey(): string {
  const serverKey = process.env.GOOGLE_MAPS_SERVER_API_KEY?.trim();
  if (serverKey) return serverKey;
  const fallbackKey = process.env.VITE_GOOGLE_MAPS_API_KEY?.trim();
  return fallbackKey || '';
}

function sendError(res: Response, err: unknown): void {
  if (err instanceof DeliveryApiError) {
    const body: ApiErrorPayload = {
      error: err.message,
      code: err.code,
    };
    if (err.distanceKm !== undefined) body.distanceKm = err.distanceKm;
    if (err.maxRadiusKm !== undefined) body.maxRadiusKm = err.maxRadiusKm;
    res.status(err.status).json(body);
    return;
  }
  res.status(500).json({
    error: 'Unable to calculate delivery details right now. Please try again.',
    code: 'SERVICE_UNAVAILABLE',
  } satisfies ApiErrorPayload);
}

/**
 * Rebuilds cart items and subtotal exclusively from canonical server MENU_ITEMS.
 * Never trusts client-supplied prices or subtotals.
 */
function resolveCartFromServerCatalog(rawItems: unknown): {
  items: ValidatedOrderItem[];
  subtotal: number;
} {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    throw new DeliveryApiError(
      400,
      'EMPTY_CART',
      'Your cart is empty. Add items before checking out.'
    );
  }
  if (rawItems.length > 50) {
    throw new DeliveryApiError(
      400,
      'INVALID_INPUT',
      'Too many distinct items in one order.'
    );
  }

  const liveMenuById = getLiveMenuById();
  const quantityById = new Map<string, number>();
  for (const entry of rawItems) {
    if (typeof entry !== 'object' || entry === null) {
      throw new DeliveryApiError(400, 'INVALID_INPUT', 'Invalid cart item format.');
    }
    const id = (entry as { id?: unknown }).id;
    const quantity = (entry as { quantity?: unknown }).quantity;
    const menuItem = typeof id === 'string' ? liveMenuById.get(id) : undefined;
    if (!menuItem || menuItem.availability === 'unavailable') {
      throw new DeliveryApiError(
        400,
        'INVALID_INPUT',
        'One or more items in your cart are no longer available.'
      );
    }
    if (menuItem.availability === 'sold_out') {
      throw new DeliveryApiError(
        409,
        'INVALID_INPUT',
        `"${menuItem.name}" is currently sold out. Please remove it from your cart.`
      );
    }
    if (
      typeof quantity !== 'number' ||
      !Number.isInteger(quantity) ||
      quantity <= 0 ||
      quantity > 99
    ) {
      throw new DeliveryApiError(
        400,
        'INVALID_INPUT',
        'Item quantities must be whole numbers between 1 and 99.'
      );
    }
    quantityById.set(id as string, (quantityById.get(id as string) ?? 0) + quantity);
  }

  const resolved: ValidatedOrderItem[] = [];
  let subtotal = 0;

  for (const [id, quantity] of quantityById.entries()) {
    const menuItem = liveMenuById.get(id)!;
    const lineTotal = menuItem.price * quantity;
    subtotal += lineTotal;
    resolved.push({
      id: menuItem.id,
      name: menuItem.name,
      unitPrice: menuItem.price,
      quantity,
      lineTotal,
    });
  }

  return { items: resolved, subtotal };
}

/**
 * Resolves the fixed restaurant pickup address into coordinates via Google Geocoding API.
 * All coordinates originate from Google Maps Platform (zero hardcoded coordinates).
 */
async function getRestaurantOrigin(): Promise<{
  address: string;
  coords: LatLngPoint;
}> {
  const settings = getRestaurantSettings();
  if (
    cachedOrigin &&
    cachedOrigin.address === settings.restaurantAddress &&
    cachedOrigin.expiresAt > Date.now()
  ) {
    return { address: cachedOrigin.address, coords: cachedOrigin.coords };
  }

  const apiKey = getServerMapsApiKey();
  if (!apiKey) {
    throw new DeliveryApiError(
      503,
      'MISSING_API_KEY',
      'Google Maps API key is not configured on the server.'
    );
  }

  const url = new URL(GEOCODE_ENDPOINT);
  url.searchParams.set('address', settings.restaurantAddress);
  url.searchParams.set('region', 'in');
  url.searchParams.set('key', apiKey);

  const response = await fetch(url.toString(), {
    method: 'GET',
    signal: AbortSignal.timeout(10000),
  });

  if (response.status === 429) {
    throw new DeliveryApiError(
      429,
      'QUOTA_EXCEEDED',
      'Google Maps quota has been reached. Please try again later.'
    );
  }
  if (!response.ok) {
    throw new DeliveryApiError(
      502,
      'SERVICE_UNAVAILABLE',
      'Google Maps Geocoding service is temporarily unavailable.'
    );
  }

  const data = (await response.json()) as {
    status?: string;
    results?: Array<{
      formatted_address?: string;
      geometry?: { location?: { lat?: number; lng?: number } };
    }>;
  };

  if (data.status === 'OVER_QUERY_LIMIT') {
    throw new DeliveryApiError(
      429,
      'QUOTA_EXCEEDED',
      'Google Maps quota has been reached. Please try again later.'
    );
  }
  if (data.status === 'REQUEST_DENIED') {
    throw new DeliveryApiError(
      503,
      'SERVICE_UNAVAILABLE',
      'Google Maps Geocoding API access was denied. Please check API key permissions.'
    );
  }

  const first = data.results?.[0];
  const lat = first?.geometry?.location?.lat;
  const lng = first?.geometry?.location?.lng;
  if (!isValidLatLng(lat, lng)) {
    throw new DeliveryApiError(
      502,
      'GEOCODE_FAILED',
      'Unable to locate the restaurant pickup address on Google Maps.'
    );
  }

  const origin = {
    address: settings.restaurantAddress,
    coords: { lat: lat as number, lng: lng as number },
  };
  cachedOrigin = {
    ...origin,
    expiresAt: Date.now() + ORIGIN_CACHE_TTL_MS,
  };
  return origin;
}

async function reverseGeocodeCoords(
  lat: number,
  lng: number
): Promise<{ address: string; placeId?: string }> {
  const apiKey = getServerMapsApiKey();
  if (!apiKey) {
    throw new DeliveryApiError(
      503,
      'MISSING_API_KEY',
      'Google Maps API key is not configured on the server.'
    );
  }

  const url = new URL(GEOCODE_ENDPOINT);
  url.searchParams.set('latlng', `${lat},${lng}`);
  url.searchParams.set('language', 'en');
  url.searchParams.set('region', 'in');
  url.searchParams.set('key', apiKey);

  const response = await fetch(url.toString(), {
    method: 'GET',
    signal: AbortSignal.timeout(10000),
  });

  if (response.status === 429) {
    throw new DeliveryApiError(
      429,
      'QUOTA_EXCEEDED',
      'Google Maps quota has been reached. Please try again later.'
    );
  }
  if (!response.ok) {
    throw new DeliveryApiError(
      502,
      'SERVICE_UNAVAILABLE',
      'Unable to look up that location right now.'
    );
  }

  const data = (await response.json()) as {
    status?: string;
    results?: Array<{ formatted_address?: string; place_id?: string }>;
  };

  if (data.status === 'OVER_QUERY_LIMIT') {
    throw new DeliveryApiError(
      429,
      'QUOTA_EXCEEDED',
      'Google Maps quota has been reached. Please try again later.'
    );
  }
  if (data.status === 'REQUEST_DENIED') {
    throw new DeliveryApiError(
      503,
      'SERVICE_UNAVAILABLE',
      'Google Maps Geocoding API access was denied. Please check API key permissions.'
    );
  }
  if (data.status === 'ZERO_RESULTS' || !data.results?.length) {
    throw new DeliveryApiError(
      422,
      'INVALID_ADDRESS',
      'No valid street address found at the selected pin. Please move the pin or search manually.'
    );
  }

  const best = data.results[0];
  const address = best?.formatted_address?.trim();
  if (!address) {
    throw new DeliveryApiError(
      422,
      'INVALID_ADDRESS',
      'Unable to determine a valid address for this pin location.'
    );
  }

  return {
    address,
    placeId: typeof best.place_id === 'string' ? best.place_id : undefined,
  };
}

/**
 * Computes real driving distance via Google Maps Routes API (computeRoutes).
 * Never falls back to straight-line distance or zero fee on failure.
 */
async function computeDrivingRoute(
  origin: LatLngPoint,
  destination: LatLngPoint,
  options: { useCache: boolean }
): Promise<RouteMetric> {
  const cacheKey = `${origin.lat.toFixed(4)},${origin.lng.toFixed(4)}->${destination.lat.toFixed(4)},${destination.lng.toFixed(4)}`;
  if (options.useCache) {
    const cached = routeQuoteCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.metric;
    }
  }

  const apiKey = getServerMapsApiKey();
  if (!apiKey) {
    throw new DeliveryApiError(
      503,
      'MISSING_API_KEY',
      'Google Maps API key is not configured on the server.'
    );
  }

  let response: globalThis.Response;
  try {
    response = await fetch(ROUTES_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask':
          'routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline',
        'X-Goog-Maps-Solution-ID': MAPS_SOLUTION_ID,
      },
      body: JSON.stringify({
        origin: {
          location: {
            latLng: { latitude: origin.lat, longitude: origin.lng },
          },
        },
        destination: {
          location: {
            latLng: { latitude: destination.lat, longitude: destination.lng },
          },
        },
        travelMode: 'DRIVE',
        routingPreference: 'TRAFFIC_AWARE',
        computeAlternativeRoutes: false,
        languageCode: 'en-IN',
        units: 'METRIC',
      }),
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    throw new DeliveryApiError(
      502,
      'ROUTE_FAILED',
      'Unable to reach Google Maps Routes API to calculate driving distance.'
    );
  }

  if (response.status === 429) {
    throw new DeliveryApiError(
      429,
      'QUOTA_EXCEEDED',
      'Google Maps quota has been reached. Please try again later.'
    );
  }

  const payload = (await response.json().catch(() => null)) as {
    routes?: Array<{
      distanceMeters?: number;
      duration?: string;
      polyline?: { encodedPolyline?: string };
    }>;
    error?: { status?: string; message?: string };
  } | null;

  if (!response.ok) {
    if (payload?.error?.status === 'RESOURCE_EXHAUSTED') {
      throw new DeliveryApiError(
        429,
        'QUOTA_EXCEEDED',
        'Google Maps quota has been reached. Please try again later.'
      );
    }
    throw new DeliveryApiError(
      502,
      'ROUTE_FAILED',
      'Unable to calculate driving route to the selected address. Please refine your pin and try again.'
    );
  }

  const route = payload?.routes?.[0];
  if (!route || typeof route.distanceMeters !== 'number' || !Number.isFinite(route.distanceMeters)) {
    throw new DeliveryApiError(
      422,
      'ROUTE_FAILED',
      'No drivable route was found between the restaurant and this location. Please pick a reachable street address.'
    );
  }

  const metric: RouteMetric = {
    distanceMeters: Math.max(0, Math.round(route.distanceMeters)),
    durationSeconds: parseRouteDurationSeconds(route.duration),
    encodedPolyline:
      typeof route.polyline?.encodedPolyline === 'string'
        ? route.polyline.encodedPolyline
        : null,
  };

  if (routeQuoteCache.size >= MAX_ROUTE_CACHE_ENTRIES) {
    const oldestKey = routeQuoteCache.keys().next().value;
    if (typeof oldestKey === 'string') {
      routeQuoteCache.delete(oldestKey);
    }
  }
  routeQuoteCache.set(cacheKey, {
    metric,
    expiresAt: Date.now() + ROUTE_CACHE_TTL_MS,
  });

  return metric;
}

function generateOrderRef(): string {
  const token = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `ES-${token}`;
}

function parseDestinationCoords(body: unknown): LatLngPoint {
  if (typeof body !== 'object' || body === null) {
    throw new DeliveryApiError(
      400,
      'INVALID_ADDRESS',
      'Please select a valid delivery location on the map.'
    );
  }
  const lat = (body as { lat?: unknown }).lat;
  const lng = (body as { lng?: unknown }).lng;
  if (!isValidLatLng(lat, lng)) {
    throw new DeliveryApiError(
      400,
      'INVALID_ADDRESS',
      'Invalid delivery coordinates. Please select a valid location.'
    );
  }
  return { lat: lat as number, lng: lng as number };
}

function parsePaymentMethod(raw: unknown): PaymentMethod {
  if (raw === 'COD') return 'COD';
  if (raw === 'ONLINE_UPI') return 'ONLINE_UPI';
  throw new DeliveryApiError(
    400,
    'INVALID_INPUT',
    'Please select a valid payment method (Pay Online or Cash on Delivery).'
  );
}

function getOrderAccessTokenFromRequest(req: Request): string {
  const headerVal = req.headers['x-order-token'];
  if (typeof headerVal === 'string' && headerVal.trim()) {
    return headerVal.trim();
  }
  const bodyToken = (req.body as { accessToken?: unknown } | undefined)?.accessToken;
  if (typeof bodyToken === 'string' && bodyToken.trim()) {
    return bodyToken.trim();
  }
  return '';
}

function verifyAdminSecret(req: Request): void {
  const configured = (process.env.ADMIN_API_SECRET ?? '').trim();
  if (!configured) {
    throw new DeliveryApiError(
      503,
      'SERVICE_UNAVAILABLE',
      'Staff order management secret is not configured on the server.'
    );
  }
  const provided =
    typeof req.headers['x-admin-secret'] === 'string'
      ? req.headers['x-admin-secret'].trim()
      : '';
  const expectedBuf = Buffer.from(configured, 'utf8');
  const providedBuf = Buffer.from(provided, 'utf8');
  if (
    expectedBuf.length !== providedBuf.length ||
    !crypto.timingSafeEqual(expectedBuf, providedBuf)
  ) {
    throw new DeliveryApiError(
      401,
      'UNAUTHORIZED',
      'Invalid staff authorization secret.'
    );
  }
}

async function computeValidatedOrderDraft(body: {
  items?: unknown;
  customer?: { name?: unknown; phone?: unknown; notes?: unknown };
  destination?: { lat?: unknown; lng?: unknown; address?: unknown };
  paymentMethod?: unknown;
}): Promise<{
  items: ValidatedOrderItem[];
  subtotal: number;
  customerName: string;
  customerPhone: string;
  customerNotes: string;
  deliveryAddress: string;
  destination: LatLngPoint;
  originAddress: string;
  pricing: ReturnType<typeof calculateDeliveryPricing>;
  durationSeconds: number;
  paymentMethod: PaymentMethod;
  cartFingerprint: string;
}> {
  const { items, subtotal } = resolveCartFromServerCatalog(body?.items);
  const paymentMethod = parsePaymentMethod(body?.paymentMethod ?? 'ONLINE_UPI');
  const customerName =
    typeof body?.customer?.name === 'string' ? body.customer.name.trim() : '';
  const customerPhone =
    typeof body?.customer?.phone === 'string' ? body.customer.phone.trim() : '';
  const customerNotes =
    typeof body?.customer?.notes === 'string' ? body.customer.notes.trim() : '';
  const deliveryAddress =
    typeof body?.destination?.address === 'string'
      ? body.destination.address.trim()
      : '';

  if (!customerName || customerName.length > 100) {
    throw new DeliveryApiError(
      400,
      'INVALID_INPUT',
      'Please enter a valid customer name.'
    );
  }
  if (!isValidCustomerPhone(customerPhone)) {
    throw new DeliveryApiError(
      400,
      'INVALID_INPUT',
      'Please enter a valid 10-digit mobile number.'
    );
  }
  if (customerNotes.length > 500) {
    throw new DeliveryApiError(
      400,
      'INVALID_INPUT',
      'Order notes must be 500 characters or fewer.'
    );
  }
  if (!deliveryAddress || deliveryAddress.length > 300) {
    throw new DeliveryApiError(
      400,
      'INVALID_ADDRESS',
      'Please select a valid delivery address.'
    );
  }

  const settings = getRestaurantSettings();
  if (!settings.isOpen) {
    throw new DeliveryApiError(
      403,
      'SERVICE_UNAVAILABLE',
      `${settings.restaurantName} is currently closed and not accepting new orders. Please check back during opening hours (${settings.openingHours}).`
    );
  }
  const destination = parseDestinationCoords(body?.destination);
  const origin = await getRestaurantOrigin();
  const metric = await computeDrivingRoute(origin.coords, destination, {
    useCache: false,
  });
  const pricing = calculateDeliveryPricing(
    subtotal,
    metric.distanceMeters,
    settings.deliveryRadiusKm,
    settings.freeDeliveryThreshold,
    settings.deliveryFeePerKm
  );

  if (pricing.isOutOfArea) {
    throw new DeliveryApiError(
      422,
      'OUT_OF_RANGE',
      `This address is ${formatDistanceKm(pricing.distanceKm)} away by road. We currently deliver within ${settings.deliveryRadiusKm} km of our restaurant.`,
      {
        distanceKm: pricing.distanceKm,
        maxRadiusKm: settings.deliveryRadiusKm,
      }
    );
  }

  const cartFingerprint = buildCartFingerprint(
    items.map((item) => ({ id: item.id, quantity: item.quantity })),
    destination.lat,
    destination.lng,
    paymentMethod
  );

  return {
    items,
    subtotal,
    customerName,
    customerPhone,
    customerNotes,
    deliveryAddress,
    destination,
    originAddress: origin.address,
    pricing,
    durationSeconds: metric.durationSeconds,
    paymentMethod,
    cartFingerprint,
  };
}

function buildOrderObject(
  orderRef: string,
  paymentReference: string,
  draft: Awaited<ReturnType<typeof computeValidatedOrderDraft>>
): ValidatedOrder {
  const now = new Date().toISOString();
  const paymentBreakdown = calculatePaymentBreakdown(
    draft.pricing.total,
    draft.paymentMethod
  );
  const providerConfig = getPaymentProviderConfig();
  const isCod = draft.paymentMethod === 'COD';

  const settings = getRestaurantSettings();
  return {
    orderRef,
    createdAt: now,
    updatedAt: now,
    status: 'Awaiting payment',
    cartFingerprint: draft.cartFingerprint,
    restaurant: {
      name: settings.restaurantName,
      pickupAddress: draft.originAddress,
    },
    customer: {
      name: draft.customerName,
      phone: draft.customerPhone,
      notes: draft.customerNotes,
    },
    delivery: {
      address: draft.deliveryAddress,
      lat: draft.destination.lat,
      lng: draft.destination.lng,
      distanceMeters: draft.pricing.distanceMeters,
      distanceKm: draft.pricing.distanceKm,
      billedKm: draft.pricing.billedKm,
      durationSeconds: draft.durationSeconds,
      maxRadiusKm: draft.pricing.maxRadiusKm,
    },
    items: draft.items,
    pricing: {
      subtotal: draft.subtotal,
      deliveryFee: draft.pricing.deliveryFee,
      total: draft.pricing.total,
      isFreeDelivery: draft.pricing.isFreeDelivery,
      freeDeliveryThreshold: draft.pricing.freeDeliveryThreshold,
      feePerKm: draft.pricing.feePerKm,
      currency: settings.currency,
    },
    payment: {
      method: draft.paymentMethod,
      status: 'AWAITING_PAYMENT',
      requiredAmount: paymentBreakdown.requiredAmount,
      amountReceived: 0,
      remainingAmount: paymentBreakdown.finalTotal,
      currency: settings.currency,
      paymentReference,
      transactionId: null,
      paidAt: null,
      provider: providerConfig.provider,
      providerMode:
        providerConfig.provider === 'unconfigured' ? 'placeholder' : 'live',
      providerOrderId: null,
      providerMessage: null,
      cod: {
        advanceAmount: isCod ? paymentBreakdown.codAdvance : 0,
        cashCollectionAmount: isCod ? paymentBreakdown.codRemaining : 0,
        cashCollectionStatus: isCod ? 'PENDING' : 'NOT_APPLICABLE',
      },
    },
    statusHistory: [
      {
        status: 'Awaiting payment',
        at: now,
        note: 'Order created with server-verified pricing.',
      },
    ],
  };
}

async function createServer() {
  const app = express();

  // Register raw-body webhook route BEFORE express.json() so HMAC-SHA256 verifies exact bytes.
  app.post(
    '/api/payments/webhook',
    express.raw({ type: 'application/json', limit: '128kb' }),
    (req: Request, res: Response) => {
      try {
        const rawBody = Buffer.isBuffer(req.body)
          ? req.body
          : Buffer.from(typeof req.body === 'string' ? req.body : '', 'utf8');
        const signatureHeader =
          (typeof req.headers['x-razorpay-signature'] === 'string'
            ? req.headers['x-razorpay-signature']
            : undefined) ??
          (typeof req.headers['x-payment-signature'] === 'string'
            ? req.headers['x-payment-signature']
            : undefined);

        const verification = verifyWebhookSignature(rawBody, signatureHeader);
        if (!verification.valid) {
          const status =
            verification.reason === 'WEBHOOK_SECRET_NOT_CONFIGURED' ? 503 : 401;
          res.status(status).json({
            error:
              verification.reason === 'WEBHOOK_SECRET_NOT_CONFIGURED'
                ? 'Payment webhook secret is not configured on the server.'
                : 'Invalid payment webhook signature.',
            code: 'UNAUTHORIZED',
          });
          return;
        }

        let parsedJson: unknown;
        try {
          parsedJson = JSON.parse(rawBody.toString('utf8'));
        } catch {
          res.status(400).json({
            error: 'Invalid JSON webhook payload.',
            code: 'INVALID_INPUT',
          });
          return;
        }

        const event = parseWebhookEvent(parsedJson);
        if (!event) {
          res.status(400).json({
            error: 'Unsupported or incomplete payment webhook payload.',
            code: 'INVALID_INPUT',
          });
          return;
        }

        const record = getOrderRecordByPaymentRef(event.paymentReference);
        if (!record) {
          res.status(404).json({
            error: 'No order matches this payment reference.',
            code: 'ORDER_NOT_FOUND',
          });
          return;
        }

        if (event.currency.toUpperCase() !== record.order.payment.currency.toUpperCase()) {
          res.status(422).json({
            error: 'Webhook currency does not match order currency.',
            code: 'PAYMENT_ERROR',
          });
          return;
        }

        // Verify exact required payment amount in paise for succeeded callbacks
        const expectedPaise = toPaise(record.order.payment.requiredAmount);
        if (event.outcome === 'succeeded' && event.amountPaise !== expectedPaise) {
          res.status(422).json({
            error: 'Payment amount does not match the required server-calculated amount.',
            code: 'PAYMENT_ERROR',
          });
          return;
        }

        const result = applyVerifiedPaymentOutcome({
          orderRef: record.order.orderRef,
          eventId: event.eventId,
          transactionId: event.transactionId,
          outcome: event.outcome,
          amountReceived: roundCurrency(event.amountPaise / 100),
          note: event.note,
        });

        res.json({
          received: true,
          duplicate: result.duplicate,
          orderRef: result.order?.orderRef ?? record.order.orderRef,
          status: result.order?.status ?? record.order.status,
          paymentStatus: result.order?.payment.status ?? record.order.payment.status,
        });
      } catch (err) {
        sendError(res, err);
      }
    }
  );

  // Larger JSON body limit strictly for image uploads (magic-byte validated on server)
  app.use('/api/admin/upload', express.json({ limit: '5mb' }));
  app.use(express.json({ limit: '64kb' }));

  // Initialize SQLite schema, defaults, and optional legacy JSON migration on startup
  getDb();

  // Mount public storefront live API, safe image serving, and RBAC-protected /api/admin/* routes
  registerStorefrontAndAdminRoutes(app);

  // 1. Restaurant Pickup Origin (resolved via Google Geocoding API)
  app.get('/api/restaurant/origin', async (_req: Request, res: Response) => {
    try {
      const settings = getRestaurantSettings();
      const origin = await getRestaurantOrigin();
      res.json({
        address: origin.address,
        lat: origin.coords.lat,
        lng: origin.coords.lng,
        maxRadiusKm: settings.deliveryRadiusKm,
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  // 2. Reverse Geocode Proxy (used when dragging map pin or tapping current location)
  app.post('/api/geocode/reverse', async (req: Request, res: Response) => {
    try {
      const coords = parseDestinationCoords(req.body);
      const result = await reverseGeocodeCoords(coords.lat, coords.lng);
      res.json({
        address: result.address,
        lat: coords.lat,
        lng: coords.lng,
        placeId: result.placeId,
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  // 3. Server-Side Delivery Quote (ignores any client-supplied price, distance, or fee)
  app.post('/api/delivery/quote', async (req: Request, res: Response) => {
    try {
      const body = req.body as {
        items?: unknown;
        destination?: unknown;
      };
      const { subtotal } = resolveCartFromServerCatalog(body?.items);
      const destination = parseDestinationCoords(body?.destination);
      const origin = await getRestaurantOrigin();
      const metric = await computeDrivingRoute(origin.coords, destination, {
        useCache: true,
      });
      const settings = getRestaurantSettings();
      const pricing = calculateDeliveryPricing(
        subtotal,
        metric.distanceMeters,
        settings.deliveryRadiusKm,
        settings.freeDeliveryThreshold,
        settings.deliveryFeePerKm
      );

      if (pricing.isOutOfArea) {
        throw new DeliveryApiError(
          422,
          'OUT_OF_RANGE',
          `This address is ${formatDistanceKm(pricing.distanceKm)} away by road. We currently deliver within ${settings.deliveryRadiusKm} km of our restaurant.`,
          {
            distanceKm: pricing.distanceKm,
            maxRadiusKm: settings.deliveryRadiusKm,
          }
        );
      }

      const quote: DeliveryQuote = {
        originAddress: origin.address,
        originCoords: origin.coords,
        destinationCoords: destination,
        distanceMeters: pricing.distanceMeters,
        distanceKm: pricing.distanceKm,
        billedKm: pricing.billedKm,
        durationSeconds: metric.durationSeconds,
        encodedPolyline: metric.encodedPolyline,
        subtotal,
        deliveryFee: pricing.deliveryFee,
        total: pricing.total,
        isFreeDelivery: pricing.isFreeDelivery,
        amountForFreeDelivery: pricing.amountForFreeDelivery,
        freeDeliveryThreshold: pricing.freeDeliveryThreshold,
        feePerKm: pricing.feePerKm,
        maxRadiusKm: pricing.maxRadiusKm,
      };

      res.json(quote);
    } catch (err) {
      sendError(res, err);
    }
  });

  // 4. Server-Side Order Validation (quote validation with canonical pricing & payment breakdown)
  app.post('/api/orders/validate', async (req: Request, res: Response) => {
    try {
      const draft = await computeValidatedOrderDraft(req.body ?? {});
      const orderRef = generateOrderRef();
      const paymentReference = `PAY-${orderRef}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      const order = buildOrderObject(orderRef, paymentReference, draft);
      res.json({ order });
    } catch (err) {
      sendError(res, err);
    }
  });

  // 5. Create Persistent Order (idempotent, server-calculated total + COD 50% split)
  app.post('/api/orders', async (req: Request, res: Response) => {
    try {
      const rawKey =
        typeof req.headers['idempotency-key'] === 'string'
          ? req.headers['idempotency-key'].trim()
          : '';
      if (!rawKey || rawKey.length < 8 || rawKey.length > 128) {
        throw new DeliveryApiError(
          400,
          'INVALID_INPUT',
          'Missing valid Idempotency-Key header for order creation.'
        );
      }

      const draft = await computeValidatedOrderDraft(req.body ?? {});
      const { record, accessToken, duplicate } = createOrderRecord({
        idempotencyKey: rawKey,
        buildOrder: (orderRef, paymentReference) =>
          buildOrderObject(orderRef, paymentReference, draft),
      });

      res.status(duplicate ? 200 : 201).json({
        order: record.order,
        accessToken,
        duplicate,
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  // 6. Initiate Payment (calls authorised provider adapter or returns honest unconfigured placeholder)
  app.post('/api/payments/initiate', async (req: Request, res: Response) => {
    try {
      const body = (req.body ?? {}) as { orderRef?: unknown };
      const orderRef =
        typeof body.orderRef === 'string' ? body.orderRef.trim() : '';
      if (!orderRef) {
        throw new DeliveryApiError(400, 'INVALID_INPUT', 'Order reference is required.');
      }

      const record = getOrderRecordById(orderRef);
      if (!record) {
        throw new DeliveryApiError(404, 'ORDER_NOT_FOUND', 'Order not found.');
      }

      const token = getOrderAccessTokenFromRequest(req);
      if (!verifyOrderAccessToken(record, token)) {
        throw new DeliveryApiError(401, 'UNAUTHORIZED', 'Invalid order access token.');
      }

      if (isPaymentVerified(record.order.payment.status)) {
        const result: PaymentInitiationResult = {
          order: record.order,
          configured: record.order.payment.providerMode === 'live',
          mode: record.order.payment.providerMode,
          provider: record.order.payment.provider,
          paymentReference: record.order.payment.paymentReference,
          requiredAmount: record.order.payment.requiredAmount,
          currency: record.order.payment.currency,
          checkoutUrl: null,
          providerOrderId: record.order.payment.providerOrderId,
          providerKeyId: null,
          message: 'Payment for this order has already been verified.',
        };
        res.json(result);
        return;
      }

      if (record.order.status === 'Cancelled') {
        throw new DeliveryApiError(
          409,
          'INVALID_STATE',
          'This order has been cancelled. Please start a new order from your cart.'
        );
      }

      const initiation = await initiatePaymentWithProvider(record.order);
      const updated = markPaymentInitiated({
        orderRef: record.order.orderRef,
        provider: initiation.provider,
        providerMode: initiation.mode,
        providerOrderId: initiation.providerOrderId,
        providerMessage: initiation.message,
        transitionToPendingVerification: initiation.transitionToPendingVerification,
      });

      const responsePayload: PaymentInitiationResult = {
        order: updated ?? record.order,
        configured: initiation.configured,
        mode: initiation.mode,
        provider: initiation.provider,
        paymentReference: record.order.payment.paymentReference,
        requiredAmount: record.order.payment.requiredAmount,
        currency: record.order.payment.currency,
        checkoutUrl: initiation.checkoutUrl,
        providerOrderId: initiation.providerOrderId,
        providerKeyId: initiation.providerKeyId,
        message: initiation.message,
      };

      res.json(responsePayload);
    } catch (err) {
      if (err instanceof DeliveryApiError) {
        sendError(res, err);
        return;
      }
      res.status(502).json({
        error: 'Unable to initiate payment right now. Please try again.',
        code: 'PAYMENT_ERROR',
      });
    }
  });

  // 7. Cancel Unverified Pending Order (never marks an order paid)
  app.post('/api/payments/cancel', (req: Request, res: Response) => {
    try {
      const body = (req.body ?? {}) as { orderRef?: unknown };
      const orderRef =
        typeof body.orderRef === 'string' ? body.orderRef.trim() : '';
      if (!orderRef) {
        throw new DeliveryApiError(400, 'INVALID_INPUT', 'Order reference is required.');
      }

      const record = getOrderRecordById(orderRef);
      if (!record) {
        throw new DeliveryApiError(404, 'ORDER_NOT_FOUND', 'Order not found.');
      }

      const token = getOrderAccessTokenFromRequest(req);
      if (!verifyOrderAccessToken(record, token)) {
        throw new DeliveryApiError(401, 'UNAUTHORIZED', 'Invalid order access token.');
      }

      const { order, error } = cancelUnverifiedOrder(orderRef);
      if (error || !order) {
        throw new DeliveryApiError(
          409,
          'INVALID_STATE',
          error ?? 'Unable to cancel this order.'
        );
      }

      res.json({ order });
    } catch (err) {
      sendError(res, err);
    }
  });

  // 8. Fetch Order Status & Details (requires per-order access token to protect customer PII)
  app.get('/api/orders/:orderId', (req: Request, res: Response) => {
    try {
      const rawOrderId = req.params.orderId;
      const orderId = (Array.isArray(rawOrderId) ? rawOrderId[0] : rawOrderId ?? '').trim();
      if (!orderId) {
        throw new DeliveryApiError(400, 'INVALID_INPUT', 'Order ID is required.');
      }

      const record = getOrderRecordById(orderId);
      if (!record) {
        throw new DeliveryApiError(404, 'ORDER_NOT_FOUND', 'Order not found.');
      }

      const token = getOrderAccessTokenFromRequest(req);
      if (!verifyOrderAccessToken(record, token)) {
        throw new DeliveryApiError(401, 'UNAUTHORIZED', 'Invalid order access token.');
      }

      res.json({ order: record.order });
    } catch (err) {
      sendError(res, err);
    }
  });

  // 9. Staff Order Status Update (protected by ADMIN_API_SECRET; closed when unset)
  app.post('/api/orders/:orderId/status', (req: Request, res: Response) => {
    try {
      verifyAdminSecret(req);
      const rawOrderId = req.params.orderId;
      const orderId = (Array.isArray(rawOrderId) ? rawOrderId[0] : rawOrderId ?? '').trim();
      const body = (req.body ?? {}) as {
        status?: unknown;
        cashCollectionStatus?: unknown;
        note?: unknown;
      };

      const validStatuses: OrderStatus[] = [
        'Awaiting payment',
        'Payment pending verification',
        'Confirmed',
        'Preparing',
        'Ready for pickup',
        'Out for delivery',
        'Delivered',
        'Cancelled',
        'Payment failed',
      ];
      const nextStatus =
        typeof body.status === 'string' &&
        validStatuses.includes(body.status as OrderStatus)
          ? (body.status as OrderStatus)
          : undefined;

      const validCashStatuses: CashCollectionStatus[] = [
        'NOT_APPLICABLE',
        'PENDING',
        'COLLECTED',
      ];
      const cashCollectionStatus =
        typeof body.cashCollectionStatus === 'string' &&
        validCashStatuses.includes(body.cashCollectionStatus as CashCollectionStatus)
          ? (body.cashCollectionStatus as CashCollectionStatus)
          : undefined;

      if (!nextStatus && !cashCollectionStatus) {
        throw new DeliveryApiError(
          400,
          'INVALID_INPUT',
          'Provide a valid status or cashCollectionStatus to update.'
        );
      }

      const { order, error } = updateOrderStatusByStaff({
        orderRef: orderId,
        nextStatus,
        cashCollectionStatus,
        note: typeof body.note === 'string' ? body.note.trim().slice(0, 240) : undefined,
      });

      if (error === 'ORDER_NOT_FOUND') {
        throw new DeliveryApiError(404, 'ORDER_NOT_FOUND', 'Order not found.');
      }
      if (error || !order) {
        throw new DeliveryApiError(
          409,
          'INVALID_STATE',
          error ?? 'Unable to update order status.'
        );
      }

      res.json({ order });
    } catch (err) {
      sendError(res, err);
    }
  });

  if (!IS_PRODUCTION) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(rootDir, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.use((_req: Request, res: Response) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`EMBER & SPICE server listening on http://localhost:${PORT}`);
  });
}

createServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
