import React, { useEffect, useRef, useState } from 'react';
import { Trash2, Upload } from 'lucide-react';
import type { RestaurantSettings } from '../../types/admin';
import { adminApi, AdminApiError, fileToDataUrl } from './adminApi';

interface SettingsViewProps {
  token: string;
  isOwner: boolean;
  settings: RestaurantSettings | null;
  onRefresh: () => Promise<void>;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  token,
  isOwner,
  settings,
  onRefresh,
}) => {
  const [restaurantName, setRestaurantName] = useState('');
  const [subtitle, setSubtitle] = useState('');
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [restaurantAddress, setRestaurantAddress] = useState('');
  const [displayPhone, setDisplayPhone] = useState('');
  const [whatsappPhone, setWhatsappPhone] = useState('');
  const [openingHours, setOpeningHours] = useState('');
  const [isOpen, setIsOpen] = useState(true);
  const [deliveryRadiusKm, setDeliveryRadiusKm] = useState('10');
  const [deliveryFeePerKm, setDeliveryFeePerKm] = useState('20');
  const [freeDeliveryThreshold, setFreeDeliveryThreshold] = useState('200');

  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [confirmCloseModal, setConfirmCloseModal] = useState(false);
  const logoInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!settings) return;
    setRestaurantName(settings.restaurantName);
    setSubtitle(settings.subtitle);
    setLogoUrl(settings.logoUrl);
    setRestaurantAddress(settings.restaurantAddress);
    setDisplayPhone(settings.displayPhone);
    setWhatsappPhone(settings.whatsappPhone);
    setOpeningHours(settings.openingHours);
    setIsOpen(settings.isOpen);
    setDeliveryRadiusKm(String(settings.deliveryRadiusKm));
    setDeliveryFeePerKm(String(settings.deliveryFeePerKm));
    setFreeDeliveryThreshold(String(settings.freeDeliveryThreshold));
  }, [settings]);

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    if (file.size > 3 * 1024 * 1024) {
      setError('Logo must be 3 MB or smaller (JPEG, PNG, or WebP).');
      e.target.value = '';
      return;
    }
    setUploadingLogo(true);
    try {
      const dataUrl = await fileToDataUrl(file);
      const uploaded = await adminApi.uploadImage(token, dataUrl);
      setLogoUrl(uploaded.url);
    } catch (err) {
      setError(
        err instanceof AdminApiError ? err.message : 'Logo upload failed.'
      );
    } finally {
      setUploadingLogo(false);
      e.target.value = '';
    }
  };

  const handleToggleOpenStatus = () => {
    if (!isOwner) return;
    if (isOpen) {
      setConfirmCloseModal(true);
    } else {
      setIsOpen(true);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOwner) return;
    setError(null);
    setSuccess(null);

    const radius = Number(deliveryRadiusKm);
    const fee = Number(deliveryFeePerKm);
    const threshold = Number(freeDeliveryThreshold);
    if (!Number.isFinite(radius) || radius <= 0 || radius > 100) {
      setError('Delivery radius must be between 1 and 100 km.');
      return;
    }
    if (!Number.isFinite(fee) || fee < 0) {
      setError('Fee per km must be 0 or greater.');
      return;
    }
    if (!Number.isFinite(threshold) || threshold < 0) {
      setError('Free delivery threshold must be 0 or greater.');
      return;
    }

    setSaving(true);
    try {
      await adminApi.updateSettings(token, {
        restaurantName: restaurantName.trim(),
        subtitle: subtitle.trim(),
        logoUrl,
        restaurantAddress: restaurantAddress.trim(),
        displayPhone: displayPhone.trim(),
        whatsappPhone: whatsappPhone.trim(),
        openingHours: openingHours.trim(),
        isOpen,
        deliveryRadiusKm: radius,
        deliveryFeePerKm: fee,
        freeDeliveryThreshold: threshold,
      });
      await onRefresh();
      setSuccess(
        'Restaurant settings updated and synced live to the customer website.'
      );
    } catch (err) {
      setError(
        err instanceof AdminApiError
          ? err.message
          : 'Could not save restaurant settings.'
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <h1 className="font-['Playfair_Display'] text-2xl sm:text-3xl font-semibold text-white">
          Restaurant Settings
        </h1>
        <p className="text-sm text-neutral-400 mt-1">
          Brand identity, pickup address, contact numbers, hours, and live ordering toggle.
        </p>
      </div>

      {!isOwner && (
        <div className="rounded-xl border border-white/[0.08] bg-[#141414] px-4 py-3 text-xs text-neutral-400">
          Read-only for Staff accounts. Only an Owner can modify restaurant settings.
        </div>
      )}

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

      <form
        onSubmit={handleSubmit}
        className="bg-[#141414] border border-white/[0.08] rounded-2xl p-5 sm:p-6 space-y-6"
      >
        {/* Live Ordering Status */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-5 border-b border-white/[0.08]">
          <div>
            <p className="text-sm font-semibold text-white">
              Online Ordering Status
            </p>
            <p className="text-xs text-neutral-400 mt-0.5">
              When closed, the customer menu displays a closed banner and the server rejects new checkout orders.
            </p>
          </div>
          <button
            type="button"
            disabled={!isOwner}
            onClick={handleToggleOpenStatus}
            className={`min-h-[42px] px-4 rounded-xl text-xs font-semibold border transition-colors shrink-0 disabled:opacity-60 ${
              isOpen
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/25'
                : 'bg-rose-500/15 border-rose-500/40 text-rose-300 hover:bg-rose-500/25'
            }`}
          >
            {isOpen ? 'Open · Accepting orders' : 'Closed · Orders paused'}
          </button>
        </div>

        {/* Brand Logo */}
        <div className="flex items-center gap-4">
          <div className="w-16 h-16 rounded-xl bg-[#0B0B0B] border border-white/[0.08] overflow-hidden shrink-0 flex items-center justify-center text-[11px] text-neutral-500">
            {logoUrl ? (
              <img
                src={logoUrl}
                alt="Restaurant logo"
                className="w-full h-full object-cover"
              />
            ) : (
              'No logo'
            )}
          </div>
          <div className="space-y-1.5">
            <input
              ref={logoInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="hidden"
              onChange={(e) => void handleLogoUpload(e)}
            />
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={!isOwner || uploadingLogo}
                onClick={() => logoInputRef.current?.click()}
                className="inline-flex items-center gap-2 min-h-[38px] px-3 rounded-xl bg-[#202020] border border-white/[0.08] text-xs font-medium text-white disabled:opacity-50"
              >
                <Upload className="w-3.5 h-3.5 text-[#E59B3B]" />
                {uploadingLogo ? 'Uploading…' : 'Upload logo'}
              </button>
              {isOwner && logoUrl && (
                <button
                  type="button"
                  onClick={() => setLogoUrl(null)}
                  className="inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-xl border border-white/[0.08] text-xs text-neutral-400 hover:text-rose-400"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Remove
                </button>
              )}
            </div>
            <p className="text-[11px] text-neutral-500">
              JPEG, PNG, or WebP · Max 3 MB.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field
            label="Restaurant name"
            value={restaurantName}
            disabled={!isOwner}
            onChange={setRestaurantName}
          />
          <Field
            label="Subtitle / tagline"
            value={subtitle}
            disabled={!isOwner}
            onChange={setSubtitle}
          />
        </div>

        <Field
          label="Pickup & contact address"
          value={restaurantAddress}
          disabled={!isOwner}
          onChange={setRestaurantAddress}
        />

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field
            label="Display phone"
            value={displayPhone}
            disabled={!isOwner}
            onChange={setDisplayPhone}
            placeholder="+91 98765 43210"
          />
          <Field
            label="WhatsApp number (digits only)"
            value={whatsappPhone}
            disabled={!isOwner}
            onChange={setWhatsappPhone}
            placeholder="919876543210"
          />
        </div>

        <Field
          label="Opening hours"
          value={openingHours}
          disabled={!isOwner}
          onChange={setOpeningHours}
          placeholder="12:00 PM – 11:00 PM daily"
        />

        <div className="border-t border-white/[0.08] pt-5 grid grid-cols-1 sm:grid-cols-3 gap-4">
          <Field
            label="Delivery radius (km)"
            value={deliveryRadiusKm}
            disabled={!isOwner}
            onChange={setDeliveryRadiusKm}
            type="number"
          />
          <Field
            label="Fee per km (₹)"
            value={deliveryFeePerKm}
            disabled={!isOwner}
            onChange={setDeliveryFeePerKm}
            type="number"
          />
          <Field
            label="Free delivery above (₹)"
            value={freeDeliveryThreshold}
            disabled={!isOwner}
            onChange={setFreeDeliveryThreshold}
            type="number"
          />
        </div>

        {isOwner && (
          <div className="pt-2">
            <button
              type="submit"
              disabled={saving || uploadingLogo}
              className="min-h-[46px] px-6 rounded-xl bg-[#E59B3B] hover:bg-[#F5C16C] disabled:opacity-50 text-sm font-semibold text-[#0B0B0B]"
            >
              {saving ? 'Saving settings…' : 'Save Settings'}
            </button>
          </div>
        )}
      </form>

      {confirmCloseModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="absolute inset-0 bg-black/75"
            onClick={() => setConfirmCloseModal(false)}
          />
          <div className="relative w-full max-w-sm bg-[#171717] border border-white/[0.1] rounded-2xl p-6 space-y-4">
            <h3 className="text-lg font-semibold text-white">
              Pause online ordering?
            </h3>
            <p className="text-xs text-neutral-400 leading-relaxed">
              Customers will see a closed banner on the menu and the server will block new order submissions until you reopen and save settings.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmCloseModal(false)}
                className="min-h-[40px] px-4 rounded-xl border border-white/[0.1] text-sm text-neutral-300"
              >
                Keep open
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsOpen(false);
                  setConfirmCloseModal(false);
                }}
                className="min-h-[40px] px-4 rounded-xl bg-rose-500 hover:bg-rose-400 text-sm font-semibold text-white"
              >
                Pause orders
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

const Field: React.FC<{
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  placeholder?: string;
  type?: string;
}> = ({ label, value, onChange, disabled, placeholder, type = 'text' }) => (
  <div>
    <label className="block text-xs font-medium text-neutral-300 mb-1.5">
      {label}
    </label>
    <input
      type={type}
      value={value}
      disabled={disabled}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
      className="w-full min-h-[44px] rounded-xl bg-[#0B0B0B] border border-white/[0.1] px-3.5 text-sm text-white placeholder:text-neutral-500 disabled:opacity-60 focus:outline-none focus:border-[#E59B3B]"
    />
  </div>
);
