import React, { useMemo, useState } from 'react';
import {
  MapPin,
  Phone,
  RefreshCw,
  Search,
  ShieldAlert,
  X,
} from 'lucide-react';
import type { OrderStatus, ValidatedOrder } from '../../types/menu';
import { adminApi, AdminApiError } from './adminApi';
import {
  formatDateTime,
  formatINR,
  orderStatusDot,
  orderStatusTone,
  paymentMethodLabel,
} from './format';

interface OrdersViewProps {
  token: string;
  orders: ValidatedOrder[];
  loading: boolean;
  selectedOrderRef: string | null;
  onSelectOrder: (orderRef: string | null) => void;
  onRefresh: () => Promise<void>;
}

type OrderFilterTab =
  | 'all'
  | 'new'
  | 'pending'
  | 'preparing'
  | 'out_for_delivery'
  | 'completed'
  | 'cancelled';

const FILTER_TABS: { id: OrderFilterTab; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'new', label: 'New' },
  { id: 'pending', label: 'Pending' },
  { id: 'preparing', label: 'Preparing' },
  { id: 'out_for_delivery', label: 'Out for delivery' },
  { id: 'completed', label: 'Completed' },
  { id: 'cancelled', label: 'Cancelled' },
];

function isPaymentVerifiedForConfirmation(order: ValidatedOrder): boolean {
  if (order.payment.method === 'ONLINE_UPI') {
    return order.payment.status === 'VERIFIED';
  }
  return order.payment.status === 'ADVANCE_VERIFIED';
}

function matchesTab(order: ValidatedOrder, tab: OrderFilterTab): boolean {
  if (tab === 'all') return true;
  if (tab === 'new') {
    return (
      order.status === 'Confirmed' ||
      order.status === 'Awaiting payment' ||
      order.status === 'Payment pending verification'
    );
  }
  if (tab === 'pending') {
    return (
      order.status === 'Awaiting payment' ||
      order.status === 'Payment pending verification'
    );
  }
  if (tab === 'preparing') {
    return order.status === 'Preparing' || order.status === 'Ready for pickup';
  }
  if (tab === 'out_for_delivery') {
    return order.status === 'Out for delivery';
  }
  if (tab === 'completed') {
    return order.status === 'Delivered';
  }
  if (tab === 'cancelled') {
    return order.status === 'Cancelled' || order.status === 'Payment failed';
  }
  return true;
}

export const OrdersView: React.FC<OrdersViewProps> = ({
  token,
  orders,
  loading,
  selectedOrderRef,
  onSelectOrder,
  onRefresh,
}) => {
  const [activeTab, setActiveTab] = useState<OrderFilterTab>('all');
  const [query, setQuery] = useState('');
  const [busyOrderRef, setBusyOrderRef] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const [cancelTarget, setCancelTarget] = useState<ValidatedOrder | null>(null);
  const [cancelReason, setCancelReason] = useState('');

  const filteredOrders = useMemo(() => {
    const q = query.trim().toLowerCase();
    return orders.filter((order) => {
      if (!matchesTab(order, activeTab)) return false;
      if (!q) return true;
      return (
        order.orderRef.toLowerCase().includes(q) ||
        order.customer.name.toLowerCase().includes(q) ||
        order.customer.phone.toLowerCase().includes(q)
      );
    });
  }, [orders, activeTab, query]);

  const selectedOrder = useMemo(
    () => orders.find((o) => o.orderRef === selectedOrderRef) ?? null,
    [orders, selectedOrderRef]
  );

  const handleStatusUpdate = async (
    order: ValidatedOrder,
    status: OrderStatus,
    reason?: string
  ) => {
    setActionError(null);
    setActionSuccess(null);
    setBusyOrderRef(order.orderRef);
    try {
      await adminApi.updateOrderStatus(token, order.orderRef, {
        status,
        cancelReason: reason,
      });
      await onRefresh();
      setActionSuccess(`Order ${order.orderRef} updated to "${status}".`);
      if (status === 'Cancelled') {
        setCancelTarget(null);
        setCancelReason('');
      }
    } catch (err) {
      setActionError(
        err instanceof AdminApiError
          ? err.message
          : 'Could not update order status.'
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
            Orders
          </h1>
          <p className="text-sm text-neutral-400 mt-1 tabular-nums">
            {orders.length} total stored orders · Payment verification is strictly enforced before confirmation.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void onRefresh()}
          disabled={loading}
          className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 rounded-xl bg-[#141414] border border-white/[0.08] text-sm text-neutral-200 hover:text-white hover:border-white/20 transition-colors disabled:opacity-50"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Filters & Search */}
      <div className="space-y-3">
        <div className="relative">
          <Search className="w-4 h-4 text-neutral-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by order ID, customer name, or phone…"
            className="w-full min-h-[44px] rounded-xl bg-[#141414] border border-white/[0.08] pl-10 pr-4 text-sm text-white placeholder:text-neutral-500 focus:outline-none focus:border-[#E59B3B]"
          />
        </div>

        <div className="flex flex-wrap gap-1.5">
          {FILTER_TABS.map((tab) => {
            const count = orders.filter((o) => matchesTab(o, tab.id)).length;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`min-h-[38px] px-3 rounded-lg text-xs font-medium transition-colors border ${
                  active
                    ? 'bg-[#E59B3B] border-[#E59B3B] text-[#0B0B0B]'
                    : 'bg-[#141414] border-white/[0.08] text-neutral-300 hover:text-white hover:border-white/20'
                }`}
              >
                {tab.label}{' '}
                <span className="tabular-nums opacity-75">{count}</span>
              </button>
            );
          })}
        </div>
      </div>

      {actionError && (
        <div
          role="alert"
          className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-300"
        >
          {actionError}
        </div>
      )}

      {actionSuccess && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-300">
          {actionSuccess}
        </div>
      )}

      {/* Orders List */}
      <section className="bg-[#141414] border border-white/[0.08] rounded-2xl overflow-hidden">
        {filteredOrders.length === 0 ? (
          <div className="py-16 px-6 text-center">
            <p className="text-sm font-medium text-neutral-300">
              No matching orders found
            </p>
            <p className="text-xs text-neutral-500 mt-1">
              Adjust your filter tabs or wait for incoming customer orders.
            </p>
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden lg:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-white/[0.08] text-xs font-medium text-neutral-400">
                    <th className="py-3.5 px-4">Order ID</th>
                    <th className="py-3.5 px-4">Customer</th>
                    <th className="py-3.5 px-4">Items</th>
                    <th className="py-3.5 px-4">Distance / Fee</th>
                    <th className="py-3.5 px-4">Payment</th>
                    <th className="py-3.5 px-4">Status</th>
                    <th className="py-3.5 px-4 text-right">Final</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06] text-sm">
                  {filteredOrders.map((order) => (
                    <tr
                      key={order.orderRef}
                      onClick={() => {
                        setActionError(null);
                        onSelectOrder(order.orderRef);
                      }}
                      className="hover:bg-white/[0.03] cursor-pointer transition-colors"
                    >
                      <td className="py-3.5 px-4">
                        <p className="font-mono text-xs text-[#F5C16C] tabular-nums">
                          {order.orderRef}
                        </p>
                        <p className="text-[11px] text-neutral-500 tabular-nums mt-0.5">
                          {formatDateTime(order.createdAt)}
                        </p>
                      </td>
                      <td className="py-3.5 px-4">
                        <p className="font-medium text-white">
                          {order.customer.name}
                        </p>
                        <p className="text-xs text-neutral-400 tabular-nums">
                          {order.customer.phone}
                        </p>
                      </td>
                      <td className="py-3.5 px-4 text-xs text-neutral-300 max-w-[220px]">
                        <p className="truncate">
                          {order.items
                            .map((i) => `${i.quantity}× ${i.name}`)
                            .join(', ')}
                        </p>
                        <p className="text-neutral-500 tabular-nums mt-0.5">
                          Subtotal {formatINR(order.pricing.subtotal)}
                        </p>
                      </td>
                      <td className="py-3.5 px-4 text-xs text-neutral-300 tabular-nums whitespace-nowrap">
                        <p>{order.delivery.distanceKm.toFixed(1)} km</p>
                        <p className="text-neutral-500">
                          {order.pricing.isFreeDelivery
                            ? 'Free delivery'
                            : formatINR(order.pricing.deliveryFee)}
                        </p>
                      </td>
                      <td className="py-3.5 px-4 text-xs">
                        <p className="text-neutral-200">
                          {paymentMethodLabel(order.payment.method)}
                        </p>
                        <p className="text-neutral-500 mt-0.5">
                          {order.payment.status.replace(/_/g, ' ')}
                        </p>
                      </td>
                      <td className="py-3.5 px-4">
                        <span
                          className={`inline-flex items-center gap-1.5 text-xs font-medium ${orderStatusTone(order.status)}`}
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${orderStatusDot(order.status)}`}
                          />
                          {order.status}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-right font-semibold text-white tabular-nums">
                        {formatINR(order.pricing.total)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile & Tablet Stacked Cards */}
            <div className="lg:hidden divide-y divide-white/[0.06]">
              {filteredOrders.map((order) => (
                <button
                  key={order.orderRef}
                  type="button"
                  onClick={() => {
                    setActionError(null);
                    onSelectOrder(order.orderRef);
                  }}
                  className="w-full p-4 text-left space-y-2 hover:bg-white/[0.03] transition-colors"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs text-[#F5C16C] tabular-nums">
                      {order.orderRef}
                    </span>
                    <span className="text-sm font-semibold text-white tabular-nums">
                      {formatINR(order.pricing.total)}
                    </span>
                  </div>
                  <p className="text-sm font-medium text-white">
                    {order.customer.name}{' '}
                    <span className="text-xs font-normal text-neutral-400 tabular-nums">
                      · {order.customer.phone}
                    </span>
                  </p>
                  <p className="text-xs text-neutral-400 line-clamp-2">
                    {order.items
                      .map((i) => `${i.quantity}× ${i.name}`)
                      .join(', ')}
                  </p>
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
                    <span
                      className={`inline-flex items-center gap-1.5 font-medium ${orderStatusTone(order.status)}`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${orderStatusDot(order.status)}`}
                      />
                      {order.status}
                    </span>
                    <span className="text-neutral-500 tabular-nums">
                      {order.delivery.distanceKm.toFixed(1)} km ·{' '}
                      {formatDateTime(order.createdAt)}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          </>
        )}
      </section>

      {/* Order Detail Drawer */}
      {selectedOrder && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div
            className="absolute inset-0 bg-black/65 backdrop-blur-[2px]"
            onClick={() => onSelectOrder(null)}
          />
          <aside className="relative w-full max-w-lg bg-[#141414] border-l border-white/[0.08] h-full flex flex-col">
            <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-white/[0.08]">
              <div>
                <p className="font-mono text-sm font-semibold text-[#F5C16C] tabular-nums">
                  {selectedOrder.orderRef}
                </p>
                <p className="text-xs text-neutral-400 tabular-nums mt-0.5">
                  {formatDateTime(selectedOrder.createdAt)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onSelectOrder(null)}
                aria-label="Close order details"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-neutral-400 hover:text-white hover:bg-white/[0.06]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-6">
              {/* Status & Actions */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-neutral-400">
                    Current status
                  </span>
                  <span
                    className={`inline-flex items-center gap-2 text-xs font-semibold ${orderStatusTone(selectedOrder.status)}`}
                  >
                    <span
                      className={`w-2 h-2 rounded-full ${orderStatusDot(selectedOrder.status)}`}
                    />
                    {selectedOrder.status}
                  </span>
                </div>

                {selectedOrder.cancelReason && (
                  <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">
                    Cancellation reason: {selectedOrder.cancelReason}
                  </div>
                )}

                {!isPaymentVerifiedForConfirmation(selectedOrder) &&
                  selectedOrder.status !== 'Cancelled' &&
                  selectedOrder.status !== 'Payment failed' && (
                    <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
                      <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-[#F5C16C]" />
                      <p>
                        Confirmation is blocked until{' '}
                        {selectedOrder.payment.method === 'COD'
                          ? 'the 50% COD advance'
                          : '100% online UPI payment'}{' '}
                        is verified by the payment provider webhook.
                      </p>
                    </div>
                  )}

                {selectedOrder.status !== 'Delivered' &&
                  selectedOrder.status !== 'Cancelled' && (
                    <div className="grid grid-cols-2 gap-2 pt-1">
                      <ActionButton
                        label="Accept / Confirm"
                        disabled={
                          busyOrderRef === selectedOrder.orderRef ||
                          !isPaymentVerifiedForConfirmation(selectedOrder) ||
                          (selectedOrder.status !== 'Awaiting payment' &&
                            selectedOrder.status !==
                              'Payment pending verification')
                        }
                        onClick={() =>
                          void handleStatusUpdate(selectedOrder, 'Confirmed')
                        }
                        primary={
                          selectedOrder.status === 'Awaiting payment' ||
                          selectedOrder.status ===
                            'Payment pending verification'
                        }
                      />
                      <ActionButton
                        label="Start Preparing"
                        disabled={
                          busyOrderRef === selectedOrder.orderRef ||
                          !isPaymentVerifiedForConfirmation(selectedOrder) ||
                          selectedOrder.status !== 'Confirmed'
                        }
                        onClick={() =>
                          void handleStatusUpdate(selectedOrder, 'Preparing')
                        }
                        primary={selectedOrder.status === 'Confirmed'}
                      />
                      <ActionButton
                        label="Ready for Pickup"
                        disabled={
                          busyOrderRef === selectedOrder.orderRef ||
                          !isPaymentVerifiedForConfirmation(selectedOrder) ||
                          selectedOrder.status !== 'Preparing'
                        }
                        onClick={() =>
                          void handleStatusUpdate(
                            selectedOrder,
                            'Ready for pickup'
                          )
                        }
                        primary={selectedOrder.status === 'Preparing'}
                      />
                      <ActionButton
                        label="Out for Delivery"
                        disabled={
                          busyOrderRef === selectedOrder.orderRef ||
                          !isPaymentVerifiedForConfirmation(selectedOrder) ||
                          selectedOrder.status !== 'Ready for pickup'
                        }
                        onClick={() =>
                          void handleStatusUpdate(
                            selectedOrder,
                            'Out for delivery'
                          )
                        }
                        primary={selectedOrder.status === 'Ready for pickup'}
                      />
                      <ActionButton
                        label="Mark Delivered"
                        disabled={
                          busyOrderRef === selectedOrder.orderRef ||
                          !isPaymentVerifiedForConfirmation(selectedOrder) ||
                          selectedOrder.status !== 'Out for delivery'
                        }
                        onClick={() =>
                          void handleStatusUpdate(selectedOrder, 'Delivered')
                        }
                        primary={selectedOrder.status === 'Out for delivery'}
                      />
                      <button
                        type="button"
                        disabled={busyOrderRef === selectedOrder.orderRef}
                        onClick={() => {
                          setCancelTarget(selectedOrder);
                          setCancelReason('');
                        }}
                        className="min-h-[42px] px-3 rounded-xl border border-rose-500/40 text-xs font-semibold text-rose-300 hover:bg-rose-500/15 transition-colors disabled:opacity-40"
                      >
                        Cancel / Reject
                      </button>
                    </div>
                  )}
              </div>

              {/* Customer */}
              <div className="border-t border-white/[0.08] pt-5 space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-400">
                  Customer &amp; Delivery
                </h3>
                <p className="text-sm font-semibold text-white">
                  {selectedOrder.customer.name}
                </p>
                <a
                  href={`tel:${selectedOrder.customer.phone}`}
                  className="inline-flex items-center gap-2 text-xs text-[#E59B3B] hover:text-[#F5C16C] tabular-nums"
                >
                  <Phone className="w-3.5 h-3.5" />
                  {selectedOrder.customer.phone}
                </a>
                <p className="text-xs text-neutral-300 leading-relaxed flex items-start gap-2">
                  <MapPin className="w-3.5 h-3.5 text-neutral-500 shrink-0 mt-0.5" />
                  <span>{selectedOrder.delivery.address}</span>
                </p>
                <a
                  href={`https://maps.google.com/?q=${selectedOrder.delivery.lat},${selectedOrder.delivery.lng}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-block text-xs text-[#E59B3B] hover:text-[#F5C16C] underline underline-offset-4"
                >
                  Open delivery pin in Google Maps
                </a>
                {selectedOrder.customer.notes && (
                  <p className="text-xs text-neutral-400 pt-1">
                    Note: {selectedOrder.customer.notes}
                  </p>
                )}
              </div>

              {/* Items & Totals */}
              <div className="border-t border-white/[0.08] pt-5 space-y-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-400">
                  Ordered Items
                </h3>
                <ul className="divide-y divide-white/[0.06] text-sm">
                  {selectedOrder.items.map((item) => (
                    <li
                      key={item.id}
                      className="py-2 flex items-center justify-between gap-3"
                    >
                      <span className="text-neutral-200">
                        <span className="tabular-nums text-neutral-400 mr-1.5">
                          {item.quantity}×
                        </span>
                        {item.name}
                      </span>
                      <span className="text-white font-medium tabular-nums shrink-0">
                        {formatINR(item.lineTotal)}
                      </span>
                    </li>
                  ))}
                </ul>

                <div className="border-t border-white/[0.06] pt-3 space-y-1.5 text-xs">
                  <Row
                    label="Food subtotal"
                    value={formatINR(selectedOrder.pricing.subtotal)}
                  />
                  <Row
                    label={`Delivery (${selectedOrder.delivery.distanceKm.toFixed(1)} km, billed ${selectedOrder.delivery.billedKm} km)`}
                    value={
                      selectedOrder.pricing.isFreeDelivery
                        ? 'FREE'
                        : formatINR(selectedOrder.pricing.deliveryFee)
                    }
                  />
                  <div className="flex items-center justify-between pt-2 text-sm font-semibold text-white">
                    <span>Final total</span>
                    <span className="tabular-nums text-[#F5C16C]">
                      {formatINR(selectedOrder.pricing.total)}
                    </span>
                  </div>
                </div>
              </div>

              {/* Payment Summary */}
              <div className="border-t border-white/[0.08] pt-5 space-y-2 text-xs">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-400 mb-2">
                  Payment Summary
                </h3>
                <Row
                  label="Method"
                  value={paymentMethodLabel(selectedOrder.payment.method)}
                />
                <Row
                  label="Payment status"
                  value={selectedOrder.payment.status.replace(/_/g, ' ')}
                />
                <Row
                  label="Required online"
                  value={formatINR(selectedOrder.payment.requiredAmount)}
                />
                <Row
                  label="Verified received"
                  value={formatINR(selectedOrder.payment.amountReceived)}
                />
                {selectedOrder.payment.method === 'COD' && (
                  <>
                    <Row
                      label="COD cash balance"
                      value={formatINR(
                        selectedOrder.payment.cod.cashCollectionAmount
                      )}
                    />
                    <Row
                      label="Cash collection"
                      value={selectedOrder.payment.cod.cashCollectionStatus}
                    />
                    {selectedOrder.payment.cod.collectedByName && (
                      <Row
                        label="Collected by"
                        value={`${selectedOrder.payment.cod.collectedByName} · ${formatDateTime(selectedOrder.payment.cod.collectedAt)}`}
                      />
                    )}
                  </>
                )}
                <Row
                  label="Reference"
                  value={selectedOrder.payment.paymentReference}
                />
                {selectedOrder.payment.transactionId && (
                  <Row
                    label="Transaction ID"
                    value={selectedOrder.payment.transactionId}
                  />
                )}
              </div>

              {/* History */}
              <div className="border-t border-white/[0.08] pt-5 space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-400">
                  Status Timeline
                </h3>
                <ul className="space-y-2.5">
                  {selectedOrder.statusHistory.map((entry, idx) => (
                    <li key={`${entry.at}-${idx}`} className="text-xs">
                      <p className="text-neutral-200 font-medium">
                        {entry.status}
                        <span className="text-neutral-500 font-normal tabular-nums ml-2">
                          {formatDateTime(entry.at)}
                        </span>
                      </p>
                      {entry.note && (
                        <p className="text-neutral-400 mt-0.5">{entry.note}</p>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </aside>
        </div>
      )}

      {/* Cancel Confirmation Modal */}
      {cancelTarget && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
          <div
            className="absolute inset-0 bg-black/75"
            onClick={() => setCancelTarget(null)}
          />
          <div className="relative w-full max-w-md bg-[#171717] border border-white/[0.1] rounded-2xl p-6 space-y-4">
            <h3 className="text-lg font-semibold text-white">
              Cancel order {cancelTarget.orderRef}?
            </h3>
            <p className="text-xs text-neutral-400 leading-relaxed">
              A cancellation reason is required and recorded in the immutable admin activity log.
            </p>
            <div>
              <label
                htmlFor="cancel-reason"
                className="block text-xs font-medium text-neutral-300 mb-1.5"
              >
                Reason for cancellation
              </label>
              <textarea
                id="cancel-reason"
                rows={3}
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="e.g. Customer requested cancellation / item unavailable"
                className="w-full rounded-xl bg-[#0B0B0B] border border-white/[0.1] p-3 text-sm text-white placeholder:text-neutral-500 focus:outline-none focus:border-[#E59B3B]"
              />
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCancelTarget(null)}
                className="min-h-[42px] px-4 rounded-xl border border-white/[0.1] text-sm text-neutral-300 hover:text-white"
              >
                Keep order
              </button>
              <button
                type="button"
                disabled={
                  cancelReason.trim().length < 3 ||
                  busyOrderRef === cancelTarget.orderRef
                }
                onClick={() =>
                  void handleStatusUpdate(
                    cancelTarget,
                    'Cancelled',
                    cancelReason.trim()
                  )
                }
                className="min-h-[42px] px-4 rounded-xl bg-rose-500 hover:bg-rose-400 disabled:opacity-50 text-sm font-semibold text-white"
              >
                Confirm cancellation
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

const ActionButton: React.FC<{
  label: string;
  onClick: () => void;
  disabled?: boolean;
  primary?: boolean;
}> = ({ label, onClick, disabled, primary }) => (
  <button
    type="button"
    onClick={onClick}
    disabled={disabled}
    className={`min-h-[42px] px-3 rounded-xl text-xs font-semibold transition-colors disabled:opacity-35 disabled:cursor-not-allowed ${
      primary
        ? 'bg-[#E59B3B] hover:bg-[#F5C16C] text-[#0B0B0B]'
        : 'bg-[#202020] border border-white/[0.08] hover:border-white/25 text-white'
    }`}
  >
    {label}
  </button>
);

const Row: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div className="flex items-start justify-between gap-4">
    <span className="text-neutral-400">{label}</span>
    <span className="text-neutral-200 text-right tabular-nums break-all">
      {value}
    </span>
  </div>
);
