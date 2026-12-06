import type { AstroCookies } from 'astro';
import { ALLOWED_VENDOR_EMAILS, FIREBASE_SERVICE_ACCOUNT, PEY_MOCK } from 'astro:env/server';
import { accessConfig, isAllowedVendor, sessionMode as resolveSessionMode } from './access';

export interface SessionUser {
  uid: string;
  name: string;
  email: string;
  picture?: string;
}

export const SESSION_COOKIE = 'deuna_session';
const SESSION_MS = 5 * 24 * 60 * 60 * 1000;
const RECENT_SIGN_IN_SECONDS = 5 * 60;

export const sessionMode = resolveSessionMode(Boolean(FIREBASE_SERVICE_ACCOUNT), import.meta.env.DEV);

export const authEnabled = sessionMode === 'firebase';

const access = accessConfig(ALLOWED_VENDOR_EMAILS, import.meta.env.DEV, PEY_MOCK);

export class AccessDeniedError extends Error {}

function allowed(decoded: { email?: string; email_verified?: boolean }): boolean {
  return isAllowedVendor({ email: decoded.email, emailVerified: decoded.email_verified }, access);
}

export const LOCAL_USER: SessionUser = { uid: 'local', name: 'Modo local', email: '' };

async function adminAuth() {
  const { auth } = await import('./firebase/admin');
  return auth;
}

export async function startSession(idToken: string, cookies: AstroCookies, secure: boolean): Promise<SessionUser> {
  const auth = await adminAuth();
  const decoded = await auth.verifyIdToken(idToken);
  if (Date.now() / 1000 - decoded.auth_time > RECENT_SIGN_IN_SECONDS) throw new Error('inicio de sesión viejo');
  if (!allowed(decoded)) throw new AccessDeniedError('cuenta fuera de la lista');
  const cookie = await auth.createSessionCookie(idToken, { expiresIn: SESSION_MS });
  cookies.set(SESSION_COOKIE, cookie, {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_MS / 1000,
  });
  return { uid: decoded.uid, name: decoded['name'] ?? '', email: decoded.email ?? '', picture: decoded.picture };
}

export async function readSession(cookies: AstroCookies): Promise<SessionUser | null> {
  if (sessionMode === 'local') return LOCAL_USER;
  if (sessionMode === 'unavailable') return null;
  const value = cookies.get(SESSION_COOKIE)?.value;
  if (!value) return null;
  try {
    const auth = await adminAuth();
    const decoded = await auth.verifySessionCookie(value);
    if (!allowed(decoded)) return null;
    return { uid: decoded.uid, name: decoded['name'] ?? '', email: decoded.email ?? '', picture: decoded.picture };
  } catch {
    return null;
  }
}

export function endSession(cookies: AstroCookies) {
  cookies.delete(SESSION_COOKIE, { path: '/' });
}

const NEXT_BASE = 'https://deuna.invalid';

export function safeNext(value: string | null): string {
  if (!value || !value.startsWith('/') || /[\\\u0000-\u001f]/.test(value)) return '/cobrar';
  let target: URL;
  try {
    target = new URL(value, NEXT_BASE);
  } catch {
    return '/cobrar';
  }
  if (target.origin !== NEXT_BASE || target.pathname.startsWith('//')) return '/cobrar';
  return `${target.pathname}${target.search}${target.hash}`;
}
