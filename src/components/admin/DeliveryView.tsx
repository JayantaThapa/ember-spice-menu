import React, { useEffect, useState } from 'react';
import { ExternalLink, MapPin } from 'lucide-react';
import type { RestaurantSettings } from '../../types/admin';
import type { ValidatedOrder } from '../../types/menu';
import { adminApi, AdminApiError } from './adminApi';
import {
  formatDateTime,
  formatINR,
  orderStatusDot,
  orderStatusTone,
} from './format';

interface DeliveryViewProps {
  token: string;
  isOwner: boolean;
  settings: RestaurantSettings | null;
  orders: ValidatedOrder[];
  onRefreshSettings: () => Promise<void>;
  onOpenOrder: (orderRef: string) => void;
}

export const DeliveryView: React.FC<DeliveryViewProps> = ({
  token,
  isOwner,
  settings,
  orders,
  onRefreshSettings,
  onOpenOrder,
}) => {
  const [radiusKm, setRadiusKm] = useState(
    String(settings?.deliveryRadiusKm ?? 10)
  );
  const [feePerKm, setFeePerKm] = useState(
    String(settings?.deliveryFeePerKm ?? 20)
  );
  const [threshold, setThreshold] = useState(
    String(settings?.freeDeliveryThreshold ?? 200)
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  useEffect(() => {
    if (!settings) return;
    setRadiusKm(String(settings.deliveryRadiusKm));
    setFeePerKm(String(settings.deliveryFeePerKm));
    setThreshold(String(settings.freeDeliveryThreshold));
  }, [settings]);

  const handleSaveRules = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    const r = Number(radiusKm);
    const f = Number(feePerKm);
    const t = Number(threshold);
    if (!Number.isFinite(r) || r <= 0 || r > 100) {
      setError('Delivery radius must be between 1 and 100 km.');
      return;
    }
    if (!Number.isFinite(f) || f < 0) {
      setError('Fee per km must be 0 or greater.');
      return;
    }
    if (!Number.isFinite(t) || t < 0) {
      setError('Free delivery threshold must be 0 or greater.');
      return;
    }
    setSaving(true);
    try {
      await adminApi.updateSettings(token, {
        deliveryRadiusKm: r,
        deliveryFeePerKm: f,
        freeDeliveryThreshold: t,
      });
      await onRefreshSettings();
      setSuccess(
        'Delivery rules saved. New checkout quotes and order totals use these values immediately.'
      );
    } catch (err) {
      setError(
        err instanceof AdminApiError
          ? err.message
          : 'Could not save delivery rules.'
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-['Playfair_Display'] text-2xl sm:text-3xl font-semibold text-white">
          Delivery Management
        </h1>
        <p className="text-sm text-neutral-400 mt-1">
          Pickup origin, delivery pricing rules, and distance-tracked orders.
        </p>
      </div>

      {/* Pickup Origin + Pricing Rules */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6">
        <section className="bg-[#141414] border border-white/[0.08] rounded-2xl p-5 sm:p-6 space-y-3">
          <div className="flex items-center gap-2 text-[#E59B3B]">
            <MapPin className="w-4 h-4" />
            <h2 className="text-base font-semibold text-white">
              Pickup Location
            </h2>
          </div>
          <p className="text-sm text-neutral-200 leading-relaxed">
            {settings?.restaurantAddress ??
              'Haibargaon, Daccapatty, Nagaon, Assam, India – 782001'}
          </p>
          <p className="text-xs text-neutral-500">
            All Google Maps driving-distance quotes calculate from this fixed address. Edit it under Settings.
          </p>
        </section>

        <section className="bg-[#141414] border border-white/[0.08] rounded-2xl p-5 sm:p-6 space-y-4">
          <h2 className="text-base font-semibold text-white">
            Delivery Pricing Rules
          </h2>

          {error && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300">
              {error}
            </div>
          )}
          {success && (
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-300">
              {success}
            </div>
          )}

          <form onSubmit={handleSaveRules} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs text-neutral-400 mb-1">
                  Max radius (km)
                </label>
                <input
                  type="number"
                  min="1"
                  max="100"
                  step="0.5"
                  disabled={!isOwner}
                  value={radiusKm}
                  onChange={(e) => setRadiusKm(e.target.value)}
                  className="w-full min-h-[42px] rounded-xl bg-[#0B0B0B] border border-white/[0.1] px-3 text-sm text-white tabular-nums disabled:opacity-60 focus:outline-none focus:border-[#E59B3B]"
                />
              </div>
              <div>
                <label className="block text-xs text-neutral-400 mb-1">
                  Fee per km (₹)
                </label>
                <input
                  type="number"
                  min="0"
                  step="1"
                  disabled={!isOwner}
                  value={feePerKm}
                  onChange={(e) => setFeePerKm(e.target.value)}
                  className="w-full min-h-[42px] rounded-xl bg-[#0B0B0B] border border-white/[0.1] px-3 text-sm text-white tabular-nums disabled:opacity-60 focus:outline-none focus:border-[#E59B3B]"
                />
              </div>
              <div>
                <label className="block text-xs text-neutral-400 mb-1">
                  Free above (₹)
                </label>
                <input
                  type="number"
                  min="0"
                  step="10"
                  disabled={!isOwner}
                  value={threshold}
                  onChange={(e) => setThreshold(e.target.value)}
                  className="w-full min-h-[42px] rounded-xl bg-[#0B0B0B] border border-white/[0.1] px-3 text-sm text-white tabular-nums disabled:opacity-60 focus:outline-none focus:border-[#E59B3B]"
                />
              </div>
            </div>

            {isOwner ? (
              <button
                type="submit"
                disabled={saving}
                className="min-h-[42px] px-5 rounded-xl bg-[#E59B3B] hover:bg-[#F5C16C] disabled:opacity-50 text-xs font-semibold text-[#0B0B0B]"
              >
                {saving ? 'Saving…' : 'Save Delivery Rules'}
              </button>
            ) : (
              <p className="text-xs text-neutral-500">
                Owner permission required to modify delivery pricing rules.
              </p>
            )}
          </form>
        </section>
      </div>

      {/* Delivery Orders */}
      <section className="bg-[#141414] border border-white/[0.08] rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-white/[0.08]">
          <h2 className="text-base font-semibold text-white">
            Delivery Orders ({orders.length})
          </h2>
        </div>

        {orders.length === 0 ? (
          <div className="py-16 px-6 text-center">
            <p className="text-sm text-neutral-300">No deliveries logged yet</p>
            <p className="text-xs text-neutral-500 mt-1">
              Customer drop-off pins, driving distances, and delivery charges appear here automatically.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-white/[0.06]">
            {orders.map((order) => (
              <div
                key={order.orderRef}
                className="p-4 sm:p-5 flex flex-col md:flex-row md:items-center md:justify-between gap-3"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => onOpenOrder(order.orderRef)}
                      className="font-mono font-semibold text-[#F5C16C] hover:underline tabular-nums"
                    >
                      {order.orderRef}
                    </button>
                    <span className="text-neutral-500">·</span>
                    <span className="text-white font-medium">
                      {order.customer.name}
                    </span>
                    <span className="text-neutral-500">·</span>
                    <span
                      className={`inline-flex items-center gap-1.5 font-medium ${orderStatusTone(order.status)}`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${orderStatusDot(order.status)}`}
                      />
                      {order.status}
                    </span>
                  </div>
                  <p className="text-xs text-neutral-300 leading-relaxed">
                    {order.delivery.address}
                  </p>
                  <p className="text-[11px] text-neutral-500 tabular-nums">
                    {order.delivery.distanceKm.toFixed(1)} km driving (billed{' '}
                    {order.delivery.billedKm} km) ·{' '}
                    {order.pricing.isFreeDelivery
                      ? 'Free delivery'
                      : formatINR(order.pricing.deliveryFee)}{' '}
                    · {formatDateTime(order.createdAt)}
                  </p>
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  <a
                    href={`https://maps.google.com/?q=${order.delivery.lat},${order.delivery.lng}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-xl bg-[#202020] border border-white/[0.08] text-xs font-medium text-neutral-200 hover:text-white hover:border-white/20"
                  >
                    Map pin
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
