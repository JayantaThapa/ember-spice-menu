import crypto from 'node:crypto';
import type {
  ActivityLogEntry,
  AdminMenuItem,
  CustomerDetail,
  CustomerSummary,
  DashboardDatePoint,
  DashboardOverview,
  MenuCategoryRecord,
  NotificationRecord,
  PaymentLedgerDisplayStatus,
  PaymentLedgerEntry,
  PopularDishStat,
  RestaurantSettings,
} from '../src/types/admin.ts';
import type {
  MenuItem,
  MenuItemAvailability,
  RestaurantConfig,
  ValidatedOrder,
} from '../src/types/menu.ts';
import { isPaymentVerified, roundCurrency } from '../src/utils/payment.ts';
import { getDb, runInTransaction } from './db.ts';
import { broadcastAdminEvent } from './events.ts';
import { listAllOrders } from './orderStore.ts';

interface SettingsRow {
  restaurant_name: string;
  subtitle: string;
  logo_url: string | null;
  hero_image: string;
  restaurant_address: string;
  display_phone: string;
  whatsapp_phone: string;
  opening_hours: string;
  is_open: number;
  currency: string;
  currency_symbol: string;
  delivery_radius_km: number;
  delivery_fee_per_km: number;
  free_delivery_threshold: number;
  updated_at: string;
}

interface MenuItemRow {
  id: string;
  name: string;
  description: string;
  price: number;
  category_name: string;
  image: string;
  is_veg: number;
  is_bestseller: number;
  availability: MenuItemAvailability;
  created_at: string;
  updated_at: string;
}

function rowToSettings(row: SettingsRow): RestaurantSettings {
  return {
    restaurantName: row.restaurant_name,
    subtitle: row.subtitle,
    logoUrl: row.logo_url,
    heroImage: row.hero_image,
    restaurantAddress: row.restaurant_address,
    displayPhone: row.display_phone,
    whatsappPhone: row.whatsapp_phone,
    openingHours: row.opening_hours,
    isOpen: row.is_open === 1,
    currency: row.currency,
    currencySymbol: row.currency_symbol,
    deliveryRadiusKm: row.delivery_radius_km,
    deliveryFeePerKm: row.delivery_fee_per_km,
    freeDeliveryThreshold: row.free_delivery_threshold,
    updatedAt: row.updated_at,
  };
}

function rowToMenuItem(row: MenuItemRow): AdminMenuItem {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    price: row.price,
    category: row.category_name,
    image: row.image,
    isVeg: row.is_veg === 1,
    isBestseller: row.is_bestseller === 1,
    availability: row.availability,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function getRestaurantSettings(): RestaurantSettings {
  const row = getDb()
    .prepare(`SELECT * FROM restaurant_settings WHERE id = 1`)
    .get() as unknown as SettingsRow;
  return rowToSettings(row);
}

export function toPublicRestaurantConfig(settings: RestaurantSettings): RestaurantConfig {
  return {
    restaurantName: settings.restaurantName,
    subtitle: settings.subtitle,
    restaurantPhone: settings.whatsappPhone,
    displayPhone: settings.displayPhone,
    restaurantAddress: settings.restaurantAddress,
    openingHours: settings.openingHours,
    currency: settings.currency,
    currencySymbol: settings.currencySymbol,
    heroImage: settings.heroImage,
    logoUrl: settings.logoUrl,
    isOpen: settings.isOpen,
    delivery: {
      freeDeliveryThreshold: settings.freeDeliveryThreshold,
      feePerKm: settings.deliveryFeePerKm,
      maxRadiusKm: settings.deliveryRadiusKm,
    },
  };
}

export function updateRestaurantSettings(
  patch: Partial<{
    restaurantName: string;
    subtitle: string;
    logoUrl: string | null;
    heroImage: string;
    restaurantAddress: string;
    displayPhone: string;
    whatsappPhone: string;
    openingHours: string;
    isOpen: boolean;
    deliveryRadiusKm: number;
    deliveryFeePerKm: number;
    freeDeliveryThreshold: number;
  }>
): RestaurantSettings {
  const current = getRestaurantSettings();
  const next: RestaurantSettings = {
    restaurantName: patch.restaurantName?.trim() || current.restaurantName,
    subtitle: patch.subtitle?.trim() ?? current.subtitle,
    logoUrl: patch.logoUrl === undefined ? current.logoUrl : patch.logoUrl,
    heroImage: patch.heroImage?.trim() || current.heroImage,
    restaurantAddress: patch.restaurantAddress?.trim() || current.restaurantAddress,
    displayPhone: patch.displayPhone?.trim() || current.displayPhone,
    whatsappPhone: patch.whatsappPhone?.replace(/[^\d]/g, '') || current.whatsappPhone,
    openingHours: patch.openingHours?.trim() || current.openingHours,
    isOpen: patch.isOpen === undefined ? current.isOpen : patch.isOpen,
    currency: current.currency,
    currencySymbol: current.currencySymbol,
    deliveryRadiusKm:
      patch.deliveryRadiusKm !== undefined ? patch.deliveryRadiusKm : current.deliveryRadiusKm,
    deliveryFeePerKm:
      patch.deliveryFeePerKm !== undefined ? patch.deliveryFeePerKm : current.deliveryFeePerKm,
    freeDeliveryThreshold:
      patch.freeDeliveryThreshold !== undefined
        ? patch.freeDeliveryThreshold
        : current.freeDeliveryThreshold,
    updatedAt: new Date().toISOString(),
  };

  getDb()
    .prepare(`
      UPDATE restaurant_settings
      SET restaurant_name = ?, subtitle = ?, logo_url = ?, hero_image = ?,
          restaurant_address = ?, display_phone = ?, whatsapp_phone = ?, opening_hours = ?,
          is_open = ?, delivery_radius_km = ?, delivery_fee_per_km = ?, free_delivery_threshold = ?,
          updated_at = ?
      WHERE id = 1
    `)
    .run(
      next.restaurantName,
      next.subtitle,
      next.logoUrl,
      next.heroImage,
      next.restaurantAddress,
      next.displayPhone,
      next.whatsappPhone,
      next.openingHours,
      next.isOpen ? 1 : 0,
      next.deliveryRadiusKm,
      next.deliveryFeePerKm,
      next.freeDeliveryThreshold,
      next.updatedAt
    );

  broadcastAdminEvent('settings:updated', { updatedAt: next.updatedAt });
  return next;
}

export function listMenuCategories(): MenuCategoryRecord[] {
  const rows = getDb()
    .prepare(`
      SELECT c.id, c.name, c.sort_order,
             COUNT(m.id) AS item_count
      FROM menu_categories c
      LEFT JOIN menu_items m ON LOWER(m.category_name) = LOWER(c.name)
      GROUP BY c.id, c.name, c.sort_order
      ORDER BY c.sort_order ASC, c.name ASC
    `)
    .all() as unknown as Array<{
    id: string;
    name: string;
    sort_order: number;
    item_count: number;
  }>;

  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    sortOrder: r.sort_order,
    itemCount: r.item_count,
  }));
}

export function createMenuCategory(name: string): MenuCategoryRecord {
  const trimmed = name.trim();
  const slug = trimmed
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  const id = slug || `cat-${crypto.randomBytes(3).toString('hex')}`;
  const now = new Date().toISOString();
  const maxRow = getDb()
    .prepare(`SELECT COALESCE(MAX(sort_order), -1) AS max_order FROM menu_categories`)
    .get() as { max_order: number };

  getDb()
    .prepare(`
      INSERT INTO menu_categories (id, name, sort_order, created_at)
      VALUES (?, ?, ?, ?)
    `)
    .run(id, trimmed, maxRow.max_order + 1, now);

  broadcastAdminEvent('menu:updated', { category: trimmed });
  return { id, name: trimmed, sortOrder: maxRow.max_order + 1, itemCount: 0 };
}

export function deleteMenuCategory(categoryId: string): { deletedName: string } | { error: string } {
  const db = getDb();
  const cat = db
    .prepare(`SELECT id, name FROM menu_categories WHERE id = ?`)
    .get(categoryId) as { id: string; name: string } | undefined;
  if (!cat) return { error: 'Category not found.' };

  const countRow = db
    .prepare(`SELECT COUNT(*) AS count FROM menu_items WHERE LOWER(category_name) = LOWER(?)`)
    .get(cat.name) as { count: number };
  if (countRow.count > 0) {
    return {
      error: `Move or delete the ${countRow.count} dish(es) in "${cat.name}" before removing this category.`,
    };
  }

  db.prepare(`DELETE FROM menu_categories WHERE id = ?`).run(categoryId);
  broadcastAdminEvent('menu:updated', { deletedCategory: cat.name });
  return { deletedName: cat.name };
}

export function listAllMenuItems(): AdminMenuItem[] {
  const rows = getDb()
    .prepare(`SELECT * FROM menu_items ORDER BY category_name ASC, name ASC`)
    .all() as unknown as MenuItemRow[];
  return rows.map(rowToMenuItem);
}

export function listPublicMenuItems(): MenuItem[] {
  // Show available & sold_out dishes on storefront (unavailable dishes are hidden)
  const rows = getDb()
    .prepare(`SELECT * FROM menu_items WHERE availability != 'unavailable' ORDER BY is_bestseller DESC, name ASC`)
    .all() as unknown as MenuItemRow[];
  return rows.map(rowToMenuItem);
}

export function getMenuItemById(id: string): AdminMenuItem | null {
  const row = getDb()
    .prepare(`SELECT * FROM menu_items WHERE id = ?`)
    .get(id) as MenuItemRow | undefined;
  return row ? rowToMenuItem(row) : null;
}

export function createMenuItem(input: {
  name: string;
  description: string;
  price: number;
  category: string;
  image: string;
  isVeg: boolean;
  isBestseller: boolean;
  availability: MenuItemAvailability;
}): AdminMenuItem {
  const now = new Date().toISOString();
  const baseSlug = input.name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);
  const id = `${baseSlug || 'dish'}-${crypto.randomBytes(3).toString('hex')}`;

  runInTransaction((db) => {
    // Ensure category exists
    const existingCat = db
      .prepare(`SELECT name FROM menu_categories WHERE LOWER(name) = LOWER(?)`)
      .get(input.category.trim()) as { name: string } | undefined;
    const categoryName = existingCat ? existingCat.name : input.category.trim();
    if (!existingCat) {
      const catId = categoryName.toLowerCase().replace(/[^a-z0-9]+/g, '-') || `cat-${crypto.randomBytes(2).toString('hex')}`;
      const maxRow = db
        .prepare(`SELECT COALESCE(MAX(sort_order), -1) AS max_order FROM menu_categories`)
        .get() as { max_order: number };
      db.prepare(`INSERT OR IGNORE INTO menu_categories (id, name, sort_order, created_at) VALUES (?, ?, ?, ?)`).run(
        catId,
        categoryName,
        maxRow.max_order + 1,
        now
      );
    }

    db.prepare(`
      INSERT INTO menu_items (
        id, name, description, price, category_name, image,
        is_veg, is_bestseller, availability, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      input.name.trim(),
      input.description.trim(),
      roundCurrency(input.price),
      categoryName,
      input.image.trim(),
      input.isVeg ? 1 : 0,
      input.isBestseller ? 1 : 0,
      input.availability,
      now,
      now
    );
  });

  broadcastAdminEvent('menu:updated', { itemId: id });
  return getMenuItemById(id)!;
}

export function updateMenuItem(
  id: string,
  patch: Partial<{
    name: string;
    description: string;
    price: number;
    category: string;
    image: string;
    isVeg: boolean;
    isBestseller: boolean;
    availability: MenuItemAvailability;
  }>
): { item: AdminMenuItem; previousPrice: number } | null {
  const existing = getMenuItemById(id);
  if (!existing) return null;

  const now = new Date().toISOString();
  const nextName = patch.name !== undefined ? patch.name.trim() : existing.name;
  const nextDesc = patch.description !== undefined ? patch.description.trim() : existing.description;
  const nextPrice = patch.price !== undefined ? roundCurrency(patch.price) : existing.price;
  const nextCat = patch.category !== undefined ? patch.category.trim() : existing.category;
  const nextImg = patch.image !== undefined ? patch.image.trim() : existing.image;
  const nextVeg = patch.isVeg !== undefined ? patch.isVeg : existing.isVeg;
  const nextBest = patch.isBestseller !== undefined ? patch.isBestseller : existing.isBestseller;
  const nextAvail = patch.availability !== undefined ? patch.availability : existing.availability;

  getDb()
    .prepare(`
      UPDATE menu_items
      SET name = ?, description = ?, price = ?, category_name = ?, image = ?,
          is_veg = ?, is_bestseller = ?, availability = ?, updated_at = ?
      WHERE id = ?
    `)
    .run(
      nextName,
      nextDesc,
      nextPrice,
      nextCat,
      nextImg,
      nextVeg ? 1 : 0,
      nextBest ? 1 : 0,
      nextAvail,
      now,
      id
    );

  broadcastAdminEvent('menu:updated', { itemId: id });
  return { item: getMenuItemById(id)!, previousPrice: existing.price };
}

export function deleteMenuItem(id: string): AdminMenuItem | null {
  const existing = getMenuItemById(id);
  if (!existing) return null;
  getDb().prepare(`DELETE FROM menu_items WHERE id = ?`).run(id);
  broadcastAdminEvent('menu:updated', { deletedItemId: id });
  return existing;
}

function toLocalDateKey(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function computeDashboardOverview(params: {
  preset?: string;
  from?: string;
  to?: string;
}): DashboardOverview {
  const orders = listAllOrders();
  const todayKey = toLocalDateKey(new Date().toISOString());

  let preset: 'today' | '7d' | '30d' | 'custom' = '7d';
  if (params.preset === 'today' || params.preset === '7d' || params.preset === '30d' || params.preset === 'custom') {
    preset = params.preset;
  }

  let fromKey = todayKey;
  let toKey = todayKey;
  const now = new Date();
  if (preset === 'today') {
    fromKey = todayKey;
    toKey = todayKey;
  } else if (preset === '7d') {
    const start = new Date(now);
    start.setDate(start.getDate() - 6);
    fromKey = toLocalDateKey(start.toISOString());
    toKey = todayKey;
  } else if (preset === '30d') {
    const start = new Date(now);
    start.setDate(start.getDate() - 29);
    fromKey = toLocalDateKey(start.toISOString());
    toKey = todayKey;
  } else if (params.from && params.to) {
    fromKey = params.from.slice(0, 10);
    toKey = params.to.slice(0, 10);
  }

  const isRevenueOrder = (o: ValidatedOrder) =>
    o.status !== 'Cancelled' && o.status !== 'Payment failed' && isPaymentVerified(o.payment.status);

  const todayOrders = orders.filter((o) => toLocalDateKey(o.createdAt) === todayKey);
  const todayRevenue = roundCurrency(
    todayOrders.filter(isRevenueOrder).reduce((sum, o) => sum + o.pricing.total, 0)
  );

  const rangedOrders = orders.filter((o) => {
    const key = toLocalDateKey(o.createdAt);
    return key >= fromKey && key <= toKey;
  });

  const revenueOrders = rangedOrders.filter(isRevenueOrder);
  const revenue = roundCurrency(revenueOrders.reduce((sum, o) => sum + o.pricing.total, 0));
  const pendingOrders = rangedOrders.filter(
    (o) =>
      o.status === 'Awaiting payment' ||
      o.status === 'Payment pending verification' ||
      o.status === 'Confirmed' ||
      o.status === 'Preparing' ||
      o.status === 'Ready for pickup' ||
      o.status === 'Out for delivery'
  ).length;
  const completedOrders = rangedOrders.filter((o) => o.status === 'Delivered').length;
  const cancelledOrders = rangedOrders.filter(
    (o) => o.status === 'Cancelled' || o.status === 'Payment failed'
  ).length;
  const averageOrderValue =
    revenueOrders.length > 0 ? roundCurrency(revenue / revenueOrders.length) : 0;

  // Build 7-day rolling revenue chart from actual SQLite orders
  const weeklyRevenue: DashboardDatePoint[] = [];
  for (let offset = 6; offset >= 0; offset--) {
    const d = new Date(now);
    d.setDate(d.getDate() - offset);
    const key = toLocalDateKey(d.toISOString());
    const label = d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric' });
    const dayOrders = orders.filter((o) => toLocalDateKey(o.createdAt) === key);
    weeklyRevenue.push({
      date: key,
      label,
      revenue: roundCurrency(dayOrders.filter(isRevenueOrder).reduce((s, o) => s + o.pricing.total, 0)),
      orderCount: dayOrders.length,
    });
  }

  // Popular dishes from ranged non-cancelled orders
  const dishMap = new Map<string, PopularDishStat>();
  const itemCategories = new Map<string, string>(
    listAllMenuItems().map((item) => [item.id, item.category])
  );
  for (const order of rangedOrders) {
    if (order.status === 'Cancelled' || order.status === 'Payment failed') continue;
    for (const item of order.items) {
      const existing = dishMap.get(item.id) ?? {
        id: item.id,
        name: item.name,
        category: itemCategories.get(item.id) ?? 'Menu',
        quantitySold: 0,
        revenue: 0,
      };
      existing.quantitySold += item.quantity;
      existing.revenue = roundCurrency(existing.revenue + item.lineTotal);
      dishMap.set(item.id, existing);
    }
  }
  const popularDishes = [...dishMap.values()]
    .sort((a, b) => b.quantitySold - a.quantitySold || b.revenue - a.revenue)
    .slice(0, 6);

  return {
    range: { preset, from: fromKey, to: toKey },
    kpis: {
      revenue,
      todayRevenue,
      orderCount: rangedOrders.length,
      todayOrderCount: todayOrders.length,
      pendingOrders,
      completedOrders,
      cancelledOrders,
      averageOrderValue,
    },
    weeklyRevenue,
    recentOrders: orders.slice(0, 8),
    popularDishes,
  };
}

export function buildPaymentsLedger(): PaymentLedgerEntry[] {
  const orders = listAllOrders();
  return orders.map((o) => {
    const isCod = o.payment.method === 'COD';
    let displayStatus: PaymentLedgerDisplayStatus;
    if (o.payment.status === 'FAILED') {
      displayStatus = 'Payment failed';
    } else if (o.payment.status === 'CANCELLED' || o.status === 'Cancelled') {
      displayStatus = 'Cancelled';
    } else if (isCod) {
      if (o.payment.cod.cashCollectionStatus === 'COLLECTED') {
        displayStatus = 'Cash collected';
      } else if (o.payment.status === 'ADVANCE_VERIFIED') {
        displayStatus = o.status === 'Delivered' ? 'Cash pending' : 'Advance verified';
      } else {
        displayStatus = 'Advance pending';
      }
    } else {
      displayStatus = o.payment.status === 'VERIFIED' ? 'Paid online' : 'Payment pending';
    }

    return {
      orderRef: o.orderRef,
      createdAt: o.createdAt,
      customerName: o.customer.name,
      customerPhone: o.customer.phone,
      paymentMethod: o.payment.method,
      totalAmount: o.pricing.total,
      requiredAdvance: isCod ? o.payment.cod.advanceAmount : 0,
      verifiedAmountReceived: o.payment.amountReceived,
      remainingCodBalance: isCod ? o.payment.cod.cashCollectionAmount : 0,
      transactionReference: o.payment.paymentReference,
      transactionId: o.payment.transactionId,
      paymentStatus: o.payment.status,
      cashCollectionStatus: o.payment.cod.cashCollectionStatus,
      orderStatus: o.status,
      displayStatus,
      collectedByName: o.payment.cod.collectedByName ?? null,
      collectedAt: o.payment.cod.collectedAt ?? null,
    };
  });
}

export function listCustomersDirectory(): CustomerSummary[] {
  const db = getDb();
  const customers = db
    .prepare(`SELECT id, name, phone_display FROM customers ORDER BY updated_at DESC`)
    .all() as unknown as Array<{ id: string; name: string; phone_display: string }>;

  const orders = listAllOrders();
  const ordersByPhone = new Map<string, ValidatedOrder[]>();
  for (const order of orders) {
    const key = order.customer.phone.replace(/[^\d]/g, '').slice(-10);
    const list = ordersByPhone.get(key) ?? [];
    list.push(order);
    ordersByPhone.set(key, list);
  }

  return customers
    .map((c) => {
      const key = c.phone_display.replace(/[^\d]/g, '').slice(-10);
      const custOrders = ordersByPhone.get(key) ?? [];
      const totalSpending = roundCurrency(
        custOrders
          .filter((o) => o.status !== 'Cancelled' && o.status !== 'Payment failed')
          .reduce((s, o) => s + o.pricing.total, 0)
      );
      const latest = custOrders[0];
      return {
        id: c.id,
        name: latest?.customer.name ?? c.name,
        phone: latest?.customer.phone ?? c.phone_display,
        orderCount: custOrders.length,
        totalSpending,
        mostRecentOrderAt: latest?.createdAt ?? '',
        mostRecentOrderRef: latest?.orderRef ?? '',
      };
    })
    .filter((c) => c.orderCount > 0)
    .sort((a, b) => b.mostRecentOrderAt.localeCompare(a.mostRecentOrderAt));
}

export function getCustomerDetailById(customerId: string): CustomerDetail | null {
  const db = getDb();
  const cust = db
    .prepare(`SELECT id, name, phone_display, phone_normalized FROM customers WHERE id = ?`)
    .get(customerId) as { id: string; name: string; phone_display: string; phone_normalized: string } | undefined;
  if (!cust) return null;

  const orders = listAllOrders().filter(
    (o) => o.customer.phone.replace(/[^\d]/g, '').slice(-10) === cust.phone_normalized
  );
  const totalSpending = roundCurrency(
    orders
      .filter((o) => o.status !== 'Cancelled' && o.status !== 'Payment failed')
      .reduce((s, o) => s + o.pricing.total, 0)
  );
  const latest = orders[0];

  return {
    id: cust.id,
    name: latest?.customer.name ?? cust.name,
    phone: latest?.customer.phone ?? cust.phone_display,
    orderCount: orders.length,
    totalSpending,
    mostRecentOrderAt: latest?.createdAt ?? '',
    mostRecentOrderRef: latest?.orderRef ?? '',
    orders,
  };
}

export function listNotifications(limit = 50): NotificationRecord[] {
  const rows = getDb()
    .prepare(`SELECT * FROM notifications ORDER BY created_at DESC LIMIT ?`)
    .all(limit) as unknown as Array<{
    id: string;
    type: NotificationRecord['type'];
    title: string;
    message: string;
    order_ref: string | null;
    is_read: number;
    created_at: string;
  }>;

  return rows.map((r) => ({
    id: r.id,
    type: r.type,
    title: r.title,
    message: r.message,
    orderRef: r.order_ref,
    isRead: r.is_read === 1,
    createdAt: r.created_at,
  }));
}

export function markNotificationRead(id: string): void {
  getDb().prepare(`UPDATE notifications SET is_read = 1 WHERE id = ?`).run(id);
}

export function markAllNotificationsRead(): void {
  getDb().prepare(`UPDATE notifications SET is_read = 1`).run();
}

export function listActivityLogs(limit = 150): ActivityLogEntry[] {
  const rows = getDb()
    .prepare(`SELECT * FROM admin_activity_logs ORDER BY created_at DESC LIMIT ?`)
    .all(limit) as unknown as Array<{
    id: string;
    admin_id: string | null;
    admin_name: string;
    admin_role: string;
    action: string;
    entity_type: string;
    entity_id: string;
    summary: string;
    created_at: string;
  }>;

  return rows.map((r) => ({
    id: r.id,
    adminId: r.admin_id,
    adminName: r.admin_name,
    adminRole: r.admin_role,
    action: r.action,
    entityType: r.entity_type,
    entityId: r.entity_id,
    summary: r.summary,
    createdAt: r.created_at,
  }));
}
