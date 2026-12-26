import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  Calendar,
  Flame,
  RefreshCw,
} from 'lucide-react';
import type { DashboardOverview } from '../../types/admin';
import {
  formatDateTime,
  formatINR,
  orderStatusDot,
  orderStatusTone,
  paymentMethodLabel,
} from './format';

interface OverviewViewProps {
  overview: DashboardOverview | null;
  loading: boolean;
  error: string | null;
  preset: 'today' | '7d' | '30d' | 'custom';
  customFrom: string;
  customTo: string;
  onPresetChange: (preset: 'today' | '7d' | '30d' | 'custom') => void;
  onCustomRangeChange: (from: string, to: string) => void;
  onRefresh: () => void;
  onOpenOrder: (orderRef: string) => void;
  onNavigateOrders: () => void;
}

const PRESETS: { id: 'today' | '7d' | '30d' | 'custom'; label: string }[] = [
  { id: 'today', label: 'Today' },
  { id: '7d', label: 'Last 7 days' },
  { id: '30d', label: 'Last 30 days' },
  { id: 'custom', label: 'Custom range' },
];

export const OverviewView: React.FC<OverviewViewProps> = ({
  overview,
  loading,
  error,
  preset,
  customFrom,
  customTo,
  onPresetChange,
  onCustomRangeChange,
  onRefresh,
  onOpenOrder,
  onNavigateOrders,
}) => {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const maxBarValue = useMemo(() => {
    if (!overview || overview.weeklyRevenue.length === 0) return 1;
    const peak = Math.max(...overview.weeklyRevenue.map((d) => d.revenue), 0);
    return peak > 0 ? peak : 1;
  }, [overview]);

  const weeklyTotal = useMemo(() => {
    if (!overview) return 0;
    return overview.weeklyRevenue.reduce((sum, pt) => sum + pt.revenue, 0);
  }, [overview]);

  const kpis = overview?.kpis;
  const activePoint =
    hoveredIdx !== null && overview?.weeklyRevenue[hoveredIdx]
      ? overview.weeklyRevenue[hoveredIdx]
      : null;

  return (
    <div className="space-y-6">
      {/* Header & Date Filters */}
      <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-4">
        <div>
          <h1 className="font-['Playfair_Display'] text-2xl sm:text-3xl font-semibold text-white">
            Overview
          </h1>
          <p className="text-sm text-neutral-400 mt-1">
            Live metrics computed from stored orders and verified payments.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex flex-wrap rounded-xl bg-[#141414] border border-white/[0.08] p-1 gap-1">
            {PRESETS.map((item) => {
              const active = preset === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onPresetChange(item.id)}
                  className={`min-h-[38px] px-3 rounded-lg text-xs font-medium transition-colors ${
                    active
                      ? 'bg-[#E59B3B] text-[#0B0B0B]'
                      : 'text-neutral-300 hover:bg-white/[0.06] hover:text-white'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            aria-label="Refresh overview metrics"
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl bg-[#141414] border border-white/[0.08] text-neutral-300 hover:text-white hover:border-white/20 transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {preset === 'custom' && (
        <div className="flex flex-col sm:flex-row sm:items-center gap-3 bg-[#141414] border border-white/[0.08] rounded-xl p-4">
          <Calendar className="w-4 h-4 text-[#E59B3B] shrink-0 hidden sm:block" />
          <div className="flex flex-1 flex-col sm:flex-row gap-3">
            <label className="flex items-center gap-2 text-xs text-neutral-400">
              <span>From</span>
              <input
                type="date"
                value={customFrom}
                onChange={(e) => onCustomRangeChange(e.target.value, customTo)}
                className="min-h-[40px] flex-1 rounded-lg bg-[#0B0B0B] border border-white/[0.1] px-3 text-xs text-white focus:outline-none focus:border-[#E59B3B]"
              />
            </label>
            <label className="flex items-center gap-2 text-xs text-neutral-400">
              <span>To</span>
              <input
                type="date"
                value={customTo}
                onChange={(e) => onCustomRangeChange(customFrom, e.target.value)}
                className="min-h-[40px] flex-1 rounded-lg bg-[#0B0B0B] border border-white/[0.1] px-3 text-xs text-white focus:outline-none focus:border-[#E59B3B]"
              />
            </label>
          </div>
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-300">
          {error}
        </div>
      )}

      {/* 6 KPI Stat Cards */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3 sm:gap-4">
        <KpiCard
          label="Today's Revenue"
          value={formatINR(kpis?.todayRevenue ?? 0)}
          meta={`${kpis?.todayOrderCount ?? 0} orders today`}
          accent
        />
        <KpiCard
          label="Today's Orders"
          value={String(kpis?.todayOrderCount ?? 0)}
          meta={`${kpis?.orderCount ?? 0} in range`}
        />
        <KpiCard
          label="Pending Orders"
          value={String(kpis?.pendingOrders ?? 0)}
          meta="Awaiting / in kitchen"
        />
        <KpiCard
          label="Completed"
          value={String(kpis?.completedOrders ?? 0)}
          meta="Delivered in range"
        />
        <KpiCard
          label="Cancelled"
          value={String(kpis?.cancelledOrders ?? 0)}
          meta="Cancelled / failed"
        />
        <KpiCard
          label="Avg Order Value"
          value={formatINR(kpis?.averageOrderValue ?? 0)}
          meta={`Range rev ${formatINR(kpis?.revenue ?? 0)}`}
        />
      </div>

      {/* Weekly Revenue Chart + Popular Dishes */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4 sm:gap-6">
        <section className="xl:col-span-2 bg-[#141414] border border-white/[0.08] rounded-2xl p-5 sm:p-6">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mb-6">
            <div>
              <h2 className="text-base font-semibold text-white">
                Weekly Revenue
              </h2>
              <p className="text-xs text-neutral-400 mt-0.5 tabular-nums">
                {activePoint
                  ? `${activePoint.label} · ${formatINR(activePoint.revenue)} · ${activePoint.orderCount} ${activePoint.orderCount === 1 ? 'order' : 'orders'}`
                  : `Last 7 days total · ${formatINR(weeklyTotal)}`}
              </p>
            </div>
            <span className="text-xs text-neutral-500">
              Excludes cancelled &amp; failed orders
            </span>
          </div>

          {!overview || weeklyTotal === 0 ? (
            <div className="h-52 flex flex-col items-center justify-center text-center border border-dashed border-white/[0.08] rounded-xl px-4">
              <p className="text-sm font-medium text-neutral-300">
                No revenue recorded in the last 7 days
              </p>
              <p className="text-xs text-neutral-500 mt-1">
                Verified and active customer orders will populate this chart automatically.
              </p>
            </div>
          ) : (
            <div className="h-56 flex items-end gap-2 sm:gap-4 pt-6">
              {overview.weeklyRevenue.map((point, index) => {
                const pct = Math.max(
                  point.revenue > 0 ? 8 : 2,
                  Math.round((point.revenue / maxBarValue) * 100)
                );
                const isHovered = hoveredIdx === index;
                return (
                  <button
                    key={point.date}
                    type="button"
                    onMouseEnter={() => setHoveredIdx(index)}
                    onMouseLeave={() => setHoveredIdx(null)}
                    onFocus={() => setHoveredIdx(index)}
                    onBlur={() => setHoveredIdx(null)}
                    className="flex-1 h-full flex flex-col items-center justify-end gap-2 group focus:outline-none"
                    aria-label={`${point.label}: ${formatINR(point.revenue)} from ${point.orderCount} orders`}
                  >
                    <span
                      className={`text-[11px] tabular-nums transition-opacity whitespace-nowrap ${
                        isHovered || point.revenue > 0
                          ? isHovered
                            ? 'text-[#F5C16C] opacity-100'
                            : 'text-neutral-400 opacity-100 hidden sm:inline'
                          : 'opacity-0'
                      }`}
                    >
                      {point.revenue > 0 ? formatINR(point.revenue) : ''}
                    </span>
                    <div className="w-full max-w-[52px] flex-1 flex items-end">
                      <div
                        style={{ height: `${pct}%` }}
                        className={`w-full rounded-t-lg transition-colors ${
                          point.revenue === 0
                            ? 'bg-white/[0.06]'
                            : isHovered
                              ? 'bg-[#F5C16C]'
                              : 'bg-[#E59B3B]/85 group-hover:bg-[#F5C16C]'
                        }`}
                      />
                    </div>
                    <span className="text-[11px] text-neutral-400 tabular-nums truncate w-full text-center">
                      {point.label}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        <section className="bg-[#141414] border border-white/[0.08] rounded-2xl p-5 sm:p-6">
          <div className="flex items-center justify-between mb-5">
            <h2 className="text-base font-semibold text-white">
              Most Popular Dishes
            </h2>
            <Flame className="w-4 h-4 text-[#E59B3B]" />
          </div>

          {!overview || overview.popularDishes.length === 0 ? (
            <div className="py-12 text-center border border-dashed border-white/[0.08] rounded-xl px-4">
              <p className="text-sm text-neutral-300">No dish sales yet</p>
              <p className="text-xs text-neutral-500 mt-1">
                Top-selling items appear here once orders are placed.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-white/[0.06]">
              {overview.popularDishes.map((dish, idx) => (
                <li
                  key={dish.id}
                  className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0 flex items-center gap-3">
                    <span className="text-xs font-semibold text-neutral-500 tabular-nums w-4">
                      {idx + 1}
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-white truncate">
                        {dish.name}
                      </p>
                      <p className="text-xs text-neutral-400 truncate">
                        {dish.category} ·{' '}
                        <span className="tabular-nums">
                          {dish.quantitySold} sold
                        </span>
                      </p>
                    </div>
                  </div>
                  <span className="text-sm font-semibold text-[#F5C16C] tabular-nums shrink-0">
                    {formatINR(dish.revenue)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Recent Orders */}
      <section className="bg-[#141414] border border-white/[0.08] rounded-2xl p-5 sm:p-6">
        <div className="flex items-center justify-between gap-3 mb-5">
          <h2 className="text-base font-semibold text-white">Recent Orders</h2>
          <button
            type="button"
            onClick={onNavigateOrders}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#E59B3B] hover:text-[#F5C16C] transition-colors min-h-[36px]"
          >
            View all orders
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {!overview || overview.recentOrders.length === 0 ? (
          <div className="py-12 text-center border border-dashed border-white/[0.08] rounded-xl px-4">
            <p className="text-sm font-medium text-neutral-300">
              No orders stored yet
            </p>
            <p className="text-xs text-neutral-500 mt-1">
              Customer orders placed from the menu website will appear here in real time.
            </p>
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-white/[0.08] text-xs font-medium text-neutral-400">
                    <th className="pb-3 pr-4">Order ID</th>
                    <th className="pb-3 pr-4">Customer</th>
                    <th className="pb-3 pr-4">Payment</th>
                    <th className="pb-3 pr-4">Status</th>
                    <th className="pb-3 pr-4">Placed</th>
                    <th className="pb-3 text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06] text-sm">
                  {overview.recentOrders.map((order) => (
                    <tr
                      key={order.orderRef}
                      onClick={() => onOpenOrder(order.orderRef)}
                      className="hover:bg-white/[0.03] cursor-pointer transition-colors"
                    >
                      <td className="py-3.5 pr-4 font-mono text-xs text-white tabular-nums">
                        {order.orderRef}
                      </td>
                      <td className="py-3.5 pr-4">
                        <p className="text-white font-medium">
                          {order.customer.name}
                        </p>
                        <p className="text-xs text-neutral-400 tabular-nums">
                          {order.customer.phone}
                        </p>
                      </td>
                      <td className="py-3.5 pr-4 text-xs text-neutral-300">
                        {paymentMethodLabel(order.payment.method)}
                      </td>
                      <td className="py-3.5 pr-4">
                        <span
                          className={`inline-flex items-center gap-2 text-xs font-medium ${orderStatusTone(order.status)}`}
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${orderStatusDot(order.status)}`}
                          />
                          {order.status}
                        </span>
                      </td>
                      <td className="py-3.5 pr-4 text-xs text-neutral-400 tabular-nums whitespace-nowrap">
                        {formatDateTime(order.createdAt)}
                      </td>
                      <td className="py-3.5 text-right font-semibold text-white tabular-nums">
                        {formatINR(order.pricing.total)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile Stacked Cards */}
            <div className="md:hidden divide-y divide-white/[0.06]">
              {overview.recentOrders.map((order) => (
                <button
                  key={order.orderRef}
                  type="button"
                  onClick={() => onOpenOrder(order.orderRef)}
                  className="w-full py-3.5 first:pt-0 last:pb-0 text-left space-y-1.5"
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
                  <div className="flex items-center justify-between text-xs gap-2">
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
          </>
        )}
      </section>
    </div>
  );
};

interface KpiCardProps {
  label: string;
  value: string;
  meta: string;
  accent?: boolean;
}

const KpiCard: React.FC<KpiCardProps> = ({ label, value, meta, accent }) => (
  <div className="bg-[#141414] border border-white/[0.08] rounded-2xl p-4 sm:p-5 flex flex-col justify-between gap-2">
    <p className="text-xs font-medium text-neutral-400">{label}</p>
    <p
      className={`text-xl sm:text-2xl font-semibold tabular-nums tracking-tight ${
        accent ? 'text-[#F5C16C]' : 'text-white'
      }`}
    >
      {value}
    </p>
    <p className="text-[11px] text-neutral-500 tabular-nums truncate">{meta}</p>
  </div>
);
