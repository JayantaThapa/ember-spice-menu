import React, { useMemo, useState } from 'react';
import { Phone, Search, X } from 'lucide-react';
import type { CustomerDetail, CustomerSummary } from '../../types/admin';
import { adminApi, AdminApiError } from './adminApi';
import {
  formatDateTime,
  formatINR,
  formatShortDate,
  orderStatusDot,
  orderStatusTone,
} from './format';

interface CustomersViewProps {
  token: string;
  customers: CustomerSummary[];
  onOpenOrder: (orderRef: string) => void;
}

export const CustomersView: React.FC<CustomersViewProps> = ({
  token,
  customers,
  onOpenOrder,
}) => {
  const [query, setQuery] = useState('');
  const [detail, setDetail] = useState<CustomerDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q) ||
        c.mostRecentOrderRef.toLowerCase().includes(q)
    );
  }, [customers, query]);

  const handleOpenCustomer = async (customer: CustomerSummary) => {
    setError(null);
    setLoadingDetail(true);
    try {
      const res = await adminApi.getCustomerDetail(token, customer.id);
      setDetail(res.customer);
    } catch (err) {
      setError(
        err instanceof AdminApiError
          ? err.message
          : 'Could not load customer history.'
      );
    } finally {
      setLoadingDetail(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-['Playfair_Display'] text-2xl sm:text-3xl font-semibold text-white">
          Customers
        </h1>
        <p className="text-sm text-neutral-400 mt-1 tabular-nums">
          {customers.length} customer records derived from orders. Private to authenticated admins.
        </p>
      </div>

      <div className="relative">
        <Search className="w-4 h-4 text-neutral-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search customer name, phone, or recent order ID…"
          className="w-full min-h-[44px] rounded-xl bg-[#141414] border border-white/[0.08] pl-10 pr-4 text-sm text-white placeholder:text-neutral-500 focus:outline-none focus:border-[#E59B3B]"
        />
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-300">
          {error}
        </div>
      )}

      <section className="bg-[#141414] border border-white/[0.08] rounded-2xl overflow-hidden">
        {filtered.length === 0 ? (
          <div className="py-16 px-6 text-center">
            <p className="text-sm font-medium text-neutral-300">
              No customers found
            </p>
            <p className="text-xs text-neutral-500 mt-1">
              Customer profiles are created automatically when orders are placed.
            </p>
          </div>
        ) : (
          <>
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-white/[0.08] text-xs font-medium text-neutral-400">
                    <th className="py-3.5 px-5">Customer</th>
                    <th className="py-3.5 px-4">Phone</th>
                    <th className="py-3.5 px-4 text-right">Orders</th>
                    <th className="py-3.5 px-4 text-right">Total Spend</th>
                    <th className="py-3.5 px-5 text-right">Most Recent Order</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06] text-sm">
                  {filtered.map((customer) => (
                    <tr
                      key={customer.id}
                      onClick={() => void handleOpenCustomer(customer)}
                      className="hover:bg-white/[0.03] cursor-pointer transition-colors"
                    >
                      <td className="py-3.5 px-5 font-medium text-white">
                        {customer.name}
                      </td>
                      <td className="py-3.5 px-4 text-neutral-300 tabular-nums">
                        {customer.phone}
                      </td>
                      <td className="py-3.5 px-4 text-right text-neutral-200 tabular-nums">
                        {customer.orderCount}
                      </td>
                      <td className="py-3.5 px-4 text-right font-semibold text-[#F5C16C] tabular-nums">
                        {formatINR(customer.totalSpending)}
                      </td>
                      <td className="py-3.5 px-5 text-right text-xs text-neutral-400 tabular-nums">
                        <p className="font-mono text-neutral-200">
                          {customer.mostRecentOrderRef}
                        </p>
                        <p>{formatShortDate(customer.mostRecentOrderAt)}</p>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="md:hidden divide-y divide-white/[0.06]">
              {filtered.map((customer) => (
                <button
                  key={customer.id}
                  type="button"
                  onClick={() => void handleOpenCustomer(customer)}
                  className="w-full p-4 text-left space-y-1.5 hover:bg-white/[0.03]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-semibold text-white">
                      {customer.name}
                    </p>
                    <p className="text-sm font-semibold text-[#F5C16C] tabular-nums">
                      {formatINR(customer.totalSpending)}
                    </p>
                  </div>
                  <p className="text-xs text-neutral-400 tabular-nums">
                    {customer.phone} · {customer.orderCount}{' '}
                    {customer.orderCount === 1 ? 'order' : 'orders'}
                  </p>
                  <p className="text-[11px] text-neutral-500 tabular-nums">
                    Last order {customer.mostRecentOrderRef} on{' '}
                    {formatShortDate(customer.mostRecentOrderAt)}
                  </p>
                </button>
              ))}
            </div>
          </>
        )}
      </section>

      {/* Customer History Drawer */}
      {(detail || loadingDetail) && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div
            className="absolute inset-0 bg-black/65 backdrop-blur-[2px]"
            onClick={() => setDetail(null)}
          />
          <aside className="relative w-full max-w-md bg-[#141414] border-l border-white/[0.08] h-full flex flex-col">
            <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.08]">
              <h2 className="text-base font-semibold text-white">
                {detail?.name ?? 'Loading…'}
              </h2>
              <button
                type="button"
                onClick={() => setDetail(null)}
                aria-label="Close customer details"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-neutral-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {loadingDetail && !detail ? (
              <div className="p-8 text-center text-sm text-neutral-400">
                Loading order history…
              </div>
            ) : (
              detail && (
                <div className="flex-1 overflow-y-auto p-5 space-y-5">
                  <div className="space-y-1.5">
                    <a
                      href={`tel:${detail.phone}`}
                      className="inline-flex items-center gap-2 text-sm text-[#E59B3B] hover:text-[#F5C16C] tabular-nums"
                    >
                      <Phone className="w-4 h-4" />
                      {detail.phone}
                    </a>
                    <div className="grid grid-cols-2 gap-3 pt-3">
                      <div className="rounded-xl bg-[#0B0B0B] border border-white/[0.06] p-3">
                        <p className="text-[11px] text-neutral-500">Orders</p>
                        <p className="text-xl font-semibold text-white tabular-nums">
                          {detail.orderCount}
                        </p>
                      </div>
                      <div className="rounded-xl bg-[#0B0B0B] border border-white/[0.06] p-3">
                        <p className="text-[11px] text-neutral-500">
                          Total Spend
                        </p>
                        <p className="text-xl font-semibold text-[#F5C16C] tabular-nums">
                          {formatINR(detail.totalSpending)}
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="border-t border-white/[0.08] pt-4 space-y-3">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-400">
                      Order History
                    </h3>
                    <div className="divide-y divide-white/[0.06]">
                      {detail.orders.map((order) => (
                        <button
                          key={order.orderRef}
                          type="button"
                          onClick={() => {
                            setDetail(null);
                            onOpenOrder(order.orderRef);
                          }}
                          className="w-full py-3 first:pt-0 text-left space-y-1 hover:bg-white/[0.02]"
                        >
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-mono text-[#F5C16C] tabular-nums">
                              {order.orderRef}
                            </span>
                            <span className="font-semibold text-white tabular-nums">
                              {formatINR(order.pricing.total)}
                            </span>
                          </div>
                          <p className="text-xs text-neutral-300 truncate">
                            {order.items
                              .map((i) => `${i.quantity}× ${i.name}`)
                              .join(', ')}
                          </p>
                          <div className="flex items-center justify-between text-[11px]">
                            <span
                              className={`inline-flex items-center gap-1.5 font-medium ${orderStatusTone(order.status)}`}
                            >
                              <span
                                className={`w-1.5 h-1.5 rounded-full ${orderStatusDot(order.status)}`}
                              />
                              {order.status}
                            </span>
                            <span className="text-neutral-500 tabular-nums">
                              {formatDateTime(order.createdAt)}
                            </span>
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )
            )}
          </aside>
        </div>
      )}
    </div>
  );
};
