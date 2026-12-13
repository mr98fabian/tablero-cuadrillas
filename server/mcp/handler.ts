/**
 * Servidor MCP mínimo, sin estado, transporte Streamable HTTP (spec 2025-06-18):
 * un solo endpoint; cada mensaje JSON-RPC 2.0 llega por POST y se responde con JSON
 * (application/json). GET/DELETE → 405 (no hay stream SSE ni sesiones).
 *
 * Orden de defensa (denegación por defecto): método → Origin → credenciales en la URL →
 * Content-Type → tamaño → Accept → token Bearer → perfil/scopes → rate limit → JSON-RPC.
 * Ninguna respuesta lleva token, stack, ni detalle de por qué falló la autenticación.
 */
import type { McpDb } from './db.js';
import { scrubOut } from './safe.js';
import { bearerFrom, hashToken } from './token.js';
import { callTool, listTools, type Caller } from './tools.js';

export interface HttpReq {
  method: string;
  /** Ruta + query tal como llega (p. ej. "/api/mcp?x=1"). */
  url: string;
  /** Cabeceras en minúsculas (como las da Node). */
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

export interface HttpRes {
  status: number;
  headers: Record<string, string>;
  body: string;
}

export interface McpDeps {
  db: McpDb;
  confirmKey: Buffer;
  now?: () => number;
  /** Orígenes de navegador permitidos. Sin Origin (clientes no-navegador) se acepta. */
  allowedOrigins?: string[];
  rateLimit?: { limit: number; windowSeconds: number };
  /** Log mínimo (nunca recibe tokens, cabeceras ni cuerpos). */
  log?: (msg: string) => void;
}

export const SUPPORTED_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'] as const;
export const LATEST_VERSION = '2025-06-18';
export const MAX_BODY_BYTES = 64 * 1024;
export const DEFAULT_RATE = { limit: 60, windowSeconds: 60 };
export const SERVER_INFO = { name: 'cuadrilla-os', title: 'CuadrillaOS', version: '1.0.0' };

const INSTRUCTIONS =
  'Organigrama de cuadrillas de CuadrillaOS. Las herramientas de lectura no cambian nada. ' +
  'Las de escritura (solo Ricardo) funcionan en dos pasos: primero sin «confirmacion» para ver la vista previa; ' +
  'resume el cambio a Ricardo, pide su «sí» explícito y solo entonces repite con el código. ' +
  'Nunca hay teléfonos ni badges en este servidor. No se pueden crear cuentas, usuarios ni tokens.';

const BASE_HEADERS = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };

const json = (status: number, body: unknown, extra: Record<string, string> = {}): HttpRes => ({
  status,
  headers: { ...BASE_HEADERS, ...extra },
  body: JSON.stringify(body),
});
const rpcError = (status: number, id: unknown, code: number, message: string, extra: Record<string, string> = {}) =>
  json(status, { jsonrpc: '2.0', id: id ?? null, error: { code, message } }, extra);
const empty = (status: number, extra: Record<string, string> = {}): HttpRes => ({ status, headers: { 'Cache-Control': 'no-store', ...extra }, body: '' });

const UNAUTHORIZED = () => rpcError(401, null, -32001, 'No autorizado.', { 'WWW-Authenticate': 'Bearer' });

const header = (h: HttpReq['headers'], k: string): string | undefined => {
  const v = h[k];
  return Array.isArray(v) ? v[0] : v;
};

/** ¿La URL trae algo que parezca una credencial? (el token JAMÁS va en query string) */
function credentialInUrl(url: string): boolean {
  const q = url.indexOf('?');
  if (q < 0) return false;
  const query = url.slice(q + 1);
  if (/cos_mcp_/i.test(decodeSafe(query))) return true;
  for (const part of query.split('&')) {
    const k = decodeSafe(part.split('=')[0] ?? '');
    if (/token|auth|bearer|key|secret|pass|cred/i.test(k)) return true;
  }
  return false;
}
function decodeSafe(s: string): string {
  try {
    return decodeURIComponent(s.replace(/\+/g, ' '));
  } catch {
    return s;
  }
}

async function authenticate(req: HttpReq, db: McpDb, now: number): Promise<Caller | null> {
  const token = bearerFrom(header(req.headers, 'authorization'));
  if (!token) return null;
  const rec = await db.authenticate(hashToken(token));
  if (!rec) return null;
  if (rec.revokedAt) return null;
  if (rec.expiresAt && !(Date.parse(rec.expiresAt) > now)) return null;
  if (!rec.activo || !rec.rol || !['owner', 'admin', 'viewer'].includes(rec.rol)) return null;
  const scopes = new Set(rec.scopes);
  const canWrite = scopes.has('write') && rec.rol === 'admin';
  const canRead = scopes.has('read') || canWrite;
  if (!canRead) return null;
  return { tokenId: rec.tokenId, userId: rec.userId, rol: rec.rol, canRead, canWrite };
}

export async function handleMcp(req: HttpReq, deps: McpDeps): Promise<HttpRes> {
  const now = (deps.now ?? Date.now)();
  const log = deps.log ?? (() => {});
  try {
    if (req.method !== 'POST') return empty(405, { Allow: 'POST' });

    const origin = header(req.headers, 'origin');
    if (origin && !(deps.allowedOrigins ?? []).includes(origin)) return rpcError(403, null, -32000, 'Origen no permitido.');

    if (credentialInUrl(req.url)) return rpcError(400, null, -32000, 'No envíes credenciales en la URL. Usa la cabecera Authorization: Bearer.');

    const ctype = header(req.headers, 'content-type') ?? '';
    if (!/^application\/json\b/i.test(ctype.trim())) return rpcError(415, null, -32000, 'Content-Type debe ser application/json.');

    if (Buffer.byteLength(req.body ?? '', 'utf8') > MAX_BODY_BYTES) return rpcError(413, null, -32000, 'Mensaje demasiado grande.');

    const accept = header(req.headers, 'accept');
    if (accept && !/application\/json|application\/\*|\*\/\*/i.test(accept)) return rpcError(406, null, -32000, 'El cliente debe aceptar application/json.');

    const caller = await authenticate(req, deps.db, now);
    if (!caller) return UNAUTHORIZED();

    const rate = deps.rateLimit ?? DEFAULT_RATE;
    if (!(await deps.db.rateHit(caller.tokenId, rate.windowSeconds, rate.limit)))
      return rpcError(429, null, -32000, 'Demasiadas peticiones. Espera un momento.', { 'Retry-After': String(rate.windowSeconds) });

    let msg: unknown;
    try {
      msg = JSON.parse(req.body);
    } catch {
      return rpcError(400, null, -32700, 'JSON no válido.');
    }
    if (Array.isArray(msg)) return rpcError(400, null, -32600, 'No se admiten lotes JSON-RPC.');
    if (!msg || typeof msg !== 'object' || (msg as { jsonrpc?: unknown }).jsonrpc !== '2.0')
      return rpcError(400, null, -32600, 'Petición JSON-RPC no válida.');

    const m = msg as { id?: unknown; method?: unknown; params?: unknown };
    // Notificaciones (sin id) y respuestas del cliente (sin method): se aceptan sin cuerpo.
    if (typeof m.method !== 'string' || m.id === undefined) return empty(202);
    if (!(typeof m.id === 'string' || (typeof m.id === 'number' && Number.isFinite(m.id))))
      return rpcError(400, null, -32600, 'Id JSON-RPC no válido.');
    const id = m.id;

    if (m.method !== 'initialize') {
      const pv = header(req.headers, 'mcp-protocol-version');
      if (pv && !(SUPPORTED_VERSIONS as readonly string[]).includes(pv)) return rpcError(400, id, -32600, 'Versión de protocolo no soportada.');
    }

    const params = m.params && typeof m.params === 'object' && !Array.isArray(m.params) ? (m.params as Record<string, unknown>) : {};
    const ok = (result: unknown) => json(200, { jsonrpc: '2.0', id, result: scrubOut(result) });

    switch (m.method) {
      case 'initialize': {
        const asked = params.protocolVersion;
        const protocolVersion = typeof asked === 'string' && (SUPPORTED_VERSIONS as readonly string[]).includes(asked) ? asked : LATEST_VERSION;
        return ok({ protocolVersion, capabilities: { tools: { listChanged: false } }, serverInfo: SERVER_INFO, instructions: INSTRUCTIONS });
      }
      case 'ping':
        return ok({});
      case 'tools/list':
        return ok({ tools: listTools(caller) });
      case 'tools/call': {
        const name = params.name;
        const args = params.arguments ?? {};
        if (typeof name !== 'string' || !args || typeof args !== 'object' || Array.isArray(args))
          return rpcError(200, id, -32602, 'Parámetros no válidos.');
        const r = await callTool(name, args as Record<string, unknown>, { db: deps.db, caller, confirmKey: deps.confirmKey, now });
        return ok({ content: [{ type: 'text', text: r.text }], isError: r.isError === true });
      }
      default:
        return rpcError(200, id, -32601, 'Método no encontrado.');
    }
  } catch (e) {
    // Sin stack ni mensaje interno hacia el cliente; al log solo el tipo de error.
    log(`mcp: error interno (${e instanceof Error ? e.name : 'desconocido'})`);
    return rpcError(500, null, -32603, 'Error interno. Intenta de nuevo más tarde.');
  }
}
