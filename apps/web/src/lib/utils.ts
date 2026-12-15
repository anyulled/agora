import { type ClassValue, clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

export function normalizeAdminToken(raw: string | null | undefined): string {
  const trimmed = (raw ?? '').trim();
  return /^Bearer\s+/i.test(trimmed) ? trimmed.replace(/^Bearer\s+/i, '').trim() : trimmed;
}

const SAFE_IDENTIFIER_RE = /^[a-zA-Z0-9._-]{1,256}$/;

export function sanitizeIdentifier(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  return SAFE_IDENTIFIER_RE.test(trimmed) ? trimmed : null;
}

export function buildSameOriginWsUrl(pathname: string, params?: Record<string, string>): string {
  const base = new URL(window.location.href);
  base.protocol = base.protocol === 'https:' ? 'wss:' : 'ws:';
  base.pathname = pathname;
  base.search = '';
  base.hash = '';
  if (params) {
    for (const [key, value] of Object.entries(params)) {
      base.searchParams.set(key, value);
    }
  }
  return base.toString();
}

export function stripTrailingSlashes(raw: string | undefined): string {
  let out = (raw ?? '').trim();
  while (out.endsWith('/')) {
    out = out.slice(0, -1);
  }
  return out;
}

export function readLocalStorage(key: string): string {
  if (typeof window === 'undefined') return '';
  try {
    return window.localStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
}

export function writeLocalStorage(key: string, value: string): void {
  if (typeof window === 'undefined') return;
  try {
    if (value) {
      window.localStorage.setItem(key, value);
    } else {
      window.localStorage.removeItem(key);
    }
  } catch {
    // Ignore restricted storage contexts
  }
}

export function readSessionStorage(key: string): string {
  if (typeof window === 'undefined') return '';
  try {
    return window.sessionStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
}

export function writeSessionStorage(key: string, value: string): void {
  if (typeof window === 'undefined') return;
  try {
    if (value) {
      window.sessionStorage.setItem(key, value);
    } else {
      window.sessionStorage.removeItem(key);
    }
  } catch {
    // Ignore restricted storage contexts
  }
}
