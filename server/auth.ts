import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { AdminRole, AdminUser } from '../src/types/admin.ts';
import { getDb, runInTransaction } from './db.ts';

const SESSION_DURATION_MS = 12 * 60 * 60 * 1000; // 12 hours
const SCRYPT_KEY_LENGTH = 64;

export interface AuthenticatedAdminRequest extends Request {
  adminUser?: AdminUser;
  adminSessionTokenHash?: string;
}

interface AdminUserRow {
  id: string;
  email: string;
  name: string;
  role: AdminRole;
  password_salt: string;
  password_hash: string;
  is_active: number;
  created_at: string;
  last_login_at: string | null;
}

function rowToAdminUser(row: AdminUserRow): AdminUser {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    isActive: row.is_active === 1,
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at,
  };
}

export function hashPassword(password: string): { salt: string; hash: string } {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, SCRYPT_KEY_LENGTH).toString('hex');
  return { salt, hash };
}

export function verifyPassword(password: string, salt: string, expectedHashHex: string): boolean {
  if (!password || !salt || !expectedHashHex) return false;
  try {
    const derived = crypto.scryptSync(password, salt, SCRYPT_KEY_LENGTH);
    const expected = Buffer.from(expectedHashHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim());
}

export function countAdminUsers(): number {
  const row = getDb().prepare(`SELECT COUNT(*) AS count FROM admin_users`).get() as { count: number };
  return row.count;
}

export function getBootstrapStatus(): {
  needsSetup: boolean;
  requiresBootstrapSecret: boolean;
} {
  const count = countAdminUsers();
  const hasSecret = Boolean((process.env.ADMIN_BOOTSTRAP_SECRET ?? '').trim());
  return {
    needsSetup: count === 0,
    requiresBootstrapSecret: count === 0 && hasSecret,
  };
}

export function verifyBootstrapSecret(supplied: string): boolean {
  const configured = (process.env.ADMIN_BOOTSTRAP_SECRET ?? '').trim();
  if (!configured) return true;
  if (!supplied) return false;
  const expectedBuf = Buffer.from(configured, 'utf8');
  const suppliedBuf = Buffer.from(supplied.trim(), 'utf8');
  if (expectedBuf.length !== suppliedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, suppliedBuf);
}

export function createInitialOwnerAccount(params: {
  email: string;
  name: string;
  password: string;
}): { user: AdminUser; token: string; expiresAt: string } {
  const email = params.email.trim().toLowerCase();
  const name = params.name.trim();
  const { salt, hash } = hashPassword(params.password);
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  const token = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashSessionToken(token);
  const expiresAt = new Date(Date.now() + SESSION_DURATION_MS).toISOString();

  return runInTransaction((db) => {
    const existing = db.prepare(`SELECT COUNT(*) AS count FROM admin_users`).get() as { count: number };
    if (existing.count > 0) {
      throw new Error('SETUP_ALREADY_COMPLETED');
    }

    db.prepare(`
      INSERT INTO admin_users (id, email, name, role, password_salt, password_hash, is_active, created_at, last_login_at)
      VALUES (?, ?, ?, 'owner', ?, ?, 1, ?, ?)
    `).run(id, email, name, salt, hash, now, now);

    db.prepare(`
      INSERT INTO admin_sessions (token_hash, admin_id, created_at, expires_at)
      VALUES (?, ?, ?, ?)
    `).run(tokenHash, id, now, expiresAt);

    db.prepare(`
      INSERT INTO admin_activity_logs (id, admin_id, admin_name, admin_role, action, entity_type, entity_id, summary, created_at)
      VALUES (?, ?, ?, 'owner', 'owner_account_created', 'admin_user', ?, ?, ?)
    `).run(crypto.randomUUID(), id, name, id, `Initial Owner account created for ${email}`, now);

    return {
      user: {
        id,
        email,
        name,
        role: 'owner' as const,
        isActive: true,
        createdAt: now,
        lastLoginAt: now,
      },
      token,
      expiresAt,
    };
  });
}

export function authenticateAdminLogin(params: {
  email: string;
  password: string;
}): { user: AdminUser; token: string; expiresAt: string } | null {
  const email = params.email.trim().toLowerCase();
  const db = getDb();
  const row = db
    .prepare(`SELECT * FROM admin_users WHERE email = ?`)
    .get(email) as AdminUserRow | undefined;

  if (!row || row.is_active !== 1) return null;
  if (!verifyPassword(params.password, row.password_salt, row.password_hash)) return null;

  const now = new Date().toISOString();
  const token = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashSessionToken(token);
  const expiresAt = new Date(Date.now() + SESSION_DURATION_MS).toISOString();

  runInTransaction((txDb) => {
    // Prune expired sessions occasionally
    txDb.prepare(`DELETE FROM admin_sessions WHERE expires_at <= ?`).run(now);
    txDb.prepare(`INSERT INTO admin_sessions (token_hash, admin_id, created_at, expires_at) VALUES (?, ?, ?, ?)`).run(
      tokenHash,
      row.id,
      now,
      expiresAt
    );
    txDb.prepare(`UPDATE admin_users SET last_login_at = ? WHERE id = ?`).run(now, row.id);
  });

  return {
    user: { ...rowToAdminUser(row), lastLoginAt: now },
    token,
    expiresAt,
  };
}

export function revokeAdminSession(tokenHash: string): void {
  getDb().prepare(`DELETE FROM admin_sessions WHERE token_hash = ?`).run(tokenHash);
}

export function resolveSessionFromToken(rawToken: string): {
  user: AdminUser;
  tokenHash: string;
} | null {
  if (!rawToken || typeof rawToken !== 'string') return null;
  const tokenHash = hashSessionToken(rawToken.trim());
  const now = new Date().toISOString();
  const row = getDb()
    .prepare(`
      SELECT u.*
      FROM admin_sessions s
      JOIN admin_users u ON u.id = s.admin_id
      WHERE s.token_hash = ? AND s.expires_at > ? AND u.is_active = 1
    `)
    .get(tokenHash, now) as AdminUserRow | undefined;

  if (!row) return null;
  return { user: rowToAdminUser(row), tokenHash };
}

export function extractBearerToken(req: Request): string {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  return '';
}

export function requireAdminAuth(
  req: AuthenticatedAdminRequest,
  res: Response,
  next: NextFunction
): void {
  const token = extractBearerToken(req);
  const resolved = resolveSessionFromToken(token);
  if (!resolved) {
    res.status(401).json({
      error: 'Authentication required. Please sign in to continue.',
      code: 'UNAUTHORIZED',
    });
    return;
  }
  req.adminUser = resolved.user;
  req.adminSessionTokenHash = resolved.tokenHash;
  next();
}

export function requireOwnerRole(
  req: AuthenticatedAdminRequest,
  res: Response,
  next: NextFunction
): void {
  if (!req.adminUser) {
    res.status(401).json({ error: 'Authentication required.', code: 'UNAUTHORIZED' });
    return;
  }
  if (req.adminUser.role !== 'owner') {
    res.status(403).json({
      error: 'Only restaurant Owner accounts can perform this action.',
      code: 'UNAUTHORIZED',
    });
    return;
  }
  next();
}

export function listAdminUsers(): AdminUser[] {
  const rows = getDb()
    .prepare(`SELECT * FROM admin_users ORDER BY role DESC, created_at ASC`)
    .all() as unknown as AdminUserRow[];
  return rows.map(rowToAdminUser);
}

export function createAdminUserAccount(params: {
  email: string;
  name: string;
  role: AdminRole;
  password: string;
}): AdminUser {
  const email = params.email.trim().toLowerCase();
  const name = params.name.trim();
  const { salt, hash } = hashPassword(params.password);
  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  getDb()
    .prepare(`
      INSERT INTO admin_users (id, email, name, role, password_salt, password_hash, is_active, created_at, last_login_at)
      VALUES (?, ?, ?, ?, ?, ?, 1, ?, NULL)
    `)
    .run(id, email, name, params.role, salt, hash, now);

  return {
    id,
    email,
    name,
    role: params.role,
    isActive: true,
    createdAt: now,
    lastLoginAt: null,
  };
}

export function updateAdminUserAccount(params: {
  userId: string;
  isActive?: boolean;
  role?: AdminRole;
  newPassword?: string;
}): AdminUser | null {
  const db = getDb();
  const existing = db
    .prepare(`SELECT * FROM admin_users WHERE id = ?`)
    .get(params.userId) as AdminUserRow | undefined;
  if (!existing) return null;

  const nextActive = params.isActive === undefined ? existing.is_active : params.isActive ? 1 : 0;
  const nextRole = params.role ?? existing.role;

  // Never allow deactivating or demoting the last active Owner
  if (existing.role === 'owner' && (nextActive === 0 || nextRole !== 'owner')) {
    const activeOwners = db
      .prepare(`SELECT COUNT(*) AS count FROM admin_users WHERE role = 'owner' AND is_active = 1`)
      .get() as { count: number };
    if (activeOwners.count <= 1) {
      throw new Error('LAST_OWNER');
    }
  }

  let salt = existing.password_salt;
  let hash = existing.password_hash;
  if (params.newPassword) {
    const hashed = hashPassword(params.newPassword);
    salt = hashed.salt;
    hash = hashed.hash;
  }

  runInTransaction((txDb) => {
    txDb
      .prepare(`
        UPDATE admin_users
        SET is_active = ?, role = ?, password_salt = ?, password_hash = ?
        WHERE id = ?
      `)
      .run(nextActive, nextRole, salt, hash, params.userId);

    if (nextActive === 0 || params.newPassword) {
      txDb.prepare(`DELETE FROM admin_sessions WHERE admin_id = ?`).run(params.userId);
    }
  });

  const updated = db
    .prepare(`SELECT * FROM admin_users WHERE id = ?`)
    .get(params.userId) as unknown as AdminUserRow;
  return rowToAdminUser(updated);
}

export function logAdminActivity(params: {
  admin: AdminUser;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
}): void {
  const now = new Date().toISOString();
  getDb()
    .prepare(`
      INSERT INTO admin_activity_logs (
        id, admin_id, admin_name, admin_role, action, entity_type, entity_id, summary, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      crypto.randomUUID(),
      params.admin.id,
      params.admin.name,
      params.admin.role,
      params.action,
      params.entityType,
      params.entityId,
      params.summary,
      now
    );
}
