/**
 * Cloudflare Access JWT (`Cf-Access-Jwt-Assertion`) cryptographic verification
 * using Web Crypto (`crypto.subtle`) against the Zero Trust team JWKS endpoint.
 */

export interface CloudflareAccessIdentity {
  email?: string;
  commonName?: string;
  sub?: string;
}

export interface VerifyCloudflareAccessOptions {
  teamDomain: string;
  aud: string;
  fetchFn?: typeof fetch;
  nowMs?: number;
}

interface JwkKey extends JsonWebKey {
  kid?: string;
  alg?: string;
  kty?: string;
  use?: string;
}

interface JwksResponse {
  keys?: JwkKey[];
}

interface CachedJwks {
  keys: Map<string, CryptoKey>;
  fetchedAtMs: number;
}

const JWKS_TTL_MS = 10 * 60 * 1000;
const CLOCK_SKEW_SECONDS = 30;
const jwksCache = new Map<string, CachedJwks>();

export function clearCloudflareAccessJwksCache(): void {
  jwksCache.clear();
}

export function normalizeTeamDomain(raw: string): string {
  let cleaned = raw.trim().toLowerCase();
  if (cleaned.startsWith('https://')) {
    cleaned = cleaned.slice('https://'.length);
  } else if (cleaned.startsWith('http://')) {
    cleaned = cleaned.slice('http://'.length);
  }
  while (cleaned.endsWith('/')) {
    cleaned = cleaned.slice(0, -1);
  }
  return cleaned;
}

function decodeBase64UrlBytes(b64url: string): Uint8Array | null {
  if (!b64url) return null;
  let b64 = b64url.replaceAll('-', '+').replaceAll('_', '/');
  const pad = b64.length % 4;
  if (pad === 2) b64 += '==';
  else if (pad === 3) b64 += '=';
  else if (pad === 1) return null;

  try {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

function decodeBase64UrlJson<T>(b64url: string): T | null {
  const bytes = decodeBase64UrlBytes(b64url);
  if (!bytes) return null;
  try {
    const text = new TextDecoder().decode(bytes);
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

function readCookieValue(cookieHeader: string | null, cookieName: string): string | null {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(';');
  const prefix = `${cookieName}=`;
  for (const rawPart of parts) {
    const part = rawPart.trim();
    if (part.startsWith(prefix)) {
      const value = part.slice(prefix.length).trim();
      if (value) return value;
    }
  }
  return null;
}

export function extractCloudflareAccessToken(request: Request): string | null {
  const headerToken = request.headers.get('Cf-Access-Jwt-Assertion')?.trim();
  if (headerToken) return headerToken;
  return readCookieValue(request.headers.get('Cookie'), 'CF_Authorization');
}

async function fetchAndImportJwks(
  teamDomain: string,
  fetchFn: typeof fetch,
  nowMs: number,
): Promise<CachedJwks | null> {
  const certsUrl = `https://${teamDomain}/cdn-cgi/access/certs`;
  try {
    const res = await fetchFn(certsUrl, { method: 'GET' });
    if (!res.ok) return null;
    const body = (await res.json()) as JwksResponse;
    if (!Array.isArray(body.keys)) return null;

    const keys = new Map<string, CryptoKey>();
    for (const jwk of body.keys) {
      if (!jwk.kid || jwk.kty !== 'RSA') continue;
      try {
        const imported = await crypto.subtle.importKey(
          'jwk',
          jwk,
          { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
          false,
          ['verify'],
        );
        keys.set(jwk.kid, imported);
      } catch {
        // Ignore malformed key entries
      }
    }

    const entry: CachedJwks = { keys, fetchedAtMs: nowMs };
    jwksCache.set(teamDomain, entry);
    return entry;
  } catch {
    return null;
  }
}

async function resolveVerificationKey(
  teamDomain: string,
  kid: string,
  fetchFn: typeof fetch,
  nowMs: number,
): Promise<CryptoKey | null> {
  const cached = jwksCache.get(teamDomain);
  if (cached && nowMs - cached.fetchedAtMs < JWKS_TTL_MS) {
    const hit = cached.keys.get(kid);
    if (hit) return hit;
  }

  const refreshed = await fetchAndImportJwks(teamDomain, fetchFn, nowMs);
  return refreshed?.keys.get(kid) ?? null;
}

interface JwtHeader {
  alg?: string;
  kid?: string;
  typ?: string;
}

interface JwtPayload {
  aud?: string | string[];
  iss?: string;
  exp?: number;
  nbf?: number;
  sub?: string;
  email?: string;
  common_name?: string;
}

export async function verifyCloudflareAccessJwt(
  request: Request,
  options: VerifyCloudflareAccessOptions,
): Promise<CloudflareAccessIdentity | null> {
  const token = extractCloudflareAccessToken(request);
  if (!token) return null;

  const segments = token.split('.');
  if (segments.length !== 3) return null;
  const [rawHeader, rawPayload, rawSig] = segments as [string, string, string];

  const header = decodeBase64UrlJson<JwtHeader>(rawHeader);
  if (!header || header.alg !== 'RS256' || !header.kid) return null;

  const payload = decodeBase64UrlJson<JwtPayload>(rawPayload);
  if (!payload) return null;

  const teamDomain = normalizeTeamDomain(options.teamDomain);
  const expectedAud = options.aud.trim();
  if (!teamDomain || !expectedAud) return null;

  // Validate issuer
  let actualIss = (payload.iss || '').trim().toLowerCase();
  while (actualIss.endsWith('/')) {
    actualIss = actualIss.slice(0, -1);
  }
  if (actualIss !== `https://${teamDomain}`) return null;

  // Validate audience
  const audList = Array.isArray(payload.aud)
    ? payload.aud
    : typeof payload.aud === 'string'
      ? [payload.aud]
      : [];
  if (!audList.includes(expectedAud)) return null;

  // Validate expiration and not-before timestamps
  const nowMs = options.nowMs ?? Date.now();
  const nowSec = Math.floor(nowMs / 1000);
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec - CLOCK_SKEW_SECONDS) {
    return null;
  }
  if (typeof payload.nbf === 'number' && payload.nbf > nowSec + CLOCK_SKEW_SECONDS) {
    return null;
  }

  const sigBytes = decodeBase64UrlBytes(rawSig);
  if (!sigBytes) return null;

  const fetchFn = options.fetchFn ?? fetch;
  const cryptoKey = await resolveVerificationKey(teamDomain, header.kid, fetchFn, nowMs);
  if (!cryptoKey) return null;

  const signingInput = new TextEncoder().encode(`${rawHeader}.${rawPayload}`);
  const valid = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    cryptoKey,
    sigBytes as BufferSource,
    signingInput,
  );
  if (!valid) return null;

  return {
    email: typeof payload.email === 'string' && payload.email ? payload.email : undefined,
    commonName:
      typeof payload.common_name === 'string' && payload.common_name
        ? payload.common_name
        : undefined,
    sub: typeof payload.sub === 'string' ? payload.sub : undefined,
  };
}
