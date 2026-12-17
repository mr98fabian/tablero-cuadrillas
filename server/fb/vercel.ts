/** Adaptador común Vercel → núcleo puro (server/fb/api.ts) para las funciones api/fb/*. */
import type { VercelRequest, VercelResponse } from '@vercel/node';
import type { ApiDeps, ApiRequest, ApiResponse } from './api.js';
import { createSupabaseFbDb } from './db.js';
import type { SessionEnv } from './session.js';

type Handler = (req: ApiRequest, env: SessionEnv, deps: ApiDeps) => Promise<ApiResponse>;

function rawBody(req: VercelRequest): string {
  const b: unknown = req.body;
  if (b === undefined || b === null) return '';
  if (typeof b === 'string') return b;
  if (Buffer.isBuffer(b)) return b.toString('utf8');
  try { return JSON.stringify(b); } catch { return '{'; }
}

export async function runFbApi(req: VercelRequest, res: VercelResponse, handler: Handler): Promise<void> {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const out = await handler(
    { method: req.method ?? 'GET', url: req.url ?? '/', cookie: req.headers.cookie ?? null, body: req.method === 'POST' ? rawBody(req) : '' },
    { cookieSecret: process.env.FB_COOKIE_SECRET, sessionVersion: process.env.FB_SESSION_VERSION },
    { db: url && key ? createSupabaseFbDb(url, key) : null, now: () => Date.now(), log: (m) => console.error(m) },
  );
  for (const [k, v] of Object.entries(out.headers)) res.setHeader(k, v);
  res.status(out.status).send(out.body);
}
