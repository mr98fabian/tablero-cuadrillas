/**
 * Núcleo PURO de la puerta de la Bitácora (`/f/*`). Lo usa middleware.ts (Vercel Routing Middleware)
 * y el servidor local de pruebas; aquí no hay red ni Vercel: todo entra por parámetros.
 *
 * Reglas (MISION-V1 paso 2, INVESTIGACION-TECNICA §2a):
 *  - `/f/<token>` con SHA-256 == FB_TOKEN_SHA256 → 302 a `/f/` + cookie httpOnly firmada (el token sale de la URL).
 *  - `/f/l/<llave>` (start_url del manifest dinámico) con llave válida → misma entrada (arranque de la app instalada).
 *  - Con cookie válida: `/f/` → shell; `/f/manifest.webmanifest` → manifest dinámico; resto → estático.
 *  - Todo lo demás → el MISMO 404 que da Vercel hoy (text/plain), con `X-Robots-Tag` en TODA respuesta.
 *  - Contador de fallos por hash de IP (respaldo del WAF): pasado el límite, hasta el token bueno da 404.
 */
import {
  hasValidSession, launchKey, safeEqual, sessionCookieHeader, sessionEnvOk, sha256Hex, signSession, verifyLaunchKey,
} from './session.js';

export interface GateEnv {
  tokenSha256?: string;
  cookieSecret?: string;
  sessionVersion?: string;
}

export interface GateRateLimiter {
  /** true = esa clave ya pasó el límite de fallos en la ventana actual. */
  blocked(key: string): Promise<boolean>;
  fail(key: string): Promise<void>;
}

export interface GateDeps {
  now(): number;
  rate?: GateRateLimiter;
  log?(msg: string): void;
}

export interface GateRequest {
  method: string;
  url: string;
  cookie: string | null;
  ip: string | null;
  /** Cabecera x-vercel-id de la petición: Vercel la imprime en su 404. */
  vercelId: string | null;
}

export type Headers_ = Record<string, string>;
export type GateResult =
  | { kind: 'response'; status: number; headers: Headers_; body: string }
  | { kind: 'rewrite'; to: string; headers: Headers_ }
  | { kind: 'next'; headers: Headers_ };

export const NOT_FOUND_BODY_PREFIX = 'The page could not be found\n\nNOT_FOUND\n';
const NOINDEX = { 'X-Robots-Tag': 'noindex, nofollow' } as const;
const TOKEN_SEG_RE = /^[A-Za-z0-9_-]{16,200}$/;
const LAUNCH_RE = /^[0-9]{1,6}\.[A-Za-z0-9_-]{20,80}$/;

export const SHELL_PATH = '/f/index.html';

/** Réplica del 404 de Vercel (medido el 2026-12-17: mismo cuerpo, mismo Content-Type y Cache-Control). */
export function notFound(vercelId: string | null): GateResult {
  return {
    kind: 'response',
    status: 404,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, max-age=0, must-revalidate',
      ...NOINDEX,
    },
    body: `${NOT_FOUND_BODY_PREFIX}${vercelId ? `\n${vercelId}\n` : ''}`,
  };
}

function envOk(env: GateEnv): env is Required<GateEnv> {
  return typeof env.tokenSha256 === 'string' && /^[0-9a-f]{64}$/.test(env.tokenSha256) && sessionEnvOk(env);
}

export function buildManifest(startUrl: string) {
  return {
    id: '/f/',
    name: 'Bitácora F-301',
    short_name: 'Bitácora',
    description: 'Bitácora del foreman — edificio y datos ficticios, de práctica y registro.',
    lang: 'es',
    start_url: startUrl,
    scope: '/f/',
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#0F0A0C',
    theme_color: '#0F0A0C',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}

async function rateKey(ip: string | null, secret: string): Promise<string> {
  return sha256Hex(`fb-gate:${ip ?? 'sin-ip'}:${secret}`);
}

async function enter(env: Required<GateEnv>, deps: GateDeps): Promise<GateResult> {
  const value = await signSession(env.cookieSecret, env.sessionVersion, Math.floor(deps.now() / 1000));
  return {
    kind: 'response',
    status: 302,
    headers: {
      Location: '/f/',
      'Set-Cookie': sessionCookieHeader(value),
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': 'no-store',
      ...NOINDEX,
    },
    body: '',
  };
}

export async function handleGate(req: GateRequest, env: GateEnv, deps: GateDeps): Promise<GateResult> {
  const nf = notFound(req.vercelId);
  if (!envOk(env)) return nf; // falla cerrada: sin configuración no existe la ruta

  let path: string;
  try {
    path = new URL(req.url).pathname;
  } catch {
    return nf;
  }
  if (!path.startsWith('/f/')) return nf;
  const rest = path.slice(3); // lo que va después de "/f/"
  const segs = rest.split('/');

  // ¿Intento de entrada? (/f/<token>[/]) o arranque de la app instalada (/f/l/<llave>[/])
  const tokenSeg = (segs.length === 1 || (segs.length === 2 && segs[1] === '')) && TOKEN_SEG_RE.test(segs[0]!) ? segs[0]! : null;
  const launchSeg = segs[0] === 'l' && (segs.length === 2 || (segs.length === 3 && segs[2] === '')) && LAUNCH_RE.test(segs[1]!) ? segs[1]! : null;

  if (tokenSeg || launchSeg) {
    const key = await rateKey(req.ip, env.cookieSecret);
    if (deps.rate) {
      try {
        if (await deps.rate.blocked(key)) return nf;
      } catch (e) {
        deps.log?.(`fb-gate: limitador no disponible (${String(e)})`);
      }
    }
    const ok = tokenSeg
      ? safeEqual(await sha256Hex(tokenSeg), env.tokenSha256)
      : await verifyLaunchKey(env.cookieSecret, env.sessionVersion, launchSeg!);
    if (ok) return enter(env, deps);
    if (deps.rate) {
      try {
        await deps.rate.fail(key);
      } catch (e) {
        deps.log?.(`fb-gate: no se pudo contar el fallo (${String(e)})`);
      }
    }
    return nf;
  }

  if (!(await hasValidSession(req.cookie, env, deps.now()))) return nf;

  if (rest === '' || rest === 'index.html') {
    return { kind: 'rewrite', to: SHELL_PATH, headers: { ...NOINDEX, 'Cache-Control': 'private, no-cache' } };
  }
  if (rest === 'manifest.webmanifest') {
    const start = `/f/l/${await launchKey(env.cookieSecret, env.sessionVersion)}`;
    return {
      kind: 'response',
      status: 200,
      headers: { 'Content-Type': 'application/manifest+json; charset=utf-8', 'Cache-Control': 'private, no-store', ...NOINDEX },
      body: JSON.stringify(buildManifest(start)),
    };
  }
  return { kind: 'next', headers: { ...NOINDEX } };
}
