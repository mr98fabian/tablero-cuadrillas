/**
 * Servidor LOCAL de pruebas que emula el despliegue de Vercel para la Bitácora (solo dev/e2e, nunca producción):
 *   - estáticos de dist/ (organigrama) y dist/f/ (bitácora), con el 404 text/plain de Vercel;
 *   - /f y /f/*  → núcleo REAL del middleware (server/fb/gate.ts);
 *   - /api/fb/*  → núcleo REAL de las funciones (server/fb/api.ts) sobre Postgres REAL (PGlite + supabase/foreman.sql);
 *   - /__storage/* → Storage emulado (URL firmada de subida, sin upsert; descarga firmada);
 *   - /__admin/*  → conteos del servidor y rotación del token (equivale a cambiar env + redeploy).
 * Uso: npm run build (o los dos vite build) y luego:
 *   npx esbuild scripts/fb-local-server.ts --bundle --platform=node --format=esm --packages=external --outfile=node_modules/.cache/fb-local-server.mjs
 *   FB_LOCAL_TOKEN=<token de prueba> node node_modules/.cache/fb-local-server.mjs
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { handleMediaSign, handleMediaUrl, handlePing, handlePull, handleSync, type ApiRequest } from '../server/fb/api';
import { handleGate, type GateEnv } from '../server/fb/gate';
import { sha256Hex } from '../server/fb/session';
import { foremanDb } from '../tests/fb/helpers/pg';
import { createPgliteFbDb } from '../tests/fb/helpers/pglite-fbdb';

const PORT = Number(process.env.PORT ?? 4180);
const ROOT = process.env.FB_DIST ?? join(process.cwd(), 'dist'); // FB_DIST: servir otro build (p. ej. la línea base de main)
const BASE = `http://localhost:${PORT}`;
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json',
};

const token = process.env.FB_LOCAL_TOKEN;
if (!token || token.length < 32) throw new Error('FB_LOCAL_TOKEN (≥32 caracteres) es obligatorio');
const env: Required<GateEnv> = { tokenSha256: await sha256Hex(token), cookieSecret: randomBytes(32).toString('base64url'), sessionVersion: '1' };
const db = createPgliteFbDb(await foremanDb(), `${BASE}/__storage`);
let failApi = false; // /__admin/fail-api: simula 503 del servidor
let reqId = 0;

function send(res: ServerResponse, status: number, headers: Record<string, string>, body: string | Buffer | Uint8Array = '') {
  res.writeHead(status, { 'x-vercel-id': `local::${++reqId}`, ...headers });
  res.end(body);
}
const vercel404 = (res: ServerResponse) =>
  send(res, 404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=0, must-revalidate' }, `The page could not be found\n\nNOT_FOUND\n\nlocal::${reqId + 1}\n`);

function serveStatic(res: ServerResponse, urlPath: string, extra: Record<string, string> = {}) {
  let p = normalize(decodeURIComponent(urlPath)).replace(/^(\.\.[/\\])+/, '');
  if (p.endsWith('/')) p += 'index.html';
  const file = join(ROOT, p);
  if (!file.startsWith(ROOT) || !existsSync(file) || !statSync(file).isFile()) return vercel404(res);
  const sw = p.endsWith('sw.js') ? { 'Cache-Control': 'no-cache' } : {};
  send(res, 200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', ...sw, ...extra }, readFileSync(file));
}

async function body(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return Buffer.concat(chunks);
}

const API = { ping: handlePing, sync: handleSync, pull: handlePull, 'media-sign': handleMediaSign, 'media-url': handleMediaUrl } as const;

createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', BASE);
    const path = url.pathname;

    if (path === '/f' || path.startsWith('/f/')) {
      const out = await handleGate(
        { method: req.method ?? 'GET', url: url.href, cookie: req.headers.cookie ?? null, ip: req.socket.remoteAddress ?? null, vercelId: `local::${reqId + 1}` },
        env, { now: () => Date.now(), rate: { blocked: (k) => db.gateBlocked(k, 600, 20), fail: (k) => db.gateFail(k, 600) } },
      );
      if (out.kind === 'response') return send(res, out.status, out.headers, out.body);
      if (out.kind === 'rewrite') return serveStatic(res, out.to, out.headers);
      return serveStatic(res, path, out.headers);
    }

    const api = /^\/api\/fb\/([a-z-]+)$/.exec(path);
    if (api) {
      const h = API[api[1] as keyof typeof API];
      if (!h) return vercel404(res);
      if (failApi) return send(res, 503, { 'Content-Type': 'application/json' }, '{"error":"simulado"}');
      const r: ApiRequest = { method: req.method ?? 'GET', url: url.pathname + url.search, cookie: req.headers.cookie ?? null, body: (await body(req)).toString('utf8') };
      const out = await h(r, env, { db, now: () => Date.now(), log: (m) => console.error(m) });
      return send(res, out.status, out.headers, out.body);
    }

    const up = /^\/__storage\/upload\/sign\/fb-media\/(.+)$/.exec(path);
    if (up && req.method === 'PUT') {
      const p = decodeURIComponent(up[1]!);
      if (url.searchParams.get('token') !== db.tokenFor(p)) return send(res, 400, { 'Content-Type': 'application/json' }, '{"statusCode":"403","error":"invalid signature"}');
      const mime = String(req.headers['content-type'] ?? '');
      if (!['image/jpeg', 'image/webp', 'audio/mp4', 'audio/webm'].includes(mime)) return send(res, 400, { 'Content-Type': 'application/json' }, '{"statusCode":"415","error":"invalid_mime_type"}');
      const r = await db.putObject(p, new Uint8Array(await body(req)), mime);
      if (r === 'exists') return send(res, 400, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }, '{"statusCode":"409","error":"Duplicate","message":"The resource already exists"}');
      return send(res, 200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }, JSON.stringify({ Key: `fb-media/${p}` }));
    }
    const dl = /^\/__storage\/object\/fb-media\/(.+)$/.exec(path);
    if (dl) {
      const bytes = db.readObject(decodeURIComponent(dl[1]!));
      return bytes ? send(res, 200, { 'Content-Type': 'application/octet-stream' }, bytes) : vercel404(res);
    }

    if (path === '/__admin/counts') {
      const out: Record<string, number> = {};
      for (const [k, t] of Object.entries({ runs: 'fb_sequence_runs', marks: 'fb_step_marks', entries: 'fb_log_entries', events: 'fb_state_events', media: 'fb_media', summaries: 'fb_day_summaries' })) {
        out[k] = (await db.pg.query<{ n: number }>(`select count(*)::int n from ${t}`)).rows[0]!.n;
      }
      const dup = await db.pg.query<{ n: number }>(`select count(*)::int n from (select texto, created_at from fb_log_entries group by 1,2 having count(*) > 1) x`);
      out.duplicados_texto_hora = dup.rows[0]!.n;
      return send(res, 200, { 'Content-Type': 'application/json' }, JSON.stringify(out));
    }
    if (path === '/__admin/rotate' && req.method === 'POST') {
      // Equivale a: FB_TOKEN_SHA256 nuevo + FB_SESSION_VERSION+1 + redeploy.
      const nuevo = (await body(req)).toString('utf8').trim();
      if (nuevo.length < 32) return send(res, 400, {}, 'token corto');
      env.tokenSha256 = await sha256Hex(nuevo);
      env.sessionVersion = String(Number(env.sessionVersion) + 1);
      return send(res, 200, { 'Content-Type': 'application/json' }, JSON.stringify({ sessionVersion: env.sessionVersion }));
    }
    if (path === '/__admin/fail-api' && req.method === 'POST') {
      failApi = (await body(req)).toString() === '1';
      return send(res, 200, {}, String(failApi));
    }

    if (path.startsWith('/api/')) return vercel404(res);
    return serveStatic(res, path === '/' ? '/index.html' : path);
  } catch (e) {
    console.error(e);
    send(res, 500, { 'Content-Type': 'text/plain' }, 'error local');
  }
}).listen(PORT, () => console.log(`fb-local-server en ${BASE}`));
