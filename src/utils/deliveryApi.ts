import type {
  CartItem,
  CheckoutDetails,
  CreateOrderResponse,
  DeliveryErrorCode,
  DeliveryLocation,
  DeliveryQuote,
  LatLngPoint,
  PaymentInitiationResult,
  PaymentMethod,
  ValidatedOrder,
} from '../types/menu';

export class DeliveryClientError extends Error {
  code: DeliveryErrorCode;
  status: number;
  distanceKm?: number;
  maxRadiusKm?: number;

  constructor(
    message: string,
    code: DeliveryErrorCode,
    status: number,
    extra?: { distanceKm?: number; maxRadiusKm?: number }
  ) {
    super(message);
    this.code = code;
    this.status = status;
    this.distanceKm = extra?.distanceKm;
    this.maxRadiusKm = extra?.maxRadiusKm;
  }
}

export interface RestaurantOriginResponse {
  address: string;
  lat: number;
  lng: number;
  maxRadiusKm: number;
}

function triggerQuotaBannerIfExhausted(
  status: number,
  code?: string
): void {
  if (status === 429 || code === 'QUOTA_EXCEEDED' || code === 'RESOURCE_EXHAUSTED') {
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
  }
}

async function parseJsonError(
  response: Response,
  fallbackMessage: string
): Promise<DeliveryClientError> {
  const payload = (await response.json().catch(() => null)) as {
    error?: string;
    code?: DeliveryErrorCode;
    distanceKm?: number;
    maxRadiusKm?: number;
  } | null;

  const code: DeliveryErrorCode = payload?.code ?? 'SERVICE_UNAVAILABLE';
  triggerQuotaBannerIfExhausted(response.status, code);

  return new DeliveryClientError(
    payload?.error || fallbackMessage,
    code,
    response.status,
    {
      distanceKm: payload?.distanceKm,
      maxRadiusKm: payload?.maxRadiusKm,
    }
  );
}

export async function fetchRestaurantOrigin(
  signal?: AbortSignal
): Promise<RestaurantOriginResponse> {
  const response = await fetch('/api/restaurant/origin', { signal });
  if (!response.ok) {
    throw await parseJsonError(
      response,
      'Unable to load restaurant pickup location.'
    );
  }
  return (await response.json()) as RestaurantOriginResponse;
}

export async function reverseGeocodeLocation(
  coords: LatLngPoint,
  signal?: AbortSignal
): Promise<{ address: string; lat: number; lng: number; placeId?: string }> {
  const response = await fetch('/api/geocode/reverse', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(coords),
    signal,
  });
  if (!response.ok) {
    throw await parseJsonError(
      response,
      'Unable to resolve a street address for this pin.'
    );
  }
  return (await response.json()) as {
    address: string;
    lat: number;
    lng: number;
    placeId?: string;
  };
}

export async function fetchDeliveryQuote(
  items: CartItem[],
  destination: DeliveryLocation,
  signal?: AbortSignal
): Promise<DeliveryQuote> {
  const response = await fetch('/api/delivery/quote', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      items: items.map((entry) => ({
        id: entry.item.id,
        quantity: entry.quantity,
      })),
      destination: {
        lat: destination.lat,
        lng: destination.lng,
        address: destination.address,
      },
    }),
    signal,
  });

  if (!response.ok) {
    throw await parseJsonError(
      response,
      'Unable to calculate driving distance for this address.'
    );
  }
  return (await response.json()) as DeliveryQuote;
}

export async function validateOrderOnServer(
  items: CartItem[],
  customer: CheckoutDetails,
  destination: DeliveryLocation,
  paymentMethod: PaymentMethod = 'ONLINE_UPI'
): Promise<ValidatedOrder> {
  const response = await fetch('/api/orders/validate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      items: items.map((entry) => ({
        id: entry.item.id,
        quantity: entry.quantity,
      })),
      customer: {
        name: customer.customerName.trim(),
        phone: customer.customerPhone.trim(),
        notes: customer.notes.trim(),
      },
      destination: {
        lat: destination.lat,
        lng: destination.lng,
        address: destination.address.trim(),
      },
      paymentMethod,
    }),
  });

  if (!response.ok) {
    throw await parseJsonError(
      response,
      'Unable to validate your order right now. Please try again.'
    );
  }

  const payload = (await response.json()) as { order: ValidatedOrder };
  return payload.order;
}

export async function createOrderOnServer(params: {
  items: CartItem[];
  customer: CheckoutDetails;
  destination: DeliveryLocation;
  paymentMethod: PaymentMethod;
  idempotencyKey: string;
}): Promise<CreateOrderResponse> {
  const response = await fetch('/api/orders', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Idempotency-Key': params.idempotencyKey,
    },
    body: JSON.stringify({
      items: params.items.map((entry) => ({
        id: entry.item.id,
        quantity: entry.quantity,
      })),
      customer: {
        name: params.customer.customerName.trim(),
        phone: params.customer.customerPhone.trim(),
        notes: params.customer.notes.trim(),
      },
      destination: {
        lat: params.destination.lat,
        lng: params.destination.lng,
        address: params.destination.address.trim(),
      },
      paymentMethod: params.paymentMethod,
    }),
  });

  if (!response.ok) {
    throw await parseJsonError(
      response,
      'Unable to create your order right now. Please try again.'
    );
  }

  return (await response.json()) as CreateOrderResponse;
}

export async function initiateOrderPayment(
  orderRef: string,
  accessToken: string
): Promise<PaymentInitiationResult> {
  const response = await fetch('/api/payments/initiate', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-order-token': accessToken,
    },
    body: JSON.stringify({ orderRef }),
  });

  if (!response.ok) {
    throw await parseJsonError(
      response,
      'Unable to start payment right now. Please try again.'
    );
  }

  return (await response.json()) as PaymentInitiationResult;
}

export async function fetchOrderStatus(
  orderRef: string,
  accessToken: string,
  signal?: AbortSignal
): Promise<ValidatedOrder> {
  const response = await fetch(`/api/orders/${encodeURIComponent(orderRef)}`, {
    headers: { 'x-order-token': accessToken },
    signal,
  });

  if (!response.ok) {
    throw await parseJsonError(
      response,
      'Unable to fetch order status right now.'
    );
  }

  const payload = (await response.json()) as { order: ValidatedOrder };
  return payload.order;
}

export async function cancelPendingOrder(
  orderRef: string,
  accessToken: string
): Promise<ValidatedOrder> {
  const response = await fetch('/api/payments/cancel', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-order-token': accessToken,
    },
    body: JSON.stringify({ orderRef }),
  });

  if (!response.ok) {
    throw await parseJsonError(
      response,
      'Unable to cancel this pending order right now.'
    );
  }

  const payload = (await response.json()) as { order: ValidatedOrder };
  return payload.order;
}

