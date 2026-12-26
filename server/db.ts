import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { MENU_CATEGORIES, MENU_ITEMS } from '../src/data/menu.ts';
import { restaurantConfig } from '../src/data/restaurant.ts';
import type { ValidatedOrder } from '../src/types/menu.ts';

let dbInstance: DatabaseSync | null = null;
let initializedPath: string | null = null;

export function getDbPath(): string {
  const override = process.env.SQLITE_DB_PATH?.trim();
  if (override) return path.resolve(override);
  return path.resolve(process.cwd(), 'data', 'ember_spice.sqlite');
}

export function getDb(): DatabaseSync {
  const targetPath = getDbPath();
  if (dbInstance && initializedPath === targetPath) {
    return dbInstance;
  }

  const dir = path.dirname(targetPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new DatabaseSync(targetPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');

  runMigrations(db);
  seedDefaultsIfNeeded(db);
  migrateLegacyJsonOrdersIfPresent(db, path.join(dir, 'orders.json'));

  dbInstance = db;
  initializedPath = targetPath;
  return db;
}

export function runInTransaction<T>(fn: (db: DatabaseSync) => T): T {
  const db = getDb();
  db.exec('BEGIN IMMEDIATE;');
  try {
    const result = fn(db);
    db.exec('COMMIT;');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // Ignore rollback errors if transaction already aborted
    }
    throw err;
  }
}

function runMigrations(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS admin_users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      name TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('owner', 'staff')),
      password_salt TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      last_login_at TEXT
    );

    CREATE TABLE IF NOT EXISTS admin_sessions (
      token_hash TEXT PRIMARY KEY,
      admin_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      FOREIGN KEY (admin_id) REFERENCES admin_users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_admin_sessions_admin ON admin_sessions(admin_id);
    CREATE INDEX IF NOT EXISTS idx_admin_sessions_expires ON admin_sessions(expires_at);

    CREATE TABLE IF NOT EXISTS restaurant_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      restaurant_name TEXT NOT NULL,
      subtitle TEXT NOT NULL,
      logo_url TEXT,
      hero_image TEXT NOT NULL,
      restaurant_address TEXT NOT NULL,
      display_phone TEXT NOT NULL,
      whatsapp_phone TEXT NOT NULL,
      opening_hours TEXT NOT NULL,
      is_open INTEGER NOT NULL DEFAULT 1,
      currency TEXT NOT NULL DEFAULT 'INR',
      currency_symbol TEXT NOT NULL DEFAULT '₹',
      delivery_radius_km REAL NOT NULL DEFAULT 10,
      delivery_fee_per_km REAL NOT NULL DEFAULT 20,
      free_delivery_threshold REAL NOT NULL DEFAULT 200,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS menu_categories (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE COLLATE NOCASE,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS menu_items (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL,
      price REAL NOT NULL,
      category_name TEXT NOT NULL,
      image TEXT NOT NULL,
      is_veg INTEGER NOT NULL DEFAULT 1,
      is_bestseller INTEGER NOT NULL DEFAULT 0,
      availability TEXT NOT NULL DEFAULT 'available' CHECK (availability IN ('available', 'unavailable', 'sold_out')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_menu_items_category ON menu_items(category_name);

    CREATE TABLE IF NOT EXISTS customers (
      id TEXT PRIMARY KEY,
      phone_normalized TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      phone_display TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS orders (
      order_ref TEXT PRIMARY KEY,
      customer_id TEXT,
      customer_name TEXT NOT NULL,
      customer_phone TEXT NOT NULL,
      customer_notes TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL,
      cancel_reason TEXT,
      cart_fingerprint TEXT NOT NULL,
      idempotency_key TEXT UNIQUE,
      access_token_hash TEXT NOT NULL,
      pickup_address TEXT NOT NULL,
      delivery_address TEXT NOT NULL,
      delivery_lat REAL NOT NULL,
      delivery_lng REAL NOT NULL,
      distance_meters INTEGER NOT NULL,
      distance_km REAL NOT NULL,
      billed_km INTEGER NOT NULL,
      duration_seconds INTEGER NOT NULL,
      max_radius_km REAL NOT NULL,
      subtotal REAL NOT NULL,
      delivery_fee REAL NOT NULL,
      total REAL NOT NULL,
      is_free_delivery INTEGER NOT NULL DEFAULT 0,
      free_delivery_threshold REAL NOT NULL,
      fee_per_km REAL NOT NULL,
      currency TEXT NOT NULL DEFAULT 'INR',
      payment_method TEXT NOT NULL CHECK (payment_method IN ('ONLINE_UPI', 'COD')),
      payment_status TEXT NOT NULL,
      required_amount REAL NOT NULL,
      amount_received REAL NOT NULL DEFAULT 0,
      remaining_amount REAL NOT NULL,
      payment_reference TEXT NOT NULL UNIQUE,
      transaction_id TEXT,
      paid_at TEXT,
      provider TEXT NOT NULL DEFAULT 'unconfigured',
      provider_mode TEXT NOT NULL DEFAULT 'placeholder',
      provider_order_id TEXT,
      provider_message TEXT,
      cod_advance_amount REAL NOT NULL DEFAULT 0,
      cod_cash_amount REAL NOT NULL DEFAULT 0,
      cod_cash_status TEXT NOT NULL DEFAULT 'NOT_APPLICABLE',
      cod_collected_by_admin_id TEXT,
      cod_collected_by_name TEXT,
      cod_collected_at TEXT,
      status_history_json TEXT NOT NULL,
      processed_event_ids_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
    CREATE INDEX IF NOT EXISTS idx_orders_customer ON orders(customer_id);
    CREATE INDEX IF NOT EXISTS idx_orders_payment_ref ON orders(payment_reference);

    CREATE TABLE IF NOT EXISTS order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_ref TEXT NOT NULL,
      menu_item_id TEXT NOT NULL,
      name TEXT NOT NULL,
      unit_price REAL NOT NULL,
      quantity INTEGER NOT NULL,
      line_total REAL NOT NULL,
      FOREIGN KEY (order_ref) REFERENCES orders(order_ref) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_ref);

    CREATE TABLE IF NOT EXISTS payment_transactions (
      id TEXT PRIMARY KEY,
      order_ref TEXT NOT NULL,
      payment_reference TEXT NOT NULL,
      event_id TEXT UNIQUE,
      transaction_id TEXT,
      tx_type TEXT NOT NULL CHECK (tx_type IN ('online_upi', 'cod_advance', 'cod_cash')),
      status TEXT NOT NULL,
      required_amount REAL NOT NULL,
      amount_received REAL NOT NULL,
      currency TEXT NOT NULL DEFAULT 'INR',
      provider TEXT NOT NULL,
      recorded_by_admin_id TEXT,
      recorded_by_name TEXT,
      note TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (order_ref) REFERENCES orders(order_ref) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_payment_tx_order ON payment_transactions(order_ref);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_payment_tx_succeeded_txn
      ON payment_transactions(transaction_id)
      WHERE transaction_id IS NOT NULL AND transaction_id != '' AND status = 'VERIFIED';

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      order_ref TEXT,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_notifications_created ON notifications(created_at DESC);

    CREATE TABLE IF NOT EXISTS admin_activity_logs (
      id TEXT PRIMARY KEY,
      admin_id TEXT,
      admin_name TEXT NOT NULL,
      admin_role TEXT NOT NULL,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      summary TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_activity_logs_created ON admin_activity_logs(created_at DESC);
  `);
}

function seedDefaultsIfNeeded(db: DatabaseSync): void {
  const now = new Date().toISOString();

  // Order sequence counter
  db.prepare(`INSERT OR IGNORE INTO meta (key, value) VALUES ('next_order_sequence', '1001')`).run();

  // Singleton restaurant settings
  const existingSettings = db.prepare(`SELECT id FROM restaurant_settings WHERE id = 1`).get();
  if (!existingSettings) {
    db.prepare(`
      INSERT INTO restaurant_settings (
        id, restaurant_name, subtitle, logo_url, hero_image,
        restaurant_address, display_phone, whatsapp_phone, opening_hours,
        is_open, currency, currency_symbol,
        delivery_radius_km, delivery_fee_per_km, free_delivery_threshold, updated_at
      ) VALUES (1, ?, ?, NULL, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)
    `).run(
      restaurantConfig.restaurantName,
      restaurantConfig.subtitle,
      restaurantConfig.heroImage,
      restaurantConfig.restaurantAddress,
      restaurantConfig.displayPhone,
      restaurantConfig.restaurantPhone,
      restaurantConfig.openingHours,
      restaurantConfig.currency,
      restaurantConfig.currencySymbol,
      restaurantConfig.delivery.maxRadiusKm,
      restaurantConfig.delivery.feePerKm,
      restaurantConfig.delivery.freeDeliveryThreshold,
      now
    );
  }

  // Seed initial menu categories and 20 dishes only once (so admin deletions stay deleted)
  const seededFlag = db.prepare(`SELECT value FROM meta WHERE key = 'menu_seeded_v1'`).get();
  if (!seededFlag) {
    const insertCat = db.prepare(`
      INSERT OR IGNORE INTO menu_categories (id, name, sort_order, created_at)
      VALUES (?, ?, ?, ?)
    `);
    MENU_CATEGORIES.forEach((cat, idx) => {
      const id = cat.toLowerCase().replace(/[^a-z0-9]+/g, '-');
      insertCat.run(id, cat, idx, now);
    });

    const insertItem = db.prepare(`
      INSERT OR IGNORE INTO menu_items (
        id, name, description, price, category_name, image,
        is_veg, is_bestseller, availability, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const item of MENU_ITEMS) {
      insertItem.run(
        item.id,
        item.name,
        item.description,
        item.price,
        item.category,
        item.image,
        item.isVeg ? 1 : 0,
        item.isBestseller ? 1 : 0,
        item.availability ?? 'available',
        now,
        now
      );
    }

    db.prepare(`INSERT OR REPLACE INTO meta (key, value) VALUES ('menu_seeded_v1', '1')`).run();
  }
}

export function normalizePhoneKey(phone: string): string {
  const digits = phone.replace(/[^\d]/g, '');
  if (digits.length > 10) return digits.slice(-10);
  return digits;
}

/**
 * Safely migrates any existing orders from legacy data/orders.json into SQLite once.
 */
function migrateLegacyJsonOrdersIfPresent(db: DatabaseSync, legacyPath: string): void {
  const alreadyMigrated = db
    .prepare(`SELECT value FROM meta WHERE key = 'legacy_json_migrated_v1'`)
    .get();
  if (alreadyMigrated || !fs.existsSync(legacyPath)) {
    return;
  }

  try {
    const raw = fs.readFileSync(legacyPath, 'utf8');
    const parsed = JSON.parse(raw) as {
      nextSequence?: number;
      orders?: Record<
        string,
        {
          order: ValidatedOrder;
          idempotencyKey?: string;
          accessTokenHash?: string;
          processedEventIds?: string[];
        }
      >;
    };

    if (typeof parsed.nextSequence === 'number' && parsed.nextSequence > 1001) {
      const currentRow = db
        .prepare(`SELECT value FROM meta WHERE key = 'next_order_sequence'`)
        .get() as { value?: string } | undefined;
      const currentSeq = Number(currentRow?.value ?? '1001');
      if (parsed.nextSequence > currentSeq) {
        db.prepare(`INSERT OR REPLACE INTO meta (key, value) VALUES ('next_order_sequence', ?)`).run(
          String(Math.floor(parsed.nextSequence))
        );
      }
    }

    const entries = Object.values(parsed.orders ?? {});
    for (const entry of entries) {
      const o = entry?.order;
      if (!o?.orderRef) continue;
      const exists = db
        .prepare(`SELECT order_ref FROM orders WHERE order_ref = ?`)
        .get(o.orderRef);
      if (exists) continue;

      const phoneNorm = normalizePhoneKey(o.customer.phone);
      let customerId: string | null = null;
      if (phoneNorm) {
        const existingCustomer = db
          .prepare(`SELECT id FROM customers WHERE phone_normalized = ?`)
          .get(phoneNorm) as { id: string } | undefined;
        if (existingCustomer) {
          customerId = existingCustomer.id;
        } else {
          customerId = crypto.randomUUID();
          db.prepare(`
            INSERT INTO customers (id, phone_normalized, name, phone_display, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?)
          `).run(customerId, phoneNorm, o.customer.name, o.customer.phone, o.createdAt, o.updatedAt);
        }
      }

      db.prepare(`
        INSERT OR IGNORE INTO orders (
          order_ref, customer_id, customer_name, customer_phone, customer_notes,
          status, cancel_reason, cart_fingerprint, idempotency_key, access_token_hash,
          pickup_address, delivery_address, delivery_lat, delivery_lng,
          distance_meters, distance_km, billed_km, duration_seconds, max_radius_km,
          subtotal, delivery_fee, total, is_free_delivery, free_delivery_threshold, fee_per_km, currency,
          payment_method, payment_status, required_amount, amount_received, remaining_amount,
          payment_reference, transaction_id, paid_at, provider, provider_mode, provider_order_id, provider_message,
          cod_advance_amount, cod_cash_amount, cod_cash_status,
          status_history_json, processed_event_ids_json, created_at, updated_at
        ) VALUES (
          ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?,
          ?, ?, ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?, ?
        )
      `).run(
        o.orderRef,
        customerId,
        o.customer.name,
        o.customer.phone,
        o.customer.notes ?? '',
        o.status,
        o.cartFingerprint,
        entry.idempotencyKey ?? null,
        entry.accessTokenHash ?? '',
        o.restaurant.pickupAddress,
        o.delivery.address,
        o.delivery.lat,
        o.delivery.lng,
        o.delivery.distanceMeters,
        o.delivery.distanceKm,
        o.delivery.billedKm,
        o.delivery.durationSeconds,
        o.delivery.maxRadiusKm,
        o.pricing.subtotal,
        o.pricing.deliveryFee,
        o.pricing.total,
        o.pricing.isFreeDelivery ? 1 : 0,
        o.pricing.freeDeliveryThreshold,
        o.pricing.feePerKm,
        o.pricing.currency,
        o.payment.method,
        o.payment.status,
        o.payment.requiredAmount,
        o.payment.amountReceived,
        o.payment.remainingAmount,
        o.payment.paymentReference,
        o.payment.transactionId,
        o.payment.paidAt,
        o.payment.provider,
        o.payment.providerMode,
        o.payment.providerOrderId,
        o.payment.providerMessage,
        o.payment.cod.advanceAmount,
        o.payment.cod.cashCollectionAmount,
        o.payment.cod.cashCollectionStatus,
        JSON.stringify(o.statusHistory ?? []),
        JSON.stringify(entry.processedEventIds ?? []),
        o.createdAt,
        o.updatedAt
      );

      const insertItem = db.prepare(`
        INSERT INTO order_items (order_ref, menu_item_id, name, unit_price, quantity, line_total)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      for (const item of o.items ?? []) {
        insertItem.run(o.orderRef, item.id, item.name, item.unitPrice, item.quantity, item.lineTotal);
      }
    }

    db.prepare(`INSERT OR REPLACE INTO meta (key, value) VALUES ('legacy_json_migrated_v1', '1')`).run();
  } catch {
    // Do not crash startup if legacy file is malformed
  }
}
