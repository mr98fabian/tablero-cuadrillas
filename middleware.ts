/**
 * Vercel Routing Middleware — SOLO para la ruta secreta de la Bitácora (`/f` y `/f/*`).
 * Adaptador fino: toda la lógica está en server/fb/gate.ts (función pura, probada sin red).
 * El organigrama no pasa por aquí (matcher acotado).
 *
 * Variables de entorno (solo en Vercel, NUNCA con prefijo VITE_ ni en el repo):
 *   FB_TOKEN_SHA256     SHA-256 (hex) del token del link. El token en claro no existe en ningún archivo.
 *   FB_COOKIE_SECRET    secreto HMAC de la cookie (≥32 caracteres aleatorios)
 *   FB_SESSION_VERSION  entero; subirlo mata todas las cookies y la llave de arranque del ícono
 *   SUPABASE_URL | VITE_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY  (limitador de fallos; opcional)
 */
import { createSupabaseFbDb } from './server/fb/db.js';
import { handleGate, type GateRateLimiter } from './server/fb/gate.js';

export const config = { matcher: ['/f', '/f/:path*'] };

const WINDOW_S = 600; // 10 min
const MAX_FAILS = 20; // intentos fallidos por IP y ventana

function limiter(): GateRateLimiter | undefined {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return undefined;
  const db = createSupabaseFbDb(url, key);
  return { blocked: (k) => db.gateBlocked(k, WINDOW_S, MAX_FAILS), fail: (k) => db.gateFail(k, WINDOW_S) };
}

export default async function middleware(request: Request): Promise<Response> {
  const fwd = request.headers.get('x-forwarded-for');
  const out = await handleGate(
    {
      method: request.method,
      url: request.url,
      cookie: request.headers.get('cookie'),
      ip: request.headers.get('x-real-ip') || (fwd ? fwd.split(',')[0]!.trim() : null),
      vercelId: request.headers.get('x-vercel-id'),
    },
    {
      tokenSha256: process.env.FB_TOKEN_SHA256,
      cookieSecret: process.env.FB_COOKIE_SECRET,
      sessionVersion: process.env.FB_SESSION_VERSION,
    },
    { now: () => Date.now(), rate: limiter(), log: (m) => console.error(m) },
  );
  const headers = new Headers(out.headers);
  if (out.kind === 'response') return new Response(out.body === '' ? null : out.body, { status: out.status, headers });
  if (out.kind === 'rewrite') {
    headers.set('x-middleware-rewrite', new URL(out.to, request.url).toString());
    return new Response(null, { headers });
  }
  headers.set('x-middleware-next', '1');
  return new Response(null, { headers });
}
