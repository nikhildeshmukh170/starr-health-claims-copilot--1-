import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { store } from './store.js';
import type { Role, UserRecord } from './types.js';

const SESSION_SECRET = process.env.AUTH_SECRET || crypto.randomBytes(32).toString('hex');
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

export interface SessionUser {
  id: string;
  email: string;
  full_name: string;
  role: Role;
}

declare global {
  namespace Express {
    interface Request {
      user?: SessionUser;
    }
  }
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

export function createSessionToken(user: SessionUser): string {
  const payload = Buffer.from(
    JSON.stringify({
      sub: user.id,
      email: user.email,
      full_name: user.full_name,
      role: user.role,
      exp: Date.now() + SESSION_TTL_MS,
    })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifySessionToken(token: string): SessionUser | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payload)
    .digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!parsed.exp || Date.now() > parsed.exp) return null;
    return {
      id: parsed.sub,
      email: parsed.email,
      full_name: parsed.full_name,
      role: parsed.role,
    };
  } catch {
    return null;
  }
}

export function isAuthConfigured(): boolean {
  const db = store.get();
  return Boolean(process.env.ADMIN_PASSWORD || db.users.length > 0);
}

export function ensureEnvAdmin(): void {
  const envPass = process.env.ADMIN_PASSWORD;
  if (!envPass) return;
  const email = (process.env.ADMIN_EMAIL || 'admin@starrhealth.local').toLowerCase();
  const db = store.get();
  const existing = db.users.find((u) => u.email === email);
  if (!existing) {
    const admin: UserRecord = {
      id: crypto.randomUUID(),
      email,
      full_name: 'Claims Operations Admin',
      role: 'admin',
      password_hash: hashPassword(envPass),
      active: true,
      created_at: new Date().toISOString(),
    };
    db.users.push(admin);
    store.persist();
  }
}

export function authenticateRequest(req: Request, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  let token = '';
  if (header && header.startsWith('Bearer ')) {
    token = header.slice(7).trim();
  } else if (typeof req.query.token === 'string' && req.query.token.trim()) {
    token = req.query.token.trim();
  }

  if (!token) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  const user = verifySessionToken(token);
  if (!user) {
    res.status(401).json({ error: 'Invalid or expired session token' });
    return;
  }
  req.user = user;
  next();
}

export function requireRole(...roles: Role[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (!roles.includes(req.user.role)) {
      res.status(403).json({ error: 'Insufficient permissions for this action' });
      return;
    }
    next();
  };
}
