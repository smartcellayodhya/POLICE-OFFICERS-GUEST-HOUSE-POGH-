import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { AuthUser, UserRole } from './auth';
import { getServerSupabaseClient, isServiceRoleConfigured } from './supabaseServer';

const SERVER_SESSION_SECRET =
  process.env.SESSION_SECRET ||
  (process.env.SUPABASE_SERVICE_ROLE_KEY
    ? crypto
        .createHmac('sha256', 'pogh_ayodhya_session_key_derivation_v1')
        .update(process.env.SUPABASE_SERVICE_ROLE_KEY)
        .digest('hex')
    : 'pogh_up_police_dev_fallback_secret_2026');

const SERVER_PWD_SALT = 'pogh_up_police_ayodhya_2026_salt';
export const AUTH_COOKIE_NAME = 'pogh_auth_session';
const SESSION_MAX_AGE_SEC = 24 * 60 * 60; // 24 Hours

export function serverHashPassword(plain: string): string {
  return crypto
    .createHash('sha256')
    .update(`${SERVER_PWD_SALT}:${(plain || '').trim()}`)
    .digest('hex');
}

function derivePasswordVersion(passwordHash: string): string {
  return crypto.createHash('sha256').update(passwordHash).digest('hex').slice(0, 12);
}

// Default hashed credentials (no plaintext secrets stored in source)
const SERVER_PRESET_ACCOUNTS = [
  {
    id: 'user-admin-01',
    username: 'admin',
    passwordHash: 'db37abe1221423a10ae9b9f8eefd5424caa037fcc9172dea509b31d78d321107',
    displayName: 'SSP Office',
    role: 'admin' as UserRole,
    badgeTitle: 'प्रशासनिक नियंत्रण (Full Control)',
  },
  {
    id: 'user-operator-01',
    username: 'operator',
    passwordHash: '67ecc605e872816a0fc05a868fe007a63d7d7f3ef2696c486fa7121fe0dc2154',
    displayName: 'Guest House Operator',
    role: 'operator' as UserRole,
    badgeTitle: 'काउंटर ऑपरेटर (Collection & Billing)',
  },
  {
    id: 'user-officer-01',
    username: 'officer',
    passwordHash: 'd0fd90f7d16d0f5489d04cec359372db42194f39df37bc8af26cf8cc1091f4d9',
    displayName: 'Duty Officer',
    role: 'officer' as UserRole,
    badgeTitle: 'अधिकारी दृश्य (Reports & Occupancy Only)',
  },
];

// In-memory cache per warm serverless instance
const customPasswordStore = new Map<string, string>();

// Simple sliding-window in-memory rate limiter
const rateLimitBuckets = new Map<string, { count: number; resetAt: number }>();

export function getClientIp(req: NextRequest): string {
  const fwd = req.headers.get('x-forwarded-for');
  if (fwd) return fwd.split(',')[0].trim();
  return req.headers.get('x-real-ip') || 'unknown';
}

export function checkRateLimit(
  key: string,
  maxRequests: number,
  windowMs: number
): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  // Clean up expired entries opportunistically when map grows
  if (rateLimitBuckets.size > 500) {
    rateLimitBuckets.forEach((v, k) => {
      if (v.resetAt <= now) rateLimitBuckets.delete(k);
    });
  }
  const existing = rateLimitBuckets.get(key);
  if (!existing || existing.resetAt <= now) {
    rateLimitBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfterSec: 0 };
  }
  if (existing.count >= maxRequests) {
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
    };
  }
  existing.count += 1;
  return { allowed: true, retryAfterSec: 0 };
}

async function resolveActivePasswordHash(username: string): Promise<{ hash: string | null; dbError?: string }> {
  const cleanUser = (username || '').trim().toLowerCase();
  const account = SERVER_PRESET_ACCOUNTS.find((a) => a.username.toLowerCase() === cleanUser);
  if (!account) return { hash: null };

  if (isServiceRoleConfigured()) {
    try {
      const client = getServerSupabaseClient();
      if (client) {
        const { data, error } = await client
          .from('pogh_auth_config')
          .select('value')
          .eq('key', `pwd_${account.username}`)
          .maybeSingle();

        if (error) {
          // Table missing in un-migrated setup is allowed to fall back; real DB outage fails closed
          const missingTable = error.code === 'PGRST205' || error.message?.includes('does not exist');
          if (!missingTable) {
            return { hash: null, dbError: error.message };
          }
        } else if (data && data.value) {
          customPasswordStore.set(account.username, data.value);
          return { hash: data.value };
        }
      }
    } catch (err: any) {
      return { hash: null, dbError: err?.message || 'Database auth verification error' };
    }
  }

  return {
    hash: customPasswordStore.get(account.username) || account.passwordHash,
  };
}

export async function verifyServerCredentials(
  username: string,
  plainPassword: string
): Promise<{ user: AuthUser | null; authUnavailable?: boolean }> {
  const cleanUser = (username || '').trim().toLowerCase();
  const cleanPassword = (plainPassword || '').trim();
  const account = SERVER_PRESET_ACCOUNTS.find((a) => a.username.toLowerCase() === cleanUser);
  if (!account) return { user: null };

  const { hash: activeHash, dbError } = await resolveActivePasswordHash(account.username);
  if (dbError || !activeHash) {
    return { user: null, authUnavailable: Boolean(dbError) };
  }

  const inputHash = serverHashPassword(cleanPassword);

  const aBuf = Buffer.from(inputHash);
  const bBuf = Buffer.from(activeHash);
  if (aBuf.length !== bBuf.length || !crypto.timingSafeEqual(aBuf, bBuf)) {
    return { user: null };
  }

  return {
    user: {
      id: account.id,
      username: account.username,
      displayName: account.displayName,
      role: account.role,
      badgeTitle: account.badgeTitle,
    },
  };
}

export async function updateServerPassword(
  username: string,
  newPasswordPlain: string
): Promise<{ success: boolean; error?: string }> {
  const cleanUser = (username || '').trim().toLowerCase();
  const cleanPassword = (newPasswordPlain || '').trim();
  const account = SERVER_PRESET_ACCOUNTS.find((a) => a.username.toLowerCase() === cleanUser);
  if (!account) return { success: false, error: 'Account not found' };

  const newHash = serverHashPassword(cleanPassword);
  customPasswordStore.set(account.username, newHash);

  try {
    const client = getServerSupabaseClient();
    if (client) {
      const { error } = await client.from('pogh_auth_config').upsert({
        key: `pwd_${account.username}`,
        value: newHash,
        updated_at: new Date().toISOString(),
      });
      if (error) {
        console.warn('Could not persist updated password to Supabase pogh_auth_config:', error.message);
        return { success: false, error: error.message };
      }
    }
  } catch (err: any) {
    console.warn('Could not persist updated password to Supabase pogh_auth_config:', err);
    return { success: false, error: err?.message || 'Database write failed' };
  }

  return { success: true };
}

export interface SessionTokenPayload {
  user: AuthUser;
  issuedAt: number;
  expiresAt: number;
  pwdVer?: string;
}

/**
 * Creates a cryptographically signed HMAC SHA-256 session token bound to active password version.
 */
export async function createSessionToken(user: AuthUser): Promise<string> {
  const now = Date.now();
  const { hash } = await resolveActivePasswordHash(user.username);
  const pwdVer = hash ? derivePasswordVersion(hash) : undefined;
  const payload: SessionTokenPayload = {
    user,
    issuedAt: now,
    expiresAt: now + SESSION_MAX_AGE_SEC * 1000,
    pwdVer,
  };

  const payloadB64 = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = crypto
    .createHmac('sha256', SERVER_SESSION_SECRET)
    .update(payloadB64)
    .digest('base64url');

  return `${payloadB64}.${signature}`;
}

export function verifySessionTokenPayload(token: string): SessionTokenPayload | null {
  if (!token || !token.includes('.')) return null;

  const parts = token.split('.');
  if (parts.length !== 2) return null;

  const [payloadB64, signature] = parts;

  const expectedSig = crypto
    .createHmac('sha256', SERVER_SESSION_SECRET)
    .update(payloadB64)
    .digest('base64url');

  const sigBuf = Buffer.from(signature);
  const expBuf = Buffer.from(expectedSig);

  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const payload: SessionTokenPayload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf-8'));
    if (Date.now() > payload.expiresAt) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

export function verifySessionToken(token: string): AuthUser | null {
  return verifySessionTokenPayload(token)?.user || null;
}

/**
 * Extracts, verifies, and validates session token freshness against active password version.
 */
export async function getAuthenticatedUser(req: NextRequest): Promise<AuthUser | null> {
  const cookie = req.cookies.get(AUTH_COOKIE_NAME);
  let token = cookie?.value || '';

  if (!token) {
    const authHeader = req.headers.get('authorization');
    if (authHeader && authHeader.startsWith('Bearer ')) {
      token = authHeader.slice(7).trim();
    }
  }

  if (!token) return null;
  const payload = verifySessionTokenPayload(token);
  if (!payload || !payload.user) return null;

  // Enforce immediate revocation when password changes
  if (payload.pwdVer) {
    const { hash, dbError } = await resolveActivePasswordHash(payload.user.username);
    if (dbError || !hash) return null;
    if (derivePasswordVersion(hash) !== payload.pwdVer) {
      return null;
    }
  }

  return payload.user;
}

export function setAuthCookie(res: NextResponse, token: string): NextResponse {
  res.cookies.set({
    name: AUTH_COOKIE_NAME,
    value: token,
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_MAX_AGE_SEC,
  });
  return res;
}

export function clearAuthCookie(res: NextResponse): NextResponse {
  res.cookies.set({
    name: AUTH_COOKIE_NAME,
    value: '',
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
  });
  return res;
}
