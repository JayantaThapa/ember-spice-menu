import type {
  CashCollectionStatus,
  MenuItem,
  MenuItemAvailability,
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
  ValidatedOrder,
} from './menu.ts';

export type AdminRole = 'owner' | 'staff';

export interface AdminUser {
  id: string;
  email: string;
  name: string;
  role: AdminRole;
  isActive: boolean;
  createdAt: string;
  lastLoginAt: string | null;
}

export interface AuthBootstrapStatus {
  needsSetup: boolean;
  requiresBootstrapSecret: boolean;
}

export interface AdminLoginResponse {
  token: string;
  expiresAt: string;
  user: AdminUser;
}

export interface RestaurantSettings {
  restaurantName: string;
  subtitle: string;
  logoUrl: string | null;
  heroImage: string;
  restaurantAddress: string;
  displayPhone: string;
  whatsappPhone: string;
  openingHours: string;
  isOpen: boolean;
  currency: string;
  currencySymbol: string;
  deliveryRadiusKm: number;
  deliveryFeePerKm: number;
  freeDeliveryThreshold: number;
  updatedAt: string;
}

export interface MenuCategoryRecord {
  id: string;
  name: string;
  sortOrder: number;
  itemCount: number;
}

export interface AdminMenuItem extends MenuItem {
  availability: MenuItemAvailability;
  isBestseller: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface DashboardDatePoint {
  date: string;
  label: string;
  revenue: number;
  orderCount: number;
}

export interface PopularDishStat {
  id: string;
  name: string;
  category: string;
  quantitySold: number;
  revenue: number;
}

export interface DashboardOverview {
  range: {
    preset: 'today' | '7d' | '30d' | 'custom';
    from: string;
    to: string;
  };
  kpis: {
    revenue: number;
    todayRevenue: number;
    orderCount: number;
    todayOrderCount: number;
    pendingOrders: number;
    completedOrders: number;
    cancelledOrders: number;
    averageOrderValue: number;
  };
  weeklyRevenue: DashboardDatePoint[];
  recentOrders: ValidatedOrder[];
  popularDishes: PopularDishStat[];
}

export type PaymentLedgerDisplayStatus =
  | 'Advance pending'
  | 'Advance verified'
  | 'Cash pending'
  | 'Cash collected'
  | 'Paid online'
  | 'Payment pending'
  | 'Payment failed'
  | 'Cancelled';

export interface PaymentLedgerEntry {
  orderRef: string;
  createdAt: string;
  customerName: string;
  customerPhone: string;
  paymentMethod: PaymentMethod;
  totalAmount: number;
  requiredAdvance: number;
  verifiedAmountReceived: number;
  remainingCodBalance: number;
  transactionReference: string;
  transactionId: string | null;
  paymentStatus: PaymentStatus;
  cashCollectionStatus: CashCollectionStatus;
  orderStatus: OrderStatus;
  displayStatus: PaymentLedgerDisplayStatus;
  collectedByName: string | null;
  collectedAt: string | null;
}

export interface CustomerSummary {
  id: string;
  name: string;
  phone: string;
  orderCount: number;
  totalSpending: number;
  mostRecentOrderAt: string;
  mostRecentOrderRef: string;
}

export interface CustomerDetail extends CustomerSummary {
  orders: ValidatedOrder[];
}

export type NotificationType =
  | 'new_order'
  | 'payment_verified'
  | 'payment_failed'
  | 'cod_advance_received'
  | 'order_cancelled';

export interface NotificationRecord {
  id: string;
  type: NotificationType;
  title: string;
  message: string;
  orderRef: string | null;
  isRead: boolean;
  createdAt: string;
}

export interface ActivityLogEntry {
  id: string;
  adminId: string | null;
  adminName: string;
  adminRole: string;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  createdAt: string;
}
