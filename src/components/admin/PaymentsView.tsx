import React, { useMemo, useState } from 'react';
import { RefreshCw, Search, ShieldCheck } from 'lucide-react';
import type { PaymentLedgerEntry } from '../../types/admin';
import { adminApi, AdminApiError } from './adminApi';
import {
  formatDateTime,
  formatINR,
  paymentMethodLabel,
  paymentStatusTone,
} from './format';

interface PaymentsViewProps {
  token: string;
  payments: PaymentLedgerEntry[];
  loading: boolean;
  onRefresh: () => Promise<void>;
  onOpenOrder: (orderRef: string) => void;
}

export const PaymentsView: React.FC<PaymentsViewProps> = ({
  token,
  payments,
  loading,
  onRefresh,
  onOpenOrder,
}) => {
  const [query, setQuery] = useState('');
  const [methodFilter, setMethodFilter] = useState<'ALL' | 'ONLINE_UPI' | 'COD'>(
    'ALL'
  );
  const [busyOrderRef, setBusyOrderRef] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return payments.filter((p) => {
      if (methodFilter !== 'ALL' && p.paymentMethod !== methodFilter) {
        return false;
      }
      if (!q) return true;
      return (
        p.orderRef.toLowerCase().includes(q) ||
        p.customerName.toLowerCase().includes(q) ||
        p.transactionReference.toLowerCase().includes(q) ||
        (p.transactionId ?? '').toLowerCase().includes(q)
      );
    });
  }, [payments, methodFilter, query]);

  const totals = useMemo(() => {
    return payments.reduce(
      (acc, p) => {
        if (p.orderStatus !== 'Cancelled' && p.orderStatus !== 'Payment failed') {
          acc.verifiedOnline += p.verifiedAmountReceived;
          if (p.paymentMethod === 'COD') {
            if (p.cashCollectionStatus === 'COLLECTED') {
              acc.cashCollected += p.remainingCodBalance;
            } else if (p.paymentStatus === 'ADVANCE_VERIFIED') {
              acc.cashPending += p.remainingCodBalance;
            }
          }
        }
        return acc;
      },
      { verifiedOnline: 0, cashCollected: 0, cashPending: 0 }
    );
  }, [payments]);

  const handleMarkCashCollected = async (entry: PaymentLedgerEntry) => {
    setError(null);
    setSuccess(null);
    setBusyOrderRef(entry.orderRef);
    try {
      await adminApi.markCashCollected(
        token,
        entry.orderRef,
        `COD cash balance collected on delivery`
      );
      await onRefresh();
      setSuccess(
        `Recorded ${formatINR(entry.remainingCodBalance)} COD cash collection for ${entry.orderRef}.`
      );
    } catch (err) {
      setError(
        err instanceof AdminApiError
          ? err.message
          : 'Could not record COD cash collection.'
      );
    } finally {
      setBusyOrderRef(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <h1 className="font-['Playfair_Display'] text-2xl sm:text-3xl font-semibold text-white">
            Payments
          </h1>
          <p className="text-sm text-neutral-400 mt-1">
            Online UPI and 50% Cash on Delivery advance ledger.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void onRefresh()}
          disabled={loading}
          className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 rounded-xl bg-[#141414] border border-white/[0.08] text-sm text-neutral-200 hover:text-white"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Security Policy Notice */}
      <div className="flex items-start gap-3 rounded-xl border border-white/[0.08] bg-[#141414] p-4 text-xs text-neutral-300 leading-relaxed">
        <ShieldCheck className="w-4 h-4 text-[#E59B3B] shrink-0 mt-0.5" />
        <p>
          Online UPI payments and 50% COD advances are verified exclusively by signed payment provider webhooks. Manual overrides to mark unverified online payments as paid are intentionally disabled. Cash collection on delivery can only be recorded after delivery completion and advance verification.
        </p>
      </div>

      {/* Summary Stats */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-[#141414] border border-white/[0.08] rounded-2xl p-5">
          <p className="text-xs text-neutral-400">Verified online received</p>
          <p className="text-2xl font-semibold text-emerald-400 tabular-nums mt-1">
            {formatINR(totals.verifiedOnline)}
          </p>
        </div>
        <div className="bg-[#141414] border border-white/[0.08] rounded-2xl p-5">
          <p className="text-xs text-neutral-400">COD cash collected</p>
          <p className="text-2xl font-semibold text-white tabular-nums mt-1">
            {formatINR(totals.cashCollected)}
          </p>
        </div>
        <div className="bg-[#141414] border border-white/[0.08] rounded-2xl p-5">
          <p className="text-xs text-neutral-400">COD cash pending</p>
          <p className="text-2xl font-semibold text-[#F5C16C] tabular-nums mt-1">
            {formatINR(totals.cashPending)}
          </p>
        </div>
      </div>

      {/* Filter & Search */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-neutral-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search order ID, customer, or transaction ref…"
            className="w-full min-h-[44px] rounded-xl bg-[#141414] border border-white/[0.08] pl-10 pr-4 text-sm text-white placeholder:text-neutral-500 focus:outline-none focus:border-[#E59B3B]"
          />
        </div>

        <div className="inline-flex rounded-xl bg-[#141414] border border-white/[0.08] p-1 gap-1">
          {(
            [
              { id: 'ALL', label: 'All' },
              { id: 'ONLINE_UPI', label: 'UPI Online' },
              { id: 'COD', label: 'COD (50%)' },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setMethodFilter(opt.id)}
              className={`min-h-[36px] px-3 rounded-lg text-xs font-medium transition-colors ${
                methodFilter === opt.id
                  ? 'bg-[#E59B3B] text-[#0B0B0B]'
                  : 'text-neutral-300 hover:text-white'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-300"
        >
          {error}
        </div>
      )}

      {success && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-300">
          {success}
        </div>
      )}

      {/* Ledger Table / Mobile Cards */}
      <section className="bg-[#141414] border border-white/[0.08] rounded-2xl overflow-hidden">
        {filtered.length === 0 ? (
          <div className="py-16 px-6 text-center">
            <p className="text-sm font-medium text-neutral-300">
              No payment records match
            </p>
            <p className="text-xs text-neutral-500 mt-1">
              Payment transactions are recorded automatically when customers place orders.
            </p>
          </div>
        ) : (
          <>
            <div className="hidden xl:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-white/[0.08] text-xs font-medium text-neutral-400">
                    <th className="py-3.5 px-4">Order</th>
                    <th className="py-3.5 px-4">Type</th>
                    <th className="py-3.5 px-4 text-right">Total</th>
                    <th className="py-3.5 px-4 text-right">Required</th>
                    <th className="py-3.5 px-4 text-right">Verified Recv</th>
                    <th className="py-3.5 px-4 text-right">COD Balance</th>
                    <th className="py-3.5 px-4">Reference / Txn</th>
                    <th className="py-3.5 px-4">Status</th>
                    <th className="py-3.5 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06] text-xs">
                  {filtered.map((entry) => {
                    const canCollectCash =
                      entry.paymentMethod === 'COD' &&
                      entry.paymentStatus === 'ADVANCE_VERIFIED' &&
                      entry.cashCollectionStatus === 'PENDING' &&
                      entry.orderStatus === 'Delivered';

                    return (
                      <tr
                        key={entry.orderRef}
                        className="hover:bg-white/[0.02] transition-colors"
                      >
                        <td className="py-3.5 px-4">
                          <button
                            type="button"
                            onClick={() => onOpenOrder(entry.orderRef)}
                            className="font-mono text-[#F5C16C] hover:underline tabular-nums"
                          >
                            {entry.orderRef}
                          </button>
                          <p className="text-neutral-400 mt-0.5">
                            {entry.customerName}
                          </p>
                        </td>
                        <td className="py-3.5 px-4 text-neutral-200 whitespace-nowrap">
                          {paymentMethodLabel(entry.paymentMethod)}
                        </td>
                        <td className="py-3.5 px-4 text-right text-white font-medium tabular-nums">
                          {formatINR(entry.totalAmount)}
                        </td>
                        <td className="py-3.5 px-4 text-right text-neutral-300 tabular-nums">
                          {formatINR(entry.requiredAdvance)}
                        </td>
                        <td className="py-3.5 px-4 text-right text-emerald-400 tabular-nums">
                          {formatINR(entry.verifiedAmountReceived)}
                        </td>
                        <td className="py-3.5 px-4 text-right text-neutral-200 tabular-nums">
                          {entry.paymentMethod === 'COD'
                            ? formatINR(entry.remainingCodBalance)
                            : '—'}
                        </td>
                        <td className="py-3.5 px-4 font-mono text-[11px] text-neutral-400">
                          <p>{entry.transactionReference}</p>
                          {entry.transactionId && (
                            <p className="text-neutral-500">
                              {entry.transactionId}
                            </p>
                          )}
                        </td>
                        <td className="py-3.5 px-4">
                          <p
                            className={`font-semibold whitespace-nowrap ${paymentStatusTone(entry.displayStatus)}`}
                          >
                            {entry.displayStatus}
                          </p>
                          {entry.collectedByName && (
                            <p className="text-[11px] text-neutral-500 mt-0.5 tabular-nums">
                              By {entry.collectedByName} ·{' '}
                              {formatDateTime(entry.collectedAt)}
                            </p>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-right">
                          {canCollectCash ? (
                            <button
                              type="button"
                              disabled={busyOrderRef === entry.orderRef}
                              onClick={() => void handleMarkCashCollected(entry)}
                              className="min-h-[36px] px-3 rounded-lg bg-[#E59B3B] hover:bg-[#F5C16C] text-[#0B0B0B] font-semibold whitespace-nowrap disabled:opacity-50"
                            >
                              Mark cash collected
                            </button>
                          ) : (
                            <span className="text-neutral-600">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile/Tablet Cards */}
            <div className="xl:hidden divide-y divide-white/[0.06]">
              {filtered.map((entry) => {
                const canCollectCash =
                  entry.paymentMethod === 'COD' &&
                  entry.paymentStatus === 'ADVANCE_VERIFIED' &&
                  entry.cashCollectionStatus === 'PENDING' &&
                  entry.orderStatus === 'Delivered';

                return (
                  <div key={entry.orderRef} className="p-4 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => onOpenOrder(entry.orderRef)}
                        className="font-mono text-xs text-[#F5C16C] tabular-nums"
                      >
                        {entry.orderRef}
                      </button>
                      <span
                        className={`text-xs font-semibold ${paymentStatusTone(entry.displayStatus)}`}
                      >
                        {entry.displayStatus}
                      </span>
                    </div>
                    <p className="text-sm font-medium text-white">
                      {entry.customerName}{' '}
                      <span className="text-xs font-normal text-neutral-400">
                        · {paymentMethodLabel(entry.paymentMethod)}
                      </span>
                    </p>
                    <div className="grid grid-cols-3 gap-2 text-xs tabular-nums">
                      <div>
                        <p className="text-neutral-500">Total</p>
                        <p className="text-white font-medium">
                          {formatINR(entry.totalAmount)}
                        </p>
                      </div>
                      <div>
                        <p className="text-neutral-500">Verified</p>
                        <p className="text-emerald-400 font-medium">
                          {formatINR(entry.verifiedAmountReceived)}
                        </p>
                      </div>
                      <div>
                        <p className="text-neutral-500">COD Bal</p>
                        <p className="text-neutral-200 font-medium">
                          {entry.paymentMethod === 'COD'
                            ? formatINR(entry.remainingCodBalance)
                            : '—'}
                        </p>
                      </div>
                    </div>
                    <p className="font-mono text-[11px] text-neutral-500 break-all">
                      Ref: {entry.transactionReference}
                      {entry.transactionId ? ` · Txn: ${entry.transactionId}` : ''}
                    </p>
                    {entry.collectedByName && (
                      <p className="text-[11px] text-neutral-400 tabular-nums">
                        Cash collected by {entry.collectedByName} ·{' '}
                        {formatDateTime(entry.collectedAt)}
                      </p>
                    )}
                    {canCollectCash && (
                      <button
                        type="button"
                        disabled={busyOrderRef === entry.orderRef}
                        onClick={() => void handleMarkCashCollected(entry)}
                        className="w-full min-h-[42px] rounded-xl bg-[#E59B3B] hover:bg-[#F5C16C] text-xs font-semibold text-[#0B0B0B] disabled:opacity-50"
                      >
                        Record COD Cash Collected (
                        {formatINR(entry.remainingCodBalance)})
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </section>
    </div>
  );
};
