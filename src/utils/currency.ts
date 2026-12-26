import { restaurantConfig } from '../data/restaurant';

export function formatCurrency(amount: number): string {
  const rounded = Math.round((amount + Number.EPSILON) * 100) / 100;
  const hasDecimals = Math.abs(rounded - Math.round(rounded)) > 0.001;
  const formatted = new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: hasDecimals ? 2 : 0,
    maximumFractionDigits: 2,
  }).format(rounded);
  return `${restaurantConfig.currencySymbol}${formatted}`;
}

