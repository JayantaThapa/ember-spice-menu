import {
  type FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { APIProvider } from '@vis.gl/react-google-maps';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Loader2,
  MessageCircle,
  Minus,
  Plus,
  RefreshCw,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import type {
  CartItem,
  CheckoutDetails,
  DeliveryErrorCode,
  DeliveryLocation,
  DeliveryQuote,
  LatLngPoint,
  PaymentInitiationResult,
  PaymentMethod,
  ValidatedOrder,
} from '../types/menu';
import { formatCurrency } from '../utils/currency';
import {
  formatCoordinates,
  formatDistanceKm,
  isValidCustomerPhone,
} from '../utils/delivery';
import {
  cancelPendingOrder,
  createOrderOnServer,
  DeliveryClientError,
  fetchDeliveryQuote,
  fetchOrderStatus,
  fetchRestaurantOrigin,
  initiateOrderPayment,
} from '../utils/deliveryApi';
import {
  buildCartFingerprint,
  calculatePaymentBreakdown,
  getOrderStatusTone,
  getPaymentMethodLabel,
  getPaymentStatusLabel,
  isOrderConfirmedForNotification,
} from '../utils/payment';
import {
  buildWhatsAppOrderMessage,
  buildWhatsAppOrderUrl,
} from '../utils/whatsapp';
import { DeliveryBreakdown } from './DeliveryBreakdown';
import { DeliveryMapPicker } from './DeliveryMapPicker';
import { PaymentMethodSelector } from './PaymentMethodSelector';

interface CheckoutModalProps {
  isOpen: boolean;
  items: CartItem[];
  subtotal: number;
  checkoutDetails: CheckoutDetails;
  selectedLocation: DeliveryLocation | null;
  onChangeCheckoutDetails: (next: CheckoutDetails) => void;
  onChangeLocation: (location: DeliveryLocation | null) => void;
  onIncrease: (itemId: string) => void;
  onDecrease: (itemId: string) => void;
  onBackToCart: () => void;
  onClose: () => void;
}

const GOOGLE_MAPS_API_KEY = (
  import.meta.env.VITE_GOOGLE_MAPS_API_KEY ?? ''
).trim();

// Stores ONLY the active order ID + access token so refreshing checkout restores live server state
// without caching customer PII or trusting browser payment amounts.
const ACTIVE_ORDER_STORAGE_KEY = 'ember_spice_active_order_v1';

interface SavedOrderRef {
  orderRef: string;
  accessToken: string;
}

function readSavedOrderRef(): SavedOrderRef | null {
  try {
    const raw = window.localStorage.getItem(ACTIVE_ORDER_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedOrderRef>;
    if (
      typeof parsed.orderRef === 'string' &&
      parsed.orderRef.trim() &&
      typeof parsed.accessToken === 'string' &&
      parsed.accessToken.trim()
    ) {
      return {
        orderRef: parsed.orderRef.trim(),
        accessToken: parsed.accessToken.trim(),
      };
    }
    return null;
  } catch {
    return null;
  }
}

function persistSavedOrderRef(saved: SavedOrderRef | null): void {
  try {
    if (!saved) {
      window.localStorage.removeItem(ACTIVE_ORDER_STORAGE_KEY);
      return;
    }
    window.localStorage.setItem(ACTIVE_ORDER_STORAGE_KEY, JSON.stringify(saved));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

function generateIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `es-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

function CheckoutModalBody({
  items,
  subtotal,
  checkoutDetails,
  selectedLocation,
  onChangeCheckoutDetails,
  onChangeLocation,
  onIncrease,
  onDecrease,
  onBackToCart,
  onClose,
}: Omit<CheckoutModalProps, 'isOpen'>) {
  const hasApiKey = Boolean(GOOGLE_MAPS_API_KEY);

  const [originCoords, setOriginCoords] = useState<LatLngPoint | null>(null);
  const [originError, setOriginError] = useState<string | null>(null);
  const [quote, setQuote] = useState<DeliveryQuote | null>(null);
  const [isQuoting, setIsQuoting] = useState(false);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [quoteErrorCode, setQuoteErrorCode] = useState<DeliveryErrorCode | null>(
    null
  );
  const [retryCounter, setRetryCounter] = useState(0);

  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('ONLINE_UPI');
  const [nameError, setNameError] = useState('');
  const [phoneError, setPhoneError] = useState('');
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [activeOrder, setActiveOrder] = useState<ValidatedOrder | null>(null);
  const [activeAccessToken, setActiveAccessToken] = useState<string | null>(null);
  const [initiationInfo, setInitiationInfo] =
    useState<PaymentInitiationResult | null>(null);
  const [isRestoringOrder, setIsRestoringOrder] = useState(false);
  const [isCheckingStatus, setIsCheckingStatus] = useState(false);
  const [isCancelling, setIsCancelling] = useState(false);
  const [orderActionError, setOrderActionError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const nameInputRef = useRef<HTMLInputElement>(null);
  const phoneInputRef = useRef<HTMLInputElement>(null);
  const originLoadedRef = useRef(false);
  const lastQuoteKeyRef = useRef<string | null>(null);
  const restoredOrderRef = useRef(false);

  // One idempotency key per distinct checkout draft; rotated when cart/address/payment changes
  const idempotencyKeyRef = useRef<string>(generateIdempotencyKey());
  const idempotencySignatureRef = useRef<string>('');

  const itemsKey = useMemo(
    () => items.map((entry) => `${entry.item.id}:${entry.quantity}`).join(','),
    [items]
  );
  const destLat = selectedLocation?.lat ?? null;
  const destLng = selectedLocation?.lng ?? null;

  const currentFingerprint = useMemo(() => {
    if (destLat === null || destLng === null || items.length === 0) return null;
    return buildCartFingerprint(
      items.map((entry) => ({ id: entry.item.id, quantity: entry.quantity })),
      destLat,
      destLng,
      paymentMethod
    );
  }, [items, destLat, destLng, paymentMethod]);

  const hasCartOrAddressChanged = useMemo(() => {
    if (!activeOrder || !currentFingerprint) return false;
    return activeOrder.cartFingerprint !== currentFingerprint;
  }, [activeOrder, currentFingerprint]);

  // Restore any active order saved before page refresh (fetches verified status from server)
  useEffect(() => {
    if (restoredOrderRef.current) return;
    restoredOrderRef.current = true;

    const saved = readSavedOrderRef();
    if (!saved) return;

    const controller = new AbortController();
    setIsRestoringOrder(true);
    fetchOrderStatus(saved.orderRef, saved.accessToken, controller.signal)
      .then((order) => {
        if (controller.signal.aborted) return;
        setActiveOrder(order);
        setActiveAccessToken(saved.accessToken);
        setPaymentMethod(order.payment.method);
        setIsRestoringOrder(false);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        persistSavedOrderRef(null);
        setIsRestoringOrder(false);
      });

    return () => {
      controller.abort();
    };
  }, []);

  // Fetch fixed Nagaon restaurant pickup coordinates once via server Geocoding API
  useEffect(() => {
    if (!hasApiKey || originLoadedRef.current) return;
    originLoadedRef.current = true;

    const controller = new AbortController();
    fetchRestaurantOrigin(controller.signal)
      .then((origin) => {
        if (controller.signal.aborted) return;
        setOriginCoords({ lat: origin.lat, lng: origin.lng });
        setOriginError(null);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        originLoadedRef.current = false;
        const message =
          err instanceof DeliveryClientError
            ? err.message
            : 'Unable to load the restaurant pickup location.';
        setOriginError(message);
      });

    return () => {
      controller.abort();
    };
  }, [hasApiKey]);

  // Recalculate server-side driving distance & delivery fee on address or cart changes
  useEffect(() => {
    if (destLat === null || destLng === null || items.length === 0) {
      setQuote(null);
      setQuoteError(null);
      setQuoteErrorCode(null);
      setIsQuoting(false);
      lastQuoteKeyRef.current = null;
      return;
    }

    const requestKey = `${itemsKey}|${destLat.toFixed(6)},${destLng.toFixed(6)}|${retryCounter}`;
    if (lastQuoteKeyRef.current === requestKey) return;

    const controller = new AbortController();
    let settled = false;

    const timerId = window.setTimeout(() => {
      if (controller.signal.aborted) return;
      lastQuoteKeyRef.current = requestKey;
      setIsQuoting(true);
      setQuoteError(null);
      setQuoteErrorCode(null);

      fetchDeliveryQuote(items, selectedLocation!, controller.signal)
        .then((nextQuote) => {
          if (controller.signal.aborted) return;
          settled = true;
          setQuote(nextQuote);
          setOriginCoords(nextQuote.originCoords);
          setQuoteError(null);
          setQuoteErrorCode(null);
          setIsQuoting(false);
        })
        .catch((err: unknown) => {
          if (controller.signal.aborted) return;
          settled = true;
          setQuote(null);
          setIsQuoting(false);
          if (err instanceof DeliveryClientError) {
            setQuoteError(err.message);
            setQuoteErrorCode(err.code);
          } else {
            setQuoteError(
              'Unable to calculate driving distance. Please try again.'
            );
            setQuoteErrorCode('ROUTE_FAILED');
          }
        });
    }, 250);

    return () => {
      controller.abort();
      window.clearTimeout(timerId);
      if (!settled && lastQuoteKeyRef.current === requestKey) {
        lastQuoteKeyRef.current = null;
        setIsQuoting(false);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemsKey, destLat, destLng, retryCounter]);

  const handleRetryQuote = useCallback(() => {
    lastQuoteKeyRef.current = null;
    setRetryCounter((count) => count + 1);
  }, []);

  const handleSelectLocation = useCallback(
    (loc: DeliveryLocation) => {
      setSubmitError(null);
      lastQuoteKeyRef.current = null;
      onChangeLocation(loc);
    },
    [onChangeLocation]
  );

  const handleClearLocation = useCallback(() => {
    setQuote(null);
    setQuoteError(null);
    setQuoteErrorCode(null);
    lastQuoteKeyRef.current = null;
    onChangeLocation(null);
  }, [onChangeLocation]);

  const handleStartNewOrder = useCallback(() => {
    setActiveOrder(null);
    setActiveAccessToken(null);
    setInitiationInfo(null);
    setOrderActionError(null);
    setSubmitError(null);
    persistSavedOrderRef(null);
    idempotencyKeyRef.current = generateIdempotencyKey();
    idempotencySignatureRef.current = '';
  }, []);

  const handleRefreshOrderStatus = useCallback(async () => {
    if (!activeOrder || !activeAccessToken) return;
    setIsCheckingStatus(true);
    setOrderActionError(null);
    try {
      const updated = await fetchOrderStatus(
        activeOrder.orderRef,
        activeAccessToken
      );
      setActiveOrder(updated);
    } catch (err) {
      setOrderActionError(
        err instanceof DeliveryClientError
          ? err.message
          : 'Unable to refresh payment status right now.'
      );
    } finally {
      setIsCheckingStatus(false);
    }
  }, [activeOrder, activeAccessToken]);

  const handleCancelOrder = useCallback(async () => {
    if (!activeOrder || !activeAccessToken) return;
    setIsCancelling(true);
    setOrderActionError(null);
    try {
      const updated = await cancelPendingOrder(
        activeOrder.orderRef,
        activeAccessToken
      );
      setActiveOrder(updated);
    } catch (err) {
      setOrderActionError(
        err instanceof DeliveryClientError
          ? err.message
          : 'Unable to cancel this order right now.'
      );
    } finally {
      setIsCancelling(false);
    }
  }, [activeOrder, activeAccessToken]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitError(null);

    const trimmedName = checkoutDetails.customerName.trim();
    const trimmedPhone = checkoutDetails.customerPhone.trim();

    let hasError = false;
    if (!trimmedName) {
      setNameError('Please enter your full name.');
      nameInputRef.current?.focus();
      hasError = true;
    } else {
      setNameError('');
    }

    if (!isValidCustomerPhone(trimmedPhone)) {
      setPhoneError('Please enter a valid 10-digit mobile number.');
      if (!hasError) phoneInputRef.current?.focus();
      hasError = true;
    } else {
      setPhoneError('');
    }

    if (hasError) return;

    if (!selectedLocation) {
      setSubmitError(
        'Please select your delivery location on the map or search your address first.'
      );
      return;
    }

    if (quoteError || !quote || isQuoting) {
      setSubmitError(
        quoteError ||
          'Please wait for the delivery distance and fee calculation to finish.'
      );
      return;
    }

    // Rotate idempotency key only when the order signature changes
    const draftSignature = `${currentFingerprint}|${trimmedName}|${trimmedPhone}|${checkoutDetails.notes.trim()}`;
    if (idempotencySignatureRef.current !== draftSignature) {
      idempotencyKeyRef.current = generateIdempotencyKey();
      idempotencySignatureRef.current = draftSignature;
    }

    setIsSubmitting(true);
    try {
      const { order, accessToken } = await createOrderOnServer({
        items,
        customer: checkoutDetails,
        destination: selectedLocation,
        paymentMethod,
        idempotencyKey: idempotencyKeyRef.current,
      });

      const initiation = await initiateOrderPayment(order.orderRef, accessToken);
      setActiveOrder(initiation.order);
      setActiveAccessToken(accessToken);
      setInitiationInfo(initiation);
      setOrderActionError(null);
      persistSavedOrderRef({
        orderRef: initiation.order.orderRef,
        accessToken,
      });
    } catch (err) {
      const message =
        err instanceof DeliveryClientError
          ? err.message
          : 'Unable to create your order right now. Please try again.';
      setSubmitError(message);
      if (err instanceof DeliveryClientError && err.code === 'OUT_OF_RANGE') {
        setQuote(null);
        setQuoteError(err.message);
        setQuoteErrorCode(err.code);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCopyMessage = async () => {
    if (!activeOrder) return;
    const text = buildWhatsAppOrderMessage(activeOrder);
    if (!text) return;

    let success = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        success = true;
      }
    } catch {
      success = false;
    }
    if (!success) {
      try {
        const textarea = document.createElement('textarea');
        textarea.value = text;
        textarea.setAttribute('readonly', '');
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        success = document.execCommand('copy');
        document.body.removeChild(textarea);
      } catch {
        success = false;
      }
    }
    if (success) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    }
  };

  const activeBreakdown = quote
    ? calculatePaymentBreakdown(quote.total, paymentMethod)
    : null;

  const canConfirm = Boolean(
    !isSubmitting && !isQuoting && selectedLocation && quote && !quoteError
  );

  const isConfirmedForWhatsApp = activeOrder
    ? isOrderConfirmedForNotification(
        activeOrder.status,
        activeOrder.payment.status
      )
    : false;
  const whatsAppUrl =
    activeOrder && isConfirmedForWhatsApp
      ? buildWhatsAppOrderUrl(activeOrder)
      : null;

  const statusTone = activeOrder
    ? getOrderStatusTone(activeOrder.status)
    : 'neutral';

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between gap-4 border-b border-white/[0.08] px-4 py-3.5 sm:px-6">
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            onClick={onBackToCart}
            aria-label="Back to cart"
            className="inline-flex min-h-[40px] min-w-[40px] shrink-0 cursor-pointer items-center justify-center rounded-xl border border-white/[0.08] bg-[#171717] text-[#B8B8B8] transition-colors hover:border-white/[0.16] hover:text-white"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          </button>
          <div className="min-w-0">
            <h2
              id="checkout-modal-title"
              className="truncate font-display text-lg font-bold text-white sm:text-xl"
            >
              {activeOrder ? `Order ${activeOrder.orderRef}` : 'Delivery Checkout'}
            </h2>
            <p className="truncate text-xs text-[#B8B8B8]">
              {activeOrder
                ? `Status: ${activeOrder.status}`
                : 'Select your delivery spot and payment method'}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close checkout"
          className="inline-flex min-h-[44px] min-w-[44px] shrink-0 cursor-pointer items-center justify-center rounded-xl text-[#B8B8B8] transition-colors hover:bg-[#202020] hover:text-white"
        >
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto px-4 py-5 sm:px-6">
        {isRestoringOrder ? (
          <div className="flex min-h-[260px] flex-col items-center justify-center gap-3 text-center">
            <Loader2
              className="h-6 w-6 animate-spin text-[#E59B3B]"
              aria-hidden="true"
            />
            <p className="text-sm text-[#B8B8B8]">
              Checking your latest order status...
            </p>
          </div>
        ) : activeOrder ? (
          <div className="mx-auto max-w-lg space-y-5">
            {/* Cart/Address Drift Warning */}
            {hasCartOrAddressChanged && !isConfirmedForWhatsApp && (
              <div
                role="alert"
                className="flex items-start gap-3 rounded-2xl border border-amber-400/35 bg-amber-500/10 p-4 text-xs leading-relaxed text-amber-100"
              >
                <AlertTriangle
                  className="mt-0.5 h-4 w-4 shrink-0 text-amber-400"
                  aria-hidden="true"
                />
                <div className="space-y-1">
                  <p className="font-semibold text-white">
                    Your cart, address, or payment method changed
                  </p>
                  <p>
                    Order <strong>{activeOrder.orderRef}</strong> is locked to the
                    previous total of{' '}
                    <strong className="tabular-nums">
                      {formatCurrency(activeOrder.pricing.total)}
                    </strong>
                    . Please cancel this pending order and start a new one to pay
                    the updated amount.
                  </p>
                </div>
              </div>
            )}

            {/* Status Banner */}
            <div
              className={`flex items-start gap-3 rounded-2xl border p-4 ${
                statusTone === 'success'
                  ? 'border-emerald-400/30 bg-emerald-500/10'
                  : statusTone === 'danger'
                    ? 'border-rose-400/30 bg-rose-500/10'
                    : statusTone === 'warning'
                      ? 'border-[#E59B3B]/35 bg-[#E59B3B]/10'
                      : 'border-white/[0.12] bg-[#171717]'
              }`}
            >
              {statusTone === 'success' ? (
                <CheckCircle2
                  className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400"
                  aria-hidden="true"
                />
              ) : statusTone === 'danger' ? (
                <XCircle
                  className="mt-0.5 h-5 w-5 shrink-0 text-rose-400"
                  aria-hidden="true"
                />
              ) : (
                <Clock
                  className="mt-0.5 h-5 w-5 shrink-0 text-[#F5C16C]"
                  aria-hidden="true"
                />
              )}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-white">
                    {activeOrder.status}
                  </h3>
                  <span className="text-[11px] font-medium text-[#B8B8B8]">
                    {getPaymentStatusLabel(activeOrder.payment.status)}
                  </span>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-[#E8E8E8]/90">
                  {isConfirmedForWhatsApp
                    ? activeOrder.payment.method === 'COD'
                      ? `Advance payment of ${formatCurrency(activeOrder.payment.amountReceived)} is verified. Send the confirmed order notification to EMBER & SPICE on WhatsApp.`
                      : `Full payment of ${formatCurrency(activeOrder.payment.amountReceived)} is verified. Send the confirmed order notification to EMBER & SPICE on WhatsApp.`
                    : activeOrder.status === 'Cancelled'
                      ? 'This order was cancelled before payment verification. No confirmed order notification was sent.'
                      : activeOrder.status === 'Payment failed'
                        ? 'Your payment could not be completed. Please start a new order or retry payment.'
                        : initiationInfo?.message ||
                          activeOrder.payment.providerMessage ||
                          'Waiting for verified payment confirmation from an authorised UPI payment provider. Do not send a WhatsApp confirmation until payment is verified.'}
                </p>
              </div>
            </div>

            {/* Honest Merchant Gateway Placeholder Notice */}
            {!isConfirmedForWhatsApp &&
              activeOrder.payment.providerMode === 'placeholder' &&
              activeOrder.status !== 'Cancelled' && (
                <div className="flex items-start gap-2.5 rounded-xl border border-white/[0.12] bg-[#171717] p-3.5 text-xs leading-relaxed text-[#B8B8B8]">
                  <ShieldCheck
                    className="mt-0.5 h-4 w-4 shrink-0 text-[#E59B3B]"
                    aria-hidden="true"
                  />
                  <div>
                    <p className="font-semibold text-white">
                      Payment integration placeholder
                    </p>
                    <p className="mt-1">
                      This order is saved in{' '}
                      <strong className="text-[#F5C16C]">
                        {activeOrder.status}
                      </strong>{' '}
                      status with reference{' '}
                      <strong className="font-mono text-white">
                        {activeOrder.payment.paymentReference}
                      </strong>
                      . Orders are never marked paid from a screenshot, browser
                      click, or customer-entered UTR. Connect an authorised UPI
                      merchant gateway on the server to enable automatic payment
                      verification.
                    </p>
                  </div>
                </div>
              )}

            {/* Order Details & Payment Breakdown Card */}
            <div className="space-y-3 rounded-2xl border border-white/[0.08] bg-[#171717] p-4 text-sm">
              <div className="grid grid-cols-1 gap-2 border-b border-white/[0.08] pb-3 sm:grid-cols-2">
                <div>
                  <p className="text-[11px] text-[#B8B8B8]">Order ID</p>
                  <p className="font-semibold text-white tabular-nums">
                    {activeOrder.orderRef}
                  </p>
                  <p className="text-[11px] text-[#B8B8B8]">
                    {getPaymentMethodLabel(activeOrder.payment.method)}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-[#B8B8B8]">Customer</p>
                  <p className="font-semibold text-white">
                    {activeOrder.customer.name}
                  </p>
                  <p className="text-xs text-[#B8B8B8]">
                    {activeOrder.customer.phone}
                  </p>
                </div>
              </div>

              <div className="border-b border-white/[0.08] pb-3">
                <p className="text-[11px] text-[#B8B8B8]">Delivery Address</p>
                <p className="mt-0.5 text-xs leading-relaxed text-white">
                  {activeOrder.delivery.address}
                </p>
                <p className="mt-1 text-[11px] text-[#B8B8B8] tabular-nums">
                  {formatDistanceKm(activeOrder.delivery.distanceKm)} (
                  {activeOrder.delivery.billedKm} km billed) ·{' '}
                  {formatCoordinates(
                    activeOrder.delivery.lat,
                    activeOrder.delivery.lng
                  )}
                </p>
              </div>

              <ul className="space-y-1.5 border-b border-white/[0.08] pb-3 text-xs">
                {activeOrder.items.map((entry) => (
                  <li
                    key={entry.id}
                    className="flex items-center justify-between gap-2 text-[#B8B8B8]"
                  >
                    <span>
                      {entry.name} × {entry.quantity}
                    </span>
                    <span className="font-medium text-white tabular-nums">
                      {formatCurrency(entry.lineTotal)}
                    </span>
                  </li>
                ))}
              </ul>

              <div className="space-y-1.5 text-xs">
                <div className="flex justify-between text-[#B8B8B8]">
                  <span>Food Subtotal</span>
                  <span className="tabular-nums text-white">
                    {formatCurrency(activeOrder.pricing.subtotal)}
                  </span>
                </div>
                <div className="flex justify-between text-[#B8B8B8]">
                  <span>Delivery Charge</span>
                  <span className="tabular-nums">
                    {activeOrder.pricing.isFreeDelivery ? (
                      <span className="font-semibold text-emerald-400">
                        FREE
                      </span>
                    ) : (
                      <span className="text-white">
                        {formatCurrency(activeOrder.pricing.deliveryFee)}
                      </span>
                    )}
                  </span>
                </div>
                <div className="flex justify-between pt-2 text-base font-bold text-white">
                  <span>Final Bill</span>
                  <span className="text-[#F5C16C] tabular-nums">
                    {formatCurrency(activeOrder.pricing.total)}
                  </span>
                </div>

                <div className="mt-2 space-y-1.5 border-t border-white/[0.08] pt-2.5">
                  {activeOrder.payment.method === 'COD' ? (
                    <>
                      <div className="flex justify-between text-[#F5C16C]">
                        <span>Advance required (50% UPI)</span>
                        <span className="font-semibold tabular-nums">
                          {formatCurrency(activeOrder.payment.cod.advanceAmount)}
                        </span>
                      </div>
                      <div className="flex justify-between text-[#B8B8B8]">
                        <span>Remaining cash on delivery (50%)</span>
                        <span className="font-medium text-white tabular-nums">
                          {formatCurrency(
                            activeOrder.payment.cod.cashCollectionAmount
                          )}
                        </span>
                      </div>
                      <div className="flex justify-between text-[#B8B8B8]">
                        <span>Cash collection status</span>
                        <span className="text-white">
                          {activeOrder.payment.cod.cashCollectionStatus}
                        </span>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="flex justify-between text-[#F5C16C]">
                        <span>Online UPI amount</span>
                        <span className="font-semibold tabular-nums">
                          {formatCurrency(activeOrder.payment.requiredAmount)}
                        </span>
                      </div>
                      <div className="flex justify-between text-[#B8B8B8]">
                        <span>Amount received</span>
                        <span className="font-medium text-white tabular-nums">
                          {formatCurrency(activeOrder.payment.amountReceived)}
                        </span>
                      </div>
                      <div className="flex justify-between text-[#B8B8B8]">
                        <span>Remaining amount</span>
                        <span className="font-medium text-white tabular-nums">
                          {formatCurrency(activeOrder.payment.remainingAmount)}
                        </span>
                      </div>
                    </>
                  )}
                  <div className="flex justify-between pt-1 text-[11px] text-[#B8B8B8]">
                    <span>Payment reference</span>
                    <span className="font-mono text-white">
                      {activeOrder.payment.paymentReference}
                    </span>
                  </div>
                  {activeOrder.payment.transactionId && (
                    <div className="flex justify-between text-[11px] text-[#B8B8B8]">
                      <span>Transaction ID</span>
                      <span className="font-mono text-white">
                        {activeOrder.payment.transactionId}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {orderActionError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-xl border border-rose-400/30 bg-rose-500/10 p-3 text-xs text-rose-200"
              >
                <AlertCircle
                  className="mt-0.5 h-4 w-4 shrink-0 text-rose-400"
                  aria-hidden="true"
                />
                <span>{orderActionError}</span>
              </div>
            )}

            {/* Action Buttons */}
            <div className="space-y-2.5">
              {/* WhatsApp confirmed order notification ONLY AFTER VERIFIED PAYMENT */}
              {isConfirmedForWhatsApp && whatsAppUrl && (
                <>
                  <a
                    href={whatsAppUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#E59B3B] px-5 py-3 text-sm font-semibold text-[#0B0B0B] shadow-[0_8px_24px_rgba(229,155,59,0.22)] transition-all duration-150 hover:bg-[#F5C16C] active:scale-[0.98] whitespace-nowrap"
                  >
                    <MessageCircle className="h-4 w-4" aria-hidden="true" />
                    <span>Send Confirmed Order on WhatsApp</span>
                  </a>

                  <button
                    type="button"
                    onClick={handleCopyMessage}
                    className="inline-flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-white/[0.1] bg-[#202020] px-4 py-2.5 text-xs font-medium text-[#B8B8B8] transition-colors hover:border-white/[0.18] hover:text-white whitespace-nowrap"
                  >
                    {copied ? (
                      <>
                        <Check
                          className="h-3.5 w-3.5 text-emerald-400"
                          aria-hidden="true"
                        />
                        <span className="text-emerald-400">
                          Confirmed order message copied
                        </span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Copy Order Message</span>
                      </>
                    )}
                  </button>
                </>
              )}

              {!isConfirmedForWhatsApp &&
                activeOrder.status !== 'Cancelled' && (
                  <button
                    type="button"
                    onClick={handleRefreshOrderStatus}
                    disabled={isCheckingStatus}
                    className="inline-flex min-h-[46px] w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#E59B3B] px-5 py-3 text-sm font-semibold text-[#0B0B0B] transition-colors hover:bg-[#F5C16C] disabled:cursor-not-allowed disabled:opacity-60 whitespace-nowrap"
                  >
                    {isCheckingStatus ? (
                      <Loader2
                        className="h-4 w-4 animate-spin"
                        aria-hidden="true"
                      />
                    ) : (
                      <RefreshCw className="h-4 w-4" aria-hidden="true" />
                    )}
                    <span>Check Payment Status</span>
                  </button>
                )}

              {!isConfirmedForWhatsApp &&
                activeOrder.status !== 'Cancelled' && (
                  <button
                    type="button"
                    onClick={handleCancelOrder}
                    disabled={isCancelling}
                    className="inline-flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-rose-400/25 bg-rose-500/10 px-4 py-2.5 text-xs font-semibold text-rose-200 transition-colors hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-60 whitespace-nowrap"
                  >
                    {isCancelling ? 'Cancelling...' : 'Cancel Pending Order'}
                  </button>
                )}

              <button
                type="button"
                onClick={handleStartNewOrder}
                className="inline-flex min-h-[40px] w-full cursor-pointer items-center justify-center rounded-xl text-xs font-medium text-[#B8B8B8] transition-colors hover:text-white"
              >
                {isConfirmedForWhatsApp
                  ? 'Place Another Order'
                  : 'Edit Address, Cart, or Payment Method'}
              </button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:gap-8">
            {/* Left Column: Map & Delivery Location */}
            <div className="space-y-4 lg:col-span-7">
              <DeliveryMapPicker
                hasApiKey={hasApiKey}
                originCoords={originCoords}
                originError={originError}
                selectedLocation={selectedLocation}
                encodedPolyline={quote?.encodedPolyline ?? null}
                onSelectLocation={handleSelectLocation}
                onClearLocation={handleClearLocation}
              />
            </div>

            {/* Right Column: Items Summary, Fee Breakdown, Payment Selection, Customer Details */}
            <div className="space-y-5 lg:col-span-5">
              {/* Compact Cart Quick-Adjuster */}
              <div className="rounded-2xl border border-white/[0.08] bg-[#171717] p-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-white">
                    Order Items
                  </h3>
                  <span className="text-xs text-[#B8B8B8] tabular-nums">
                    {items.reduce((s, e) => s + e.quantity, 0)} items
                  </span>
                </div>
                <ul className="mt-3 max-h-40 divide-y divide-white/[0.06] overflow-y-auto pr-1">
                  {items.map(({ item, quantity }) => (
                    <li
                      key={item.id}
                      className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-xs font-medium text-white">
                          {item.name}
                        </p>
                        <p className="text-[11px] text-[#B8B8B8] tabular-nums">
                          {formatCurrency(item.price * quantity)}
                        </p>
                      </div>
                      <div className="inline-flex shrink-0 items-center rounded-lg border border-white/[0.1] bg-[#202020]">
                        <button
                          type="button"
                          onClick={() => onDecrease(item.id)}
                          aria-label={`Decrease quantity of ${item.name}`}
                          className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-l-lg text-[#F5C16C] hover:bg-white/[0.06]"
                        >
                          <Minus className="h-3 w-3" aria-hidden="true" />
                        </button>
                        <span className="min-w-6 text-center text-xs font-semibold text-white tabular-nums">
                          {quantity}
                        </span>
                        <button
                          type="button"
                          onClick={() => onIncrease(item.id)}
                          aria-label={`Increase quantity of ${item.name}`}
                          className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-r-lg text-[#F5C16C] hover:bg-white/[0.06]"
                        >
                          <Plus className="h-3 w-3" aria-hidden="true" />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>

              {/* Delivery Fee & Eligibility Breakdown */}
              <DeliveryBreakdown
                subtotal={subtotal}
                quote={quote}
                hasSelectedAddress={Boolean(selectedLocation)}
                isLoading={isQuoting}
                error={quoteError}
                errorCode={quoteErrorCode}
                onRetryQuote={handleRetryQuote}
              />

              {/* Payment Method Selector */}
              <PaymentMethodSelector
                selectedMethod={paymentMethod}
                onSelectMethod={setPaymentMethod}
                subtotal={subtotal}
                quote={quote && !quoteError ? quote : null}
                disabled={isSubmitting}
              />

              {/* Customer Form */}
              <form onSubmit={handleSubmit} noValidate className="space-y-3.5">
                <div>
                  <label
                    htmlFor="checkout-modal-name"
                    className="block text-xs font-medium text-[#B8B8B8]"
                  >
                    Customer Name <span className="text-[#E59B3B]">*</span>
                  </label>
                  <input
                    ref={nameInputRef}
                    id="checkout-modal-name"
                    type="text"
                    value={checkoutDetails.customerName}
                    onChange={(e) => {
                      onChangeCheckoutDetails({
                        ...checkoutDetails,
                        customerName: e.target.value,
                      });
                      if (nameError) setNameError('');
                    }}
                    placeholder="e.g. Rahul"
                    autoComplete="name"
                    required
                    className={`mt-1.5 min-h-[44px] w-full rounded-xl border bg-[#202020] px-3.5 py-2.5 text-sm text-white placeholder-[#B8B8B8]/60 transition-colors focus:outline-none ${
                      nameError
                        ? 'border-rose-400 focus:border-rose-400'
                        : 'border-white/[0.1] focus:border-[#E59B3B]'
                    }`}
                  />
                  {nameError && (
                    <p role="alert" className="mt-1 text-xs text-rose-400">
                      {nameError}
                    </p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="checkout-modal-phone"
                    className="block text-xs font-medium text-[#B8B8B8]"
                  >
                    Phone Number <span className="text-[#E59B3B]">*</span>
                  </label>
                  <input
                    ref={phoneInputRef}
                    id="checkout-modal-phone"
                    type="tel"
                    inputMode="tel"
                    value={checkoutDetails.customerPhone}
                    onChange={(e) => {
                      onChangeCheckoutDetails({
                        ...checkoutDetails,
                        customerPhone: e.target.value,
                      });
                      if (phoneError) setPhoneError('');
                    }}
                    placeholder="e.g. 9876543210"
                    autoComplete="tel"
                    required
                    className={`mt-1.5 min-h-[44px] w-full rounded-xl border bg-[#202020] px-3.5 py-2.5 text-sm text-white placeholder-[#B8B8B8]/60 transition-colors focus:outline-none ${
                      phoneError
                        ? 'border-rose-400 focus:border-rose-400'
                        : 'border-white/[0.1] focus:border-[#E59B3B]'
                    }`}
                  />
                  {phoneError && (
                    <p role="alert" className="mt-1 text-xs text-rose-400">
                      {phoneError}
                    </p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="checkout-modal-notes"
                    className="block text-xs font-medium text-[#B8B8B8]"
                  >
                    Order Notes{' '}
                    <span className="text-[#B8B8B8]/60">(Optional)</span>
                  </label>
                  <textarea
                    id="checkout-modal-notes"
                    rows={2}
                    value={checkoutDetails.notes}
                    onChange={(e) =>
                      onChangeCheckoutDetails({
                        ...checkoutDetails,
                        notes: e.target.value,
                      })
                    }
                    placeholder="Landmark, flat number, or spice preference..."
                    className="mt-1.5 w-full resize-none rounded-xl border border-white/[0.1] bg-[#202020] px-3.5 py-2.5 text-sm text-white placeholder-[#B8B8B8]/60 transition-colors focus:border-[#E59B3B] focus:outline-none"
                  />
                </div>

                {submitError && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-xl border border-rose-400/30 bg-rose-500/10 p-3 text-xs text-rose-200"
                  >
                    <AlertCircle
                      className="mt-0.5 h-4 w-4 shrink-0 text-rose-400"
                      aria-hidden="true"
                    />
                    <span>{submitError}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={!canConfirm}
                  className="inline-flex min-h-[48px] w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#E59B3B] px-5 py-3 text-sm font-semibold text-[#0B0B0B] shadow-[0_8px_24px_rgba(229,155,59,0.22)] transition-all duration-150 hover:bg-[#F5C16C] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap"
                >
                  {isSubmitting ? (
                    <>
                      <Loader2
                        className="h-4 w-4 animate-spin"
                        aria-hidden="true"
                      />
                      <span>Creating Order...</span>
                    </>
                  ) : (
                    <>
                      <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                      <span>
                        {activeBreakdown && !quoteError
                          ? paymentMethod === 'COD'
                            ? `Pay 50% Advance · ${formatCurrency(activeBreakdown.codAdvance)}`
                            : `Pay Online via UPI · ${formatCurrency(activeBreakdown.requiredAmount)}`
                          : 'Continue to Payment'}
                      </span>
                    </>
                  )}
                </button>
              </form>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function CheckoutModal({
  isOpen,
  ...bodyProps
}: CheckoutModalProps) {
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        bodyProps.onClose();
      }
    };

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, bodyProps.onClose]);

  if (!isOpen) {
    return null;
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="checkout-modal-title"
      className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4 lg:p-6"
    >
      <div
        aria-hidden="true"
        onClick={bodyProps.onClose}
        className="fixed inset-0 bg-black/80 backdrop-blur-xs"
      />

      <div className="animate-drawer-sheet relative z-10 flex h-[95dvh] w-full max-w-5xl flex-col overflow-hidden rounded-t-3xl border border-white/[0.1] bg-[#121212] shadow-[0_24px_80px_rgba(0,0,0,0.8)] sm:h-[90dvh] sm:rounded-3xl">
        {GOOGLE_MAPS_API_KEY ? (
          <APIProvider
            apiKey={GOOGLE_MAPS_API_KEY}
            libraries={['places', 'marker', 'maps', 'core']}
            language="en"
            region="IN"
          >
            <CheckoutModalBody {...bodyProps} />
          </APIProvider>
        ) : (
          <CheckoutModalBody {...bodyProps} />
        )}
      </div>
    </div>
  );
}
