/**
 * Endpoint MCP remoto de CuadrillaOS: https://<dominio>/api/mcp
 * Adaptador fino de Vercel → núcleo puro en server/mcp/handler.ts (probado sin red).
 *
 * Variables de entorno (SOLO en Vercel, nunca con prefijo VITE_ ni en el repo):
 *   SUPABASE_SERVICE_ROLE_KEY  (obligatoria, secreta)
 *   SUPABASE_URL               (opcional; si falta usa VITE_SUPABASE_URL)
 *   MCP_ALLOWED_ORIGINS        (opcional; orígenes de navegador permitidos, separados por coma)
 *   MCP_RATE_LIMIT_PER_MIN     (opcional; por token, por defecto 60)
 */
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { deriveConfirmKey } from '../server/mcp/confirm.js';
import { createSupabaseDb } from '../server/mcp/db.js';
import { DEFAULT_RATE, MAX_BODY_BYTES, handleMcp } from '../server/mcp/handler.js';

function rawBody(req: VercelRequest): string {
  try {
    const b: unknown = req.body;
    if (b === undefined || b === null) return '';
    if (typeof b === 'string') return b;
    if (Buffer.isBuffer(b)) return b.toString('utf8');
    return JSON.stringify(b);
  } catch {
    return '{'; // JSON inválido → el núcleo responde -32700
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const send = (status: number, headers: Record<string, string>, body: string) => {
    for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
    res.status(status).send(body);
  };

  const len = Number(req.headers['content-length'] ?? 0);
  if (len > MAX_BODY_BYTES) {
    return send(413, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Mensaje demasiado grande.' } }));
  }

  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    return send(503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Servidor MCP no configurado.' } }));
  }

  const perMin = Number(process.env.MCP_RATE_LIMIT_PER_MIN);
  const out = await handleMcp(
    {
      method: req.method ?? 'GET',
      url: req.url ?? '/api/mcp',
      headers: req.headers,
      body: req.method === 'POST' ? rawBody(req) : '',
    },
    {
      db: createSupabaseDb(url, key),
      confirmKey: deriveConfirmKey(key),
      allowedOrigins: (process.env.MCP_ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
      rateLimit: Number.isInteger(perMin) && perMin > 0 && perMin <= 1000 ? { limit: perMin, windowSeconds: 60 } : DEFAULT_RATE,
      log: (m) => console.error(m),
    },
  );
  return send(out.status, out.headers, out.body);
}
