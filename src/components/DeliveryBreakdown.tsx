import { AlertCircle, CheckCircle2, Loader2, RefreshCw, Truck } from 'lucide-react';
import type { DeliveryErrorCode, DeliveryQuote } from '../types/menu';
import { formatCurrency } from '../utils/currency';
import {
  FREE_DELIVERY_THRESHOLD,
  formatDistanceKm,
  formatDurationMinutes,
} from '../utils/delivery';

interface DeliveryBreakdownProps {
  subtotal: number;
  quote: DeliveryQuote | null;
  hasSelectedAddress: boolean;
  isLoading: boolean;
  error: string | null;
  errorCode: DeliveryErrorCode | null;
  onRetryQuote: () => void;
}

export function DeliveryBreakdown({
  subtotal,
  quote,
  hasSelectedAddress,
  isLoading,
  error,
  errorCode,
  onRetryQuote,
}: DeliveryBreakdownProps) {
  const isFreeEligible = subtotal >= FREE_DELIVERY_THRESHOLD;
  const amountNeeded = Math.max(0, FREE_DELIVERY_THRESHOLD - subtotal);
  const progressPercent = Math.min(
    100,
    Math.round((subtotal / FREE_DELIVERY_THRESHOLD) * 100)
  );

  const hasValidQuote = Boolean(quote && !error && !isLoading);
  const durationLabel = quote ? formatDurationMinutes(quote.durationSeconds) : '';

  return (
    <div className="space-y-4">
      {/* Free Delivery Eligibility Banner */}
      <div
        role="status"
        aria-live="polite"
        className={`rounded-xl border p-3.5 ${
          isFreeEligible
            ? 'border-emerald-400/30 bg-emerald-500/10'
            : 'border-[#E59B3B]/30 bg-[#E59B3B]/10'
        }`}
      >
        <div className="flex items-start gap-2.5">
          {isFreeEligible ? (
            <CheckCircle2
              className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400"
              aria-hidden="true"
            />
          ) : (
            <Truck
              className="mt-0.5 h-4 w-4 shrink-0 text-[#F5C16C]"
              aria-hidden="true"
            />
          )}
          <div className="min-w-0 flex-1">
            <p
              className={`text-xs font-semibold leading-snug sm:text-sm ${
                isFreeEligible ? 'text-emerald-300' : 'text-[#F5C16C]'
              }`}
            >
              {isFreeEligible
                ? "Congratulations! You've unlocked FREE delivery."
                : `Add ${formatCurrency(amountNeeded)} more to unlock FREE delivery!`}
            </p>
            {!isFreeEligible && (
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                <div
                  className="h-full rounded-full bg-[#E59B3B] transition-all duration-200"
                  style={{ width: `${progressPercent}%` }}
                />
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Price Breakdown Lines */}
      <div className="space-y-2.5 rounded-2xl border border-white/[0.08] bg-[#171717] p-4 text-sm">
        <div className="flex items-center justify-between text-[#B8B8B8]">
          <span>Food Subtotal</span>
          <span className="font-medium text-white tabular-nums">
            {formatCurrency(subtotal)}
          </span>
        </div>

        <div className="flex items-center justify-between gap-3 text-[#B8B8B8]">
          <span>Delivery Distance</span>
          {isLoading ? (
            <span className="inline-flex items-center gap-1.5 text-xs text-[#F5C16C]">
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              Calculating...
            </span>
          ) : error ? (
            <span className="text-xs font-medium text-rose-400">
              {errorCode === 'OUT_OF_RANGE' ? 'Outside 10 km' : 'Unavailable'}
            </span>
          ) : hasValidQuote && quote ? (
            <span className="text-right tabular-nums">
              <span className="font-medium text-white">
                {formatDistanceKm(quote.distanceKm)}
              </span>
              <span className="ml-1.5 text-xs text-[#B8B8B8]">
                ({quote.billedKm} km billed)
              </span>
            </span>
          ) : (
            <span className="text-xs text-[#B8B8B8]/70">
              Select delivery address
            </span>
          )}
        </div>

        {durationLabel && hasValidQuote && (
          <div className="flex items-center justify-between text-xs text-[#B8B8B8]/80">
            <span>Estimated Travel Time</span>
            <span>{durationLabel}</span>
          </div>
        )}

        <div className="flex items-center justify-between gap-3 text-[#B8B8B8]">
          <span>Delivery Charge</span>
          {isLoading ? (
            <span className="text-xs text-[#B8B8B8]">Calculating...</span>
          ) : error ? (
            <span className="text-xs font-medium text-rose-400">
              Cannot calculate
            </span>
          ) : hasValidQuote && quote ? (
            quote.isFreeDelivery ? (
              <span className="font-semibold text-emerald-400">FREE</span>
            ) : (
              <span className="text-right tabular-nums">
                <span className="font-medium text-white">
                  {formatCurrency(quote.deliveryFee)}
                </span>
                <span className="ml-1.5 text-xs text-[#B8B8B8]">
                  ({quote.billedKm} km × {formatCurrency(quote.feePerKm)})
                </span>
              </span>
            )
          ) : (
            <span className="text-xs text-[#B8B8B8]/70">
              {isFreeEligible ? 'FREE (confirm address)' : 'Pending address'}
            </span>
          )}
        </div>

        {/* Explicit Route / Radius Error Alert */}
        {error && (
          <div
            role="alert"
            className="mt-2 flex items-start gap-2.5 rounded-xl border border-rose-400/30 bg-rose-500/10 p-3 text-xs leading-relaxed text-rose-200"
          >
            <AlertCircle
              className="mt-0.5 h-4 w-4 shrink-0 text-rose-400"
              aria-hidden="true"
            />
            <div className="min-w-0 flex-1">
              <p>{error}</p>
              {hasSelectedAddress && errorCode !== 'OUT_OF_RANGE' && errorCode !== 'MISSING_API_KEY' && (
                <button
                  type="button"
                  onClick={onRetryQuote}
                  className="mt-2 inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg border border-rose-300/30 bg-rose-500/15 px-3 py-1 text-xs font-semibold text-rose-100 transition-colors hover:bg-rose-500/25"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Retry Distance Check</span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* Final Total */}
        <div className="flex items-center justify-between border-t border-white/[0.08] pt-3 text-base font-bold text-white">
          <span>Final Payable Amount</span>
          {hasValidQuote && quote ? (
            <span className="text-[#F5C16C] tabular-nums">
              {formatCurrency(quote.total)}
            </span>
          ) : (
            <span className="text-xs font-medium text-[#B8B8B8]">
              {isLoading ? 'Updating...' : 'Pending delivery fee'}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
