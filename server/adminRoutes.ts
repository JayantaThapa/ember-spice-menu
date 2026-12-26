import crypto from 'node:crypto';
import type { Express, Request, Response } from 'express';
import type { AdminRole } from '../src/types/admin.ts';
import type { MenuItemAvailability, OrderStatus } from '../src/types/menu.ts';
import {
  type AuthenticatedAdminRequest,
  authenticateAdminLogin,
  createAdminUserAccount,
  createInitialOwnerAccount,
  getBootstrapStatus,
  isValidEmail,
  listAdminUsers,
  logAdminActivity,
  requireAdminAuth,
  requireOwnerRole,
  resolveSessionFromToken,
  revokeAdminSession,
  updateAdminUserAccount,
  verifyBootstrapSecret,
} from './auth.ts';
import {
  buildPaymentsLedger,
  computeDashboardOverview,
  createMenuCategory,
  createMenuItem,
  deleteMenuCategory,
  deleteMenuItem,
  getCustomerDetailById,
  getMenuItemById,
  getRestaurantSettings,
  listActivityLogs,
  listAllMenuItems,
  listCustomersDirectory,
  listMenuCategories,
  listNotifications,
  listPublicMenuItems,
  markAllNotificationsRead,
  markNotificationRead,
  toPublicRestaurantConfig,
  updateMenuItem,
  updateRestaurantSettings,
} from './catalogStore.ts';
import { registerSseClient, unregisterSseClient } from './events.ts';
import { getOrderRecordById, listAllOrders, updateOrderStatusByStaff } from './orderStore.ts';
import { resolveSafeUploadPath, saveUploadedImage } from './uploads.ts';

function isSafeImageRef(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/src/assets/images/') || trimmed.startsWith('/api/uploads/')) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function registerStorefrontAndAdminRoutes(app: Express): void {
  // Public storefront live data (menu items, categories, restaurant open/closed & delivery settings)
  app.get('/api/storefront', (_req: Request, res: Response) => {
    const settings = getRestaurantSettings();
    const categories = listMenuCategories().map((c) => c.name);
    const items = listPublicMenuItems();
    res.json({
      restaurant: toPublicRestaurantConfig(settings),
      categories,
      items,
    });
  });

  // Safe image upload serving (confined to data/uploads with nosniff)
  app.get('/api/uploads/:filename', (req: Request, res: Response) => {
    const rawName = req.params.filename;
    const filename = Array.isArray(rawName) ? rawName[0] : rawName ?? '';
    const resolved = resolveSafeUploadPath(filename);
    if (!resolved) {
      res.status(404).json({ error: 'Image not found.' });
      return;
    }
    res.setHeader('Content-Type', resolved.mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.sendFile(resolved.filePath);
  });

  // --- ADMIN AUTH ---
  app.get('/api/admin/auth/status', (_req: Request, res: Response) => {
    res.json(getBootstrapStatus());
  });

  app.post('/api/admin/auth/setup', (req: Request, res: Response) => {
    const status = getBootstrapStatus();
    if (!status.needsSetup) {
      res.status(409).json({
        error: 'Initial Owner account has already been created. Please sign in.',
      });
      return;
    }

    const body = (req.body ?? {}) as {
      name?: unknown;
      email?: unknown;
      password?: unknown;
      bootstrapSecret?: unknown;
    };

    const bootstrapSecret =
      typeof body.bootstrapSecret === 'string' ? body.bootstrapSecret : '';
    if (!verifyBootstrapSecret(bootstrapSecret)) {
      res.status(403).json({
        error: 'Invalid setup secret. Check ADMIN_BOOTSTRAP_SECRET on the server.',
      });
      return;
    }

    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    if (!name || name.length > 80) {
      res.status(400).json({ error: 'Please enter a valid owner name.' });
      return;
    }
    if (!isValidEmail(email)) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }
    if (password.length < 8 || password.length > 128) {
      res.status(400).json({ error: 'Password must be between 8 and 128 characters.' });
      return;
    }

    try {
      const session = createInitialOwnerAccount({ email, name, password });
      res.status(201).json(session);
    } catch (err) {
      if (err instanceof Error && err.message === 'SETUP_ALREADY_COMPLETED') {
        res.status(409).json({ error: 'Initial Owner account already exists.' });
        return;
      }
      res.status(500).json({ error: 'Unable to create Owner account.' });
    }
  });

  app.post('/api/admin/auth/login', (req: Request, res: Response) => {
    const body = (req.body ?? {}) as { email?: unknown; password?: unknown };
    const email = typeof body.email === 'string' ? body.email.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    if (!email || !password) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }

    const session = authenticateAdminLogin({ email, password });
    if (!session) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    res.json(session);
  });

  app.post(
    '/api/admin/auth/logout',
    requireAdminAuth,
    (req: AuthenticatedAdminRequest, res: Response) => {
      if (req.adminSessionTokenHash) {
        revokeAdminSession(req.adminSessionTokenHash);
      }
      res.json({ ok: true });
    }
  );

  app.get(
    '/api/admin/auth/me',
    requireAdminAuth,
    (req: AuthenticatedAdminRequest, res: Response) => {
      res.json({ user: req.adminUser });
    }
  );

  // --- REAL-TIME SSE NOTIFICATIONS ---
  // Note: EventSource cannot send Authorization headers, so clients pass the session token
  // via short-lived fetch stream using Authorization: Bearer header!
  app.get('/api/admin/events', (req: Request, res: Response) => {
    const authHeader = req.headers.authorization;
    const token =
      typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
        ? authHeader.slice(7).trim()
        : '';
    const resolved = resolveSessionFromToken(token);
    if (!resolved) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const clientId = crypto.randomUUID();
    registerSseClient(clientId, res, resolved.user.role);
    res.write(`event: connected\ndata: ${JSON.stringify({ ok: true })}\n\n`);

    const keepAlive = setInterval(() => {
      try {
        res.write(': keep-alive\n\n');
      } catch {
        clearInterval(keepAlive);
        unregisterSseClient(clientId);
      }
    }, 25000);

    req.on('close', () => {
      clearInterval(keepAlive);
      unregisterSseClient(clientId);
    });
  });

  // --- DASHBOARD OVERVIEW ---
  app.get(
    '/api/admin/overview',
    requireAdminAuth,
    (req: AuthenticatedAdminRequest, res: Response) => {
      const preset = typeof req.query.preset === 'string' ? req.query.preset : '7d';
      const from = typeof req.query.from === 'string' ? req.query.from : undefined;
      const to = typeof req.query.to === 'string' ? req.query.to : undefined;
      res.json(computeDashboardOverview({ preset, from, to }));
    }
  );

  // --- ORDER MANAGEMENT ---
  app.get(
    '/api/admin/orders',
    requireAdminAuth,
    (_req: AuthenticatedAdminRequest, res: Response) => {
      res.json({ orders: listAllOrders() });
    }
  );

  app.get(
    '/api/admin/orders/:orderRef',
    requireAdminAuth,
    (req: AuthenticatedAdminRequest, res: Response) => {
      const rawRef = req.params.orderRef;
      const orderRef = (Array.isArray(rawRef) ? rawRef[0] : rawRef ?? '').trim();
      const record = getOrderRecordById(orderRef);
      if (!record) {
        res.status(404).json({ error: 'Order not found.' });
        return;
      }
      res.json({ order: record.order });
    }
  );

  app.post(
    '/api/admin/orders/:orderRef/status',
    requireAdminAuth,
    (req: AuthenticatedAdminRequest, res: Response) => {
      const rawRef = req.params.orderRef;
      const orderRef = (Array.isArray(rawRef) ? rawRef[0] : rawRef ?? '').trim();
      const body = (req.body ?? {}) as {
        status?: unknown;
        cancelReason?: unknown;
        note?: unknown;
      };

      const validStatuses: OrderStatus[] = [
        'Confirmed',
        'Preparing',
        'Ready for pickup',
        'Out for delivery',
        'Delivered',
        'Cancelled',
      ];
      const nextStatus =
        typeof body.status === 'string' &&
        validStatuses.includes(body.status as OrderStatus)
          ? (body.status as OrderStatus)
          : undefined;

      if (!nextStatus) {
        res.status(400).json({ error: 'Please select a valid target order status.' });
        return;
      }

      const cancelReason =
        typeof body.cancelReason === 'string' ? body.cancelReason.trim().slice(0, 300) : '';
      const note = typeof body.note === 'string' ? body.note.trim().slice(0, 300) : '';

      const result = updateOrderStatusByStaff({
        orderRef,
        nextStatus,
        cancelReason: cancelReason || undefined,
        note: note || undefined,
        actor: req.adminUser,
      });

      if (result.error === 'ORDER_NOT_FOUND') {
        res.status(404).json({ error: 'Order not found.' });
        return;
      }
      if (result.error || !result.order) {
        res.status(409).json({ error: result.error ?? 'Unable to update order status.' });
        return;
      }

      logAdminActivity({
        admin: req.adminUser!,
        action: nextStatus === 'Cancelled' ? 'order_cancelled' : 'order_status_changed',
        entityType: 'order',
        entityId: orderRef,
        summary:
          nextStatus === 'Cancelled'
            ? `Cancelled ${orderRef} — Reason: ${cancelReason || note}`
            : `Updated ${orderRef} status to ${nextStatus}`,
      });

      res.json({ order: result.order });
    }
  );

  // --- PAYMENTS & COD CASH COLLECTION ---
  app.get(
    '/api/admin/payments',
    requireAdminAuth,
    (_req: AuthenticatedAdminRequest, res: Response) => {
      res.json({ payments: buildPaymentsLedger() });
    }
  );

  // Note: Strictly ONLY records COD cash collection after actual delivery & verified advance.
  // NO endpoint exists to manually mark an unverified online UPI payment as paid.
  app.post(
    '/api/admin/payments/:orderRef/cash-collected',
    requireAdminAuth,
    (req: AuthenticatedAdminRequest, res: Response) => {
      const rawRef = req.params.orderRef;
      const orderRef = (Array.isArray(rawRef) ? rawRef[0] : rawRef ?? '').trim();
      const body = (req.body ?? {}) as { note?: unknown };
      const note =
        typeof body.note === 'string' && body.note.trim()
          ? body.note.trim().slice(0, 240)
          : undefined;

      const result = updateOrderStatusByStaff({
        orderRef,
        cashCollectionStatus: 'COLLECTED',
        note,
        actor: req.adminUser,
      });

      if (result.error === 'ORDER_NOT_FOUND') {
        res.status(404).json({ error: 'Order not found.' });
        return;
      }
      if (result.error || !result.order) {
        res.status(409).json({
          error: result.error ?? 'Unable to record cash collection for this order.',
        });
        return;
      }

      logAdminActivity({
        admin: req.adminUser!,
        action: 'cod_cash_collected',
        entityType: 'order',
        entityId: orderRef,
        summary: `Recorded ₹${result.order.payment.cod.cashCollectionAmount} COD cash collected for ${orderRef}`,
      });

      res.json({ order: result.order });
    }
  );

  // --- MENU & CATEGORIES ---
  app.get(
    '/api/admin/menu',
    requireAdminAuth,
    (_req: AuthenticatedAdminRequest, res: Response) => {
      res.json({
        categories: listMenuCategories(),
        items: listAllMenuItems(),
      });
    }
  );

  app.post(
    '/api/admin/categories',
    requireAdminAuth,
    requireOwnerRole,
    (req: AuthenticatedAdminRequest, res: Response) => {
      const name =
        typeof (req.body as { name?: unknown })?.name === 'string'
          ? (req.body as { name: string }).name.trim()
          : '';
      if (!name || name.length > 40) {
        res.status(400).json({ error: 'Category name must be 1 to 40 characters.' });
        return;
      }
      try {
        const category = createMenuCategory(name);
        logAdminActivity({
          admin: req.adminUser!,
          action: 'category_created',
          entityType: 'category',
          entityId: category.id,
          summary: `Created category "${category.name}"`,
        });
        res.status(201).json({ category });
      } catch {
        res.status(409).json({ error: 'A category with that name already exists.' });
      }
    }
  );

  app.delete(
    '/api/admin/categories/:id',
    requireAdminAuth,
    requireOwnerRole,
    (req: AuthenticatedAdminRequest, res: Response) => {
      const rawId = req.params.id;
      const id = (Array.isArray(rawId) ? rawId[0] : rawId ?? '').trim();
      const result = deleteMenuCategory(id);
      if ('error' in result) {
        res.status(409).json({ error: result.error });
        return;
      }
      logAdminActivity({
        admin: req.adminUser!,
        action: 'category_deleted',
        entityType: 'category',
        entityId: id,
        summary: `Deleted category "${result.deletedName}"`,
      });
      res.json({ ok: true });
    }
  );

  app.post(
    '/api/admin/menu',
    requireAdminAuth,
    requireOwnerRole,
    (req: AuthenticatedAdminRequest, res: Response) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      const description = typeof body.description === 'string' ? body.description.trim() : '';
      const category = typeof body.category === 'string' ? body.category.trim() : '';
      const image = typeof body.image === 'string' ? body.image.trim() : '';
      const price = typeof body.price === 'number' ? body.price : Number(body.price);
      const isVeg = Boolean(body.isVeg);
      const isBestseller = Boolean(body.isBestseller);
      const rawAvail = typeof body.availability === 'string' ? body.availability : 'available';
      const availability: MenuItemAvailability =
        rawAvail === 'unavailable' || rawAvail === 'sold_out' ? rawAvail : 'available';

      if (!name || name.length > 80) {
        res.status(400).json({ error: 'Dish name must be between 1 and 80 characters.' });
        return;
      }
      if (!description || description.length > 300) {
        res.status(400).json({ error: 'Description must be between 1 and 300 characters.' });
        return;
      }
      if (!category || category.length > 40) {
        res.status(400).json({ error: 'Please select or enter a valid category.' });
        return;
      }
      if (!Number.isFinite(price) || price <= 0 || price > 100000) {
        res.status(400).json({ error: 'Price must be a positive number.' });
        return;
      }
      if (image && !isSafeImageRef(image)) {
        res.status(400).json({ error: 'Image must be an uploaded photo or a valid http/https URL.' });
        return;
      }

      const item = createMenuItem({
        name,
        description,
        price,
        category,
        image: image || '/src/assets/images/hero_ember_feast_1795643550670.webp',
        isVeg,
        isBestseller,
        availability,
      });

      logAdminActivity({
        admin: req.adminUser!,
        action: 'menu_item_created',
        entityType: 'menu_item',
        entityId: item.id,
        summary: `Added dish "${item.name}" (₹${item.price}) to ${item.category}`,
      });

      res.status(201).json({ item });
    }
  );

  app.put(
    '/api/admin/menu/:id',
    requireAdminAuth,
    (req: AuthenticatedAdminRequest, res: Response) => {
      const rawId = req.params.id;
      const id = (Array.isArray(rawId) ? rawId[0] : rawId ?? '').trim();
      const body = (req.body ?? {}) as Record<string, unknown>;
      const isOwner = req.adminUser!.role === 'owner';

      const existing = getMenuItemById(id);
      if (!existing) {
        res.status(404).json({ error: 'Dish not found.' });
        return;
      }

      // Staff may toggle availability / sold_out; Owner may edit all fields including price
      const patch: Parameters<typeof updateMenuItem>[1] = {};
      if (typeof body.availability === 'string') {
        if (!['available', 'unavailable', 'sold_out'].includes(body.availability)) {
          res.status(400).json({ error: 'Invalid availability status.' });
          return;
        }
        patch.availability = body.availability as MenuItemAvailability;
      }

      const attemptingOwnerFields =
        body.name !== undefined ||
        body.description !== undefined ||
        body.price !== undefined ||
        body.category !== undefined ||
        body.image !== undefined ||
        body.isVeg !== undefined ||
        body.isBestseller !== undefined;

      if (attemptingOwnerFields && !isOwner) {
        res.status(403).json({
          error: 'Staff accounts can only toggle availability. Only Owners can edit dish details or prices.',
        });
        return;
      }

      if (isOwner) {
        if (body.name !== undefined) {
          const name = typeof body.name === 'string' ? body.name.trim() : '';
          if (!name || name.length > 80) {
            res.status(400).json({ error: 'Dish name must be between 1 and 80 characters.' });
            return;
          }
          patch.name = name;
        }
        if (body.description !== undefined) {
          const description = typeof body.description === 'string' ? body.description.trim() : '';
          if (!description || description.length > 300) {
            res.status(400).json({ error: 'Description must be between 1 and 300 characters.' });
            return;
          }
          patch.description = description;
        }
        if (body.price !== undefined) {
          const price = typeof body.price === 'number' ? body.price : Number(body.price);
          if (!Number.isFinite(price) || price <= 0 || price > 100000) {
            res.status(400).json({ error: 'Price must be a positive number.' });
            return;
          }
          patch.price = price;
        }
        if (body.category !== undefined) {
          const category = typeof body.category === 'string' ? body.category.trim() : '';
          if (!category || category.length > 40) {
            res.status(400).json({ error: 'Invalid category.' });
            return;
          }
          patch.category = category;
        }
        if (body.image !== undefined) {
          const image = typeof body.image === 'string' ? body.image.trim() : '';
          if (image && !isSafeImageRef(image)) {
            res.status(400).json({ error: 'Invalid image URL.' });
            return;
          }
          patch.image = image;
        }
        if (body.isVeg !== undefined) patch.isVeg = Boolean(body.isVeg);
        if (body.isBestseller !== undefined) patch.isBestseller = Boolean(body.isBestseller);
      }

      const updated = updateMenuItem(id, patch);
      if (!updated) {
        res.status(404).json({ error: 'Dish not found.' });
        return;
      }

      const priceChanged =
        patch.price !== undefined && patch.price !== updated.previousPrice;
      logAdminActivity({
        admin: req.adminUser!,
        action: priceChanged ? 'menu_price_changed' : 'menu_item_edited',
        entityType: 'menu_item',
        entityId: id,
        summary: priceChanged
          ? `Changed "${updated.item.name}" price from ₹${updated.previousPrice} to ₹${updated.item.price}`
          : patch.availability !== undefined && !attemptingOwnerFields
            ? `Marked "${updated.item.name}" as ${updated.item.availability}`
            : `Updated dish "${updated.item.name}"`,
      });

      res.json({ item: updated.item });
    }
  );

  app.delete(
    '/api/admin/menu/:id',
    requireAdminAuth,
    requireOwnerRole,
    (req: AuthenticatedAdminRequest, res: Response) => {
      const rawId = req.params.id;
      const id = (Array.isArray(rawId) ? rawId[0] : rawId ?? '').trim();
      const deleted = deleteMenuItem(id);
      if (!deleted) {
        res.status(404).json({ error: 'Dish not found.' });
        return;
      }
      logAdminActivity({
        admin: req.adminUser!,
        action: 'menu_item_deleted',
        entityType: 'menu_item',
        entityId: id,
        summary: `Deleted dish "${deleted.name}"`,
      });
      res.json({ ok: true });
    }
  );

  // --- SECURE IMAGE UPLOAD (server disk, magic-byte validated) ---
  app.post(
    '/api/admin/upload',
    requireAdminAuth,
    requireOwnerRole,
    (req: AuthenticatedAdminRequest, res: Response) => {
      const dataUrl =
        typeof (req.body as { dataUrl?: unknown })?.dataUrl === 'string'
          ? (req.body as { dataUrl: string }).dataUrl
          : '';
      try {
        const saved = saveUploadedImage(dataUrl);
        logAdminActivity({
          admin: req.adminUser!,
          action: 'image_uploaded',
          entityType: 'upload',
          entityId: saved.filename,
          summary: `Uploaded image (${Math.round(saved.size / 1024)} KB)`,
        });
        res.status(201).json(saved);
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Unable to save uploaded image.',
        });
      }
    }
  );

  // --- CUSTOMERS ---
  app.get(
    '/api/admin/customers',
    requireAdminAuth,
    (_req: AuthenticatedAdminRequest, res: Response) => {
      res.json({ customers: listCustomersDirectory() });
    }
  );

  app.get(
    '/api/admin/customers/:id',
    requireAdminAuth,
    (req: AuthenticatedAdminRequest, res: Response) => {
      const rawId = req.params.id;
      const id = (Array.isArray(rawId) ? rawId[0] : rawId ?? '').trim();
      const detail = getCustomerDetailById(id);
      if (!detail) {
        res.status(404).json({ error: 'Customer not found.' });
        return;
      }
      res.json({ customer: detail });
    }
  );

  // --- SETTINGS (readable by all signed-in staff, editable by Owner only) ---
  app.get(
    '/api/admin/settings',
    requireAdminAuth,
    (_req: AuthenticatedAdminRequest, res: Response) => {
      res.json({ settings: getRestaurantSettings() });
    }
  );

  app.put(
    '/api/admin/settings',
    requireAdminAuth,
    requireOwnerRole,
    (req: AuthenticatedAdminRequest, res: Response) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const patch: Parameters<typeof updateRestaurantSettings>[0] = {};

      if (typeof body.restaurantName === 'string' && body.restaurantName.trim()) {
        patch.restaurantName = body.restaurantName.trim().slice(0, 80);
      }
      if (typeof body.subtitle === 'string') {
        patch.subtitle = body.subtitle.trim().slice(0, 120);
      }
      if (body.logoUrl === null || body.logoUrl === '') {
        patch.logoUrl = null;
      } else if (typeof body.logoUrl === 'string') {
        if (!isSafeImageRef(body.logoUrl)) {
          res.status(400).json({ error: 'Invalid logo image URL.' });
          return;
        }
        patch.logoUrl = body.logoUrl.trim();
      }
      if (typeof body.restaurantAddress === 'string' && body.restaurantAddress.trim()) {
        patch.restaurantAddress = body.restaurantAddress.trim().slice(0, 240);
      }
      if (typeof body.displayPhone === 'string' && body.displayPhone.trim()) {
        patch.displayPhone = body.displayPhone.trim().slice(0, 40);
      }
      if (typeof body.whatsappPhone === 'string') {
        const digits = body.whatsappPhone.replace(/[^\d]/g, '');
        if (digits.length < 10 || digits.length > 15) {
          res.status(400).json({ error: 'WhatsApp number must have 10 to 15 digits (include country code).' });
          return;
        }
        patch.whatsappPhone = digits;
      }
      if (typeof body.openingHours === 'string' && body.openingHours.trim()) {
        patch.openingHours = body.openingHours.trim().slice(0, 120);
      }
      if (typeof body.isOpen === 'boolean') {
        patch.isOpen = body.isOpen;
      }
      if (body.deliveryRadiusKm !== undefined) {
        const val = Number(body.deliveryRadiusKm);
        if (!Number.isFinite(val) || val < 1 || val > 50) {
          res.status(400).json({ error: 'Delivery radius must be between 1 and 50 km.' });
          return;
        }
        patch.deliveryRadiusKm = val;
      }
      if (body.deliveryFeePerKm !== undefined) {
        const val = Number(body.deliveryFeePerKm);
        if (!Number.isFinite(val) || val < 0 || val > 500) {
          res.status(400).json({ error: 'Delivery fee per km must be between ₹0 and ₹500.' });
          return;
        }
        patch.deliveryFeePerKm = val;
      }
      if (body.freeDeliveryThreshold !== undefined) {
        const val = Number(body.freeDeliveryThreshold);
        if (!Number.isFinite(val) || val < 0 || val > 10000) {
          res.status(400).json({ error: 'Free delivery threshold must be between ₹0 and ₹10,000.' });
          return;
        }
        patch.freeDeliveryThreshold = val;
      }

      const updated = updateRestaurantSettings(patch);
      logAdminActivity({
        admin: req.adminUser!,
        action: 'settings_updated',
        entityType: 'settings',
        entityId: '1',
        summary: `Updated restaurant/delivery settings (${updated.isOpen ? 'Open' : 'Closed'}, ₹${updated.deliveryFeePerKm}/km, free ≥ ₹${updated.freeDeliveryThreshold}, ${updated.deliveryRadiusKm} km)`,
      });

      res.json({ settings: updated });
    }
  );

  // --- TEAM / ADMIN USERS (Owner only) ---
  app.get(
    '/api/admin/users',
    requireAdminAuth,
    requireOwnerRole,
    (_req: AuthenticatedAdminRequest, res: Response) => {
      res.json({ users: listAdminUsers() });
    }
  );

  app.post(
    '/api/admin/users',
    requireAdminAuth,
    requireOwnerRole,
    (req: AuthenticatedAdminRequest, res: Response) => {
      const body = (req.body ?? {}) as {
        name?: unknown;
        email?: unknown;
        role?: unknown;
        password?: unknown;
      };
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      const role: AdminRole = body.role === 'owner' ? 'owner' : 'staff';
      const password = typeof body.password === 'string' ? body.password : '';

      if (!name || name.length > 80) {
        res.status(400).json({ error: 'Please enter a valid name.' });
        return;
      }
      if (!isValidEmail(email)) {
        res.status(400).json({ error: 'Please enter a valid email address.' });
        return;
      }
      if (password.length < 8 || password.length > 128) {
        res.status(400).json({ error: 'Password must be between 8 and 128 characters.' });
        return;
      }

      try {
        const user = createAdminUserAccount({ name, email, role, password });
        logAdminActivity({
          admin: req.adminUser!,
          action: 'admin_user_created',
          entityType: 'admin_user',
          entityId: user.id,
          summary: `Created ${role} account for ${email}`,
        });
        res.status(201).json({ user });
      } catch {
        res.status(409).json({ error: 'An admin account with this email already exists.' });
      }
    }
  );

  app.put(
    '/api/admin/users/:id',
    requireAdminAuth,
    requireOwnerRole,
    (req: AuthenticatedAdminRequest, res: Response) => {
      const rawId = req.params.id;
      const id = (Array.isArray(rawId) ? rawId[0] : rawId ?? '').trim();
      const body = (req.body ?? {}) as {
        isActive?: unknown;
        role?: unknown;
        newPassword?: unknown;
      };

      const newPassword =
        typeof body.newPassword === 'string' && body.newPassword.length > 0
          ? body.newPassword
          : undefined;
      if (newPassword && (newPassword.length < 8 || newPassword.length > 128)) {
        res.status(400).json({ error: 'New password must be between 8 and 128 characters.' });
        return;
      }

      try {
        const updated = updateAdminUserAccount({
          userId: id,
          isActive: typeof body.isActive === 'boolean' ? body.isActive : undefined,
          role:
            body.role === 'owner' || body.role === 'staff' ? body.role : undefined,
          newPassword,
        });
        if (!updated) {
          res.status(404).json({ error: 'Admin user not found.' });
          return;
        }
        logAdminActivity({
          admin: req.adminUser!,
          action: 'admin_user_updated',
          entityType: 'admin_user',
          entityId: id,
          summary: `Updated account ${updated.email} (${updated.role}, ${updated.isActive ? 'active' : 'disabled'})`,
        });
        res.json({ user: updated });
      } catch (err) {
        if (err instanceof Error && err.message === 'LAST_OWNER') {
          res.status(409).json({ error: 'You cannot deactivate or demote the last active Owner.' });
          return;
        }
        res.status(500).json({ error: 'Unable to update admin account.' });
      }
    }
  );

  // --- NOTIFICATIONS ---
  app.get(
    '/api/admin/notifications',
    requireAdminAuth,
    (_req: AuthenticatedAdminRequest, res: Response) => {
      const notifications = listNotifications(60);
      res.json({
        notifications,
        unreadCount: notifications.filter((n) => !n.isRead).length,
      });
    }
  );

  app.post(
    '/api/admin/notifications/:id/read',
    requireAdminAuth,
    (req: AuthenticatedAdminRequest, res: Response) => {
      const rawId = req.params.id;
      const id = (Array.isArray(rawId) ? rawId[0] : rawId ?? '').trim();
      markNotificationRead(id);
      res.json({ ok: true });
    }
  );

  app.post(
    '/api/admin/notifications/read-all',
    requireAdminAuth,
    (_req: AuthenticatedAdminRequest, res: Response) => {
      markAllNotificationsRead();
      res.json({ ok: true });
    }
  );

  // --- ACTIVITY LOGS (Owner only) ---
  app.get(
    '/api/admin/activity-logs',
    requireAdminAuth,
    requireOwnerRole,
    (_req: AuthenticatedAdminRequest, res: Response) => {
      res.json({ logs: listActivityLogs(200) });
    }
  );
}
