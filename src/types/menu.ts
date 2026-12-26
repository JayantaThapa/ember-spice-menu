export type MenuCategory = string;

export type FilterCategory = 'All' | MenuCategory;

export type MenuItemAvailability = 'available' | 'unavailable' | 'sold_out';

export interface MenuItem {
  id: string;
  name: string;
  description: string;
  price: number;
  category: MenuCategory;
  image: string;
  isVeg: boolean;
  isBestseller?: boolean;
  availability?: MenuItemAvailability;
}

export interface CartItem {
  item: MenuItem;
  quantity: number;
}

export interface LatLngPoint {
  lat: number;
  lng: number;
}

export interface RestaurantConfig {
  restaurantName: string;
  subtitle: string;
  /**
   * International WhatsApp number WITHOUT spaces, plus signs (+), dashes, or punctuation.
   * Example for India (+91 98765 43210): "919876543210"
   */
  restaurantPhone: string;
  displayPhone: string;
  restaurantAddress: string;
  openingHours: string;
  currency: string;
  currencySymbol: string;
  heroImage: string;
  logoUrl?: string | null;
  isOpen?: boolean;
  delivery: {
    freeDeliveryThreshold: number;
    feePerKm: number;
    maxRadiusKm: number;
  };
}

export interface CheckoutDetails {
  customerName: string;
  customerPhone: string;
  notes: string;
}

export type DeliveryLocationSource = 'autocomplete' | 'geolocation' | 'map_pin';

export interface DeliveryLocation {
  address: string;
  lat: number;
  lng: number;
  placeId?: string;
  source: DeliveryLocationSource;
}

export interface DeliveryQuote {
  originAddress: string;
  originCoords: LatLngPoint;
  destinationCoords: LatLngPoint;
  distanceMeters: number;
  distanceKm: number;
  billedKm: number;
  durationSeconds: number;
  encodedPolyline: string | null;
  subtotal: number;
  deliveryFee: number;
  total: number;
  isFreeDelivery: boolean;
  amountForFreeDelivery: number;
  freeDeliveryThreshold: number;
  feePerKm: number;
  maxRadiusKm: number;
}

export interface ValidatedOrderItem {
  id: string;
  name: string;
  unitPrice: number;
  quantity: number;
  lineTotal: number;
}

export type PaymentMethod = 'ONLINE_UPI' | 'COD';

export type PaymentStatus =
  | 'AWAITING_PAYMENT'
  | 'PENDING_VERIFICATION'
  | 'VERIFIED'
  | 'ADVANCE_VERIFIED'
  | 'FAILED'
  | 'CANCELLED';

export type CashCollectionStatus = 'NOT_APPLICABLE' | 'PENDING' | 'COLLECTED';

export type OrderStatus =
  | 'Awaiting payment'
  | 'Payment pending verification'
  | 'Confirmed'
  | 'Preparing'
  | 'Ready for pickup'
  | 'Out for delivery'
  | 'Delivered'
  | 'Cancelled'
  | 'Payment failed';

export interface PaymentBreakdown {
  finalTotal: number;
  paymentMethod: PaymentMethod;
  requiredAmount: number;
  remainingAmount: number;
  codAdvance: number;
  codRemaining: number;
}

export interface OrderPaymentDetails {
  method: PaymentMethod;
  status: PaymentStatus;
  requiredAmount: number;
  amountReceived: number;
  remainingAmount: number;
  currency: string;
  paymentReference: string;
  transactionId: string | null;
  paidAt: string | null;
  provider: string;
  providerMode: 'live' | 'placeholder';
  providerOrderId: string | null;
  providerMessage: string | null;
  cod: {
    advanceAmount: number;
    cashCollectionAmount: number;
    cashCollectionStatus: CashCollectionStatus;
    collectedByAdminId?: string | null;
    collectedByName?: string | null;
    collectedAt?: string | null;
  };
}

export interface OrderStatusHistoryEntry {
  status: OrderStatus;
  at: string;
  note?: string;
}

export interface ValidatedOrder {
  orderRef: string;
  createdAt: string;
  updatedAt: string;
  status: OrderStatus;
  cancelReason?: string | null;
  cartFingerprint: string;
  restaurant: {
    name: string;
    pickupAddress: string;
  };
  customer: {
    name: string;
    phone: string;
    notes: string;
  };
  delivery: {
    address: string;
    lat: number;
    lng: number;
    distanceMeters: number;
    distanceKm: number;
    billedKm: number;
    durationSeconds: number;
    maxRadiusKm: number;
  };
  items: ValidatedOrderItem[];
  pricing: {
    subtotal: number;
    deliveryFee: number;
    total: number;
    isFreeDelivery: boolean;
    freeDeliveryThreshold: number;
    feePerKm: number;
    currency: string;
  };
  payment: OrderPaymentDetails;
  statusHistory: OrderStatusHistoryEntry[];
}

export interface PaymentInitiationResult {
  order: ValidatedOrder;
  configured: boolean;
  mode: 'live' | 'placeholder';
  provider: string;
  paymentReference: string;
  requiredAmount: number;
  currency: string;
  checkoutUrl: string | null;
  providerOrderId: string | null;
  providerKeyId: string | null;
  message: string;
}

export interface CreateOrderResponse {
  order: ValidatedOrder;
  accessToken: string;
  duplicate?: boolean;
}

export type DeliveryErrorCode =
  | 'MISSING_API_KEY'
  | 'QUOTA_EXCEEDED'
  | 'OUT_OF_RANGE'
  | 'INVALID_ADDRESS'
  | 'INVALID_INPUT'
  | 'EMPTY_CART'
  | 'ROUTE_FAILED'
  | 'GEOCODE_FAILED'
  | 'ORDER_NOT_FOUND'
  | 'UNAUTHORIZED'
  | 'INVALID_STATE'
  | 'PAYMENT_ERROR'
  | 'SERVICE_UNAVAILABLE';

