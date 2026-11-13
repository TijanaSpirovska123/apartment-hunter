import { createHash, randomBytes } from 'node:crypto';
import type { CookieOptions } from 'express';

export const SESSION_COOKIE = 'ah_session';
export const SESSION_TTL_MS = 30 * 24 * 3_600_000;

/** A random 256-bit token for the cookie; the database stores only its SHA-256 hash. */
export function newSessionToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashSessionToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/**
 * httpOnly + Secure + SameSite=Lax. Browsers accept Secure cookies on http://localhost, so this
 * holds in development too. COOKIE_SECURE=false only for a plain-HTTP host that is not localhost.
 */
export function sessionCookieOptions(expires?: Date): CookieOptions {
  return {
    httpOnly: true,
    secure: process.env.COOKIE_SECURE !== 'false',
    sameSite: 'lax',
    path: '/',
    ...(expires ? { expires } : {}),
  };
}
