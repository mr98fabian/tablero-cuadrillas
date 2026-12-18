/**
 * Sesión de la Bitácora del Foreman (ruta secreta /f/).
 * Solo Web Crypto (globalThis.crypto.subtle): corre igual en el Routing Middleware de Vercel,
 * en las funciones Node de api/fb/* y en vitest. Sin dependencias.
 *
 * - El token del link NUNCA se guarda: el servidor solo conoce su SHA-256 (env FB_TOKEN_SHA256).
 * - Cookie `fb_s` = `<version>.<iat>.<HMAC-SHA256 base64url>` con FB_COOKIE_SECRET.
 *   Solo vale si la firma es buena, `version == FB_SESSION_VERSION` y no caducó (180 días).
 * - Llave de arranque (start_url del manifest) = `<version>.<HMAC("launch:"+version)>`.
 *   No contiene el token; subir FB_SESSION_VERSION la invalida junto con todas las cookies.
 */

export const COOKIE_NAME = 'fb_s';
export const SESSION_MAX_AGE_S = 180 * 24 * 3600; // 180 días
const VERSION_RE = /^[0-9]{1,6}$/;

const enc = new TextEncoder();

function b64url(bytes: ArrayBuffer): string {
  let s = '';
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function sha256Hex(s: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', enc.encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Comparación en tiempo constante (respecto al contenido) de dos cadenas. */
export function safeEqual(a: string, b: string): boolean {
  let diff = a.length ^ b.length;
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) diff |= (a.charCodeAt(i % (a.length || 1)) || 0) ^ (b.charCodeAt(i % (b.length || 1)) || 0);
  return diff === 0;
}

const keyCache = new Map<string, Promise<CryptoKey>>();
function hmacKey(secret: string): Promise<CryptoKey> {
  let k = keyCache.get(secret);
  if (!k) {
    k = crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    keyCache.set(secret, k);
  }
  return k;
}

async function hmac(secret: string, msg: string): Promise<string> {
  return b64url(await crypto.subtle.sign('HMAC', await hmacKey(secret), enc.encode(msg)));
}

export async function signSession(secret: string, version: string, iat: number): Promise<string> {
  return `${version}.${iat}.${await hmac(secret, `session:${version}.${iat}`)}`;
}

export async function verifySession(secret: string, currentVersion: string, value: string | undefined | null, nowMs: number): Promise<boolean> {
  if (!value || value.length > 200) return false;
  const parts = value.split('.');
  if (parts.length !== 3) return false;
  const [v, iatS, sig] = parts as [string, string, string];
  if (!VERSION_RE.test(v) || !/^[0-9]{1,12}$/.test(iatS)) return false;
  const expected = await hmac(secret, `session:${v}.${iatS}`);
  if (!safeEqual(expected, sig)) return false;
  if (v !== currentVersion) return false;
  const iat = Number(iatS);
  const now = Math.floor(nowMs / 1000);
  if (iat > now + 300) return false; // del futuro (más de 5 min de tolerancia)
  if (now - iat > SESSION_MAX_AGE_S) return false;
  return true;
}

export async function launchKey(secret: string, version: string): Promise<string> {
  return `${version}.${await hmac(secret, `launch:${version}`)}`;
}

export async function verifyLaunchKey(secret: string, currentVersion: string, value: string): Promise<boolean> {
  if (!value || value.length > 120) return false;
  const expected = await launchKey(secret, currentVersion);
  return safeEqual(expected, value);
}

export function sessionCookieHeader(value: string): string {
  return `${COOKIE_NAME}=${value}; Path=/; Max-Age=${SESSION_MAX_AGE_S}; HttpOnly; Secure; SameSite=Lax`;
}

export function readCookie(header: string | null | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    if (part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

export interface SessionEnv {
  cookieSecret?: string;
  sessionVersion?: string;
}

export function sessionEnvOk(env: SessionEnv): env is Required<SessionEnv> {
  return typeof env.cookieSecret === 'string' && env.cookieSecret.length >= 32
    && typeof env.sessionVersion === 'string' && VERSION_RE.test(env.sessionVersion);
}

/** ¿La petición trae una cookie de sesión válida? (lo usan el middleware y todas las api/fb/*). */
export async function hasValidSession(cookieHeader: string | null | undefined, env: SessionEnv, nowMs: number): Promise<boolean> {
  if (!sessionEnvOk(env)) return false;
  return verifySession(env.cookieSecret, env.sessionVersion, readCookie(cookieHeader, COOKIE_NAME), nowMs);
}
