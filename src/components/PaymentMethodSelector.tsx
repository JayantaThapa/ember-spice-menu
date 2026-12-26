import { Banknote, CheckCircle2, Info, Smartphone } from 'lucide-react';
import type { DeliveryQuote, PaymentMethod } from '../types/menu';
import { formatCurrency } from '../utils/currency';
import { formatDistanceKm } from '../utils/delivery';
import { calculatePaymentBreakdown } from '../utils/payment';

interface PaymentMethodSelectorProps {
  selectedMethod: PaymentMethod;
  onSelectMethod: (method: PaymentMethod) => void;
  subtotal: number;
  quote: DeliveryQuote | null;
  disabled?: boolean;
}

export function PaymentMethodSelector({
  selectedMethod,
  onSelectMethod,
  subtotal,
  quote,
  disabled = false,
}: PaymentMethodSelectorProps) {
  const hasValidQuote = Boolean(quote);
  const breakdown = quote
    ? calculatePaymentBreakdown(quote.total, selectedMethod)
    : null;

  const isCod = selectedMethod === 'COD';

  return (
    <section
      aria-labelledby="payment-method-heading"
      className="space-y-3.5"
    >
      <div className="flex items-center justify-between">
        <h3
          id="payment-method-heading"
          className="text-sm font-semibold text-white"
        >
          Payment Method
        </h3>
        <span className="text-[11px] text-[#B8B8B8]">
          Server-verified payment
        </span>
      </div>

      {/* Two Selectable Payment Cards */}
      <div
        role="radiogroup"
        aria-labelledby="payment-method-heading"
        className="grid grid-cols-1 gap-3"
      >
        {/* Option A: Pay Online */}
        <button
          type="button"
          role="radio"
          aria-checked={!isCod}
          disabled={disabled}
          onClick={() => onSelectMethod('ONLINE_UPI')}
          className={`flex min-h-[84px] w-full cursor-pointer items-start gap-3 rounded-2xl border p-4 text-left transition-all duration-150 disabled:cursor-not-allowed disabled:opacity-60 ${
            !isCod
              ? 'border-[#E59B3B] bg-[#E59B3B]/10 shadow-[0_0_0_1px_rgba(229,155,59,0.28)]'
              : 'border-white/[0.08] bg-[#171717] hover:border-white/[0.18]'
          }`}
        >
          <div
            className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
              !isCod
                ? 'bg-[#E59B3B] text-[#0B0B0B]'
                : 'bg-[#202020] text-[#F5C16C]'
            }`}
          >
            <Smartphone className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold text-white">
                Pay Online
              </span>
              {!isCod && (
                <CheckCircle2
                  className="h-4 w-4 shrink-0 text-[#F5C16C]"
                  aria-hidden="true"
                />
              )}
            </div>
            <p className="mt-1 text-xs leading-relaxed text-[#B8B8B8]">
              Pay the full amount securely using UPI.
            </p>
            <p className="mt-1.5 text-[11px] font-semibold text-[#F5C16C]">
              100% payment online.
            </p>
          </div>
        </button>

        {/* Option B: Cash on Delivery */}
        <button
          type="button"
          role="radio"
          aria-checked={isCod}
          disabled={disabled}
          onClick={() => onSelectMethod('COD')}
          className={`flex min-h-[84px] w-full cursor-pointer items-start gap-3 rounded-2xl border p-4 text-left transition-all duration-150 disabled:cursor-not-allowed disabled:opacity-60 ${
            isCod
              ? 'border-[#E59B3B] bg-[#E59B3B]/10 shadow-[0_0_0_1px_rgba(229,155,59,0.28)]'
              : 'border-white/[0.08] bg-[#171717] hover:border-white/[0.18]'
          }`}
        >
          <div
            className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
              isCod
                ? 'bg-[#E59B3B] text-[#0B0B0B]'
                : 'bg-[#202020] text-[#F5C16C]'
            }`}
          >
            <Banknote className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold text-white">
                Cash on Delivery
              </span>
              {isCod && (
                <CheckCircle2
                  className="h-4 w-4 shrink-0 text-[#F5C16C]"
                  aria-hidden="true"
                />
              )}
            </div>
            <p className="mt-1 text-xs leading-relaxed text-[#B8B8B8]">
              Pay 50% advance online and the remaining 50% when your order arrives.
            </p>
            <p className="mt-1.5 text-[11px] font-semibold text-[#F5C16C]">
              50% advance required.
            </p>
          </div>
        </button>
      </div>

      {/* Dynamic Payment Summary */}
      <div className="space-y-2 rounded-2xl border border-white/[0.08] bg-[#171717] p-4 text-xs">
        <div className="flex items-center justify-between text-[#B8B8B8]">
          <span>Food subtotal</span>
          <span className="font-medium text-white tabular-nums">
            {formatCurrency(hasValidQuote && quote ? quote.subtotal : subtotal)}
          </span>
        </div>

        <div className="flex items-center justify-between text-[#B8B8B8]">
          <span>Delivery distance</span>
          <span className="tabular-nums text-white">
            {hasValidQuote && quote
              ? `${formatDistanceKm(quote.distanceKm)} (${quote.billedKm} km billed)`
              : 'Pending address'}
          </span>
        </div>

        <div className="flex items-center justify-between text-[#B8B8B8]">
          <span>Delivery fee</span>
          {hasValidQuote && quote ? (
            quote.isFreeDelivery ? (
              <span className="font-semibold text-emerald-400">FREE</span>
            ) : (
              <span className="font-medium text-white tabular-nums">
                {formatCurrency(quote.deliveryFee)}
              </span>
            )
          ) : (
            <span className="text-[#B8B8B8]/70">Pending address</span>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-white/[0.08] pt-2.5 text-sm font-bold text-white">
          <span>Final bill</span>
          <span className="text-[#F5C16C] tabular-nums">
            {breakdown ? formatCurrency(breakdown.finalTotal) : '—'}
          </span>
        </div>

        {isCod ? (
          <div className="space-y-2 border-t border-white/[0.08] pt-2.5">
            <div className="flex items-center justify-between text-xs font-semibold text-[#F5C16C]">
              <span>Advance required (50%)</span>
              <span className="tabular-nums">
                {breakdown ? formatCurrency(breakdown.codAdvance) : '—'}
              </span>
            </div>
            <div className="flex items-center justify-between text-xs text-[#B8B8B8]">
              <span>Remaining cash payment (50%)</span>
              <span className="font-medium text-white tabular-nums">
                {breakdown ? formatCurrency(breakdown.codRemaining) : '—'}
              </span>
            </div>
            <div className="mt-2 flex items-start gap-2 rounded-xl border border-[#E59B3B]/25 bg-[#E59B3B]/10 p-2.5 text-[11px] leading-relaxed text-[#F5C16C]">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>
                Your order will be confirmed after successful advance payment.
              </span>
            </div>
          </div>
        ) : (
          <div className="space-y-1.5 border-t border-white/[0.08] pt-2.5">
            <div className="flex items-center justify-between text-xs font-semibold text-[#F5C16C]">
              <span>Payable online now (100% UPI)</span>
              <span className="tabular-nums">
                {breakdown ? formatCurrency(breakdown.requiredAmount) : '—'}
              </span>
            </div>
            <div className="flex items-center justify-between text-xs text-[#B8B8B8]">
              <span>Cash on delivery</span>
              <span className="font-medium text-emerald-400 tabular-nums">₹0</span>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
