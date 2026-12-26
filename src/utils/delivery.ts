import type { LatLngPoint } from '../types/menu';

export const FREE_DELIVERY_THRESHOLD = 200;
export const DELIVERY_FEE_PER_KM = 20;
export const MAX_DELIVERY_RADIUS_KM = 10;

export interface DeliveryPricingResult {
  distanceMeters: number;
  distanceKm: number;
  billedKm: number;
  deliveryFee: number;
  total: number;
  isFreeDelivery: boolean;
  amountForFreeDelivery: number;
  isOutOfArea: boolean;
  freeDeliveryThreshold: number;
  feePerKm: number;
  maxRadiusKm: number;
}

/**
 * Rounds driving distance UP to the next full kilometre.
 * Examples:
 * - 1.2 km -> 2 km
 * - 2.0 km -> 2 km
 * - 2.5 km -> 3 km
 */
export function roundUpDeliveryKm(distanceInKm: number): number {
  if (!Number.isFinite(distanceInKm) || distanceInKm <= 0) {
    return 0;
  }
  const normalized = Math.round(distanceInKm * 1e6) / 1e6;
  return Math.ceil(normalized);
}

/**
 * Exact delivery fee formula:
 * deliveryFee = subtotal >= 200 ? 0 : Math.ceil(distanceInKm) * 20
 */
export function calculateDeliveryFee(
  subtotal: number,
  distanceInKm: number
): number {
  if (subtotal >= FREE_DELIVERY_THRESHOLD) {
    return 0;
  }
  return roundUpDeliveryKm(distanceInKm) * DELIVERY_FEE_PER_KM;
}

export function calculateDeliveryPricing(
  subtotal: number,
  distanceMeters: number,
  maxRadiusKm: number = MAX_DELIVERY_RADIUS_KM,
  freeDeliveryThreshold: number = FREE_DELIVERY_THRESHOLD,
  feePerKm: number = DELIVERY_FEE_PER_KM
): DeliveryPricingResult {
  const safeSubtotal = Math.max(0, Math.round(subtotal));
  const safeMeters = Math.max(0, Math.round(distanceMeters));
  const distanceKm = Math.round((safeMeters / 1000) * 100) / 100;
  const billedKm = roundUpDeliveryKm(safeMeters / 1000);
  const isFreeDelivery = safeSubtotal >= freeDeliveryThreshold;
  const deliveryFee = isFreeDelivery ? 0 : billedKm * feePerKm;
  const total = safeSubtotal + deliveryFee;
  const amountForFreeDelivery = Math.max(
    0,
    freeDeliveryThreshold - safeSubtotal
  );
  const isOutOfArea = safeMeters / 1000 > maxRadiusKm;

  return {
    distanceMeters: safeMeters,
    distanceKm,
    billedKm,
    deliveryFee,
    total,
    isFreeDelivery,
    amountForFreeDelivery,
    isOutOfArea,
    freeDeliveryThreshold,
    feePerKm,
    maxRadiusKm,
  };
}

export function formatDistanceKm(distanceKm: number): string {
  if (!Number.isFinite(distanceKm) || distanceKm < 0) {
    return '0 km';
  }
  return `${Number(distanceKm.toFixed(1))} km`;
}

export function formatDurationMinutes(durationSeconds: number): string {
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    return '';
  }
  const mins = Math.max(1, Math.round(durationSeconds / 60));
  return `~${mins} min drive`;
}

export function formatCoordinates(lat: number, lng: number): string {
  return `${lat.toFixed(6)}, ${lng.toFixed(6)}`;
}

export function isValidLatLng(lat: unknown, lng: unknown): boolean {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

/**
 * Decodes a Google encoded polyline string into LatLng points for rendering on the map.
 */
export function decodePolyline(encoded: string): LatLngPoint[] {
  const points: LatLngPoint[] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;

  while (index < encoded.length) {
    let shift = 0;
    let result = 0;
    let byte: number;

    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index <= encoded.length);

    const deltaLat = result & 1 ? ~(result >> 1) : result >> 1;
    lat += deltaLat;

    shift = 0;
    result = 0;

    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index <= encoded.length);

    const deltaLng = result & 1 ? ~(result >> 1) : result >> 1;
    lng += deltaLng;

    points.push({ lat: lat * 1e-5, lng: lng * 1e-5 });
  }

  return points;
}

export function parseRouteDurationSeconds(rawDuration: unknown): number {
  if (typeof rawDuration !== 'string') {
    return 0;
  }
  const match = /^(\d+(?:\.\d+)?)s$/.exec(rawDuration.trim());
  if (!match) {
    return 0;
  }
  return Math.round(Number(match[1]));
}

export function sanitizeIndianPhone(input: string): string {
  return input.replace(/[^\d+]/g, '').trim();
}

export function isValidCustomerPhone(input: string): boolean {
  const digits = input.replace(/[^\d]/g, '');
  return digits.length >= 10 && digits.length <= 15;
}
