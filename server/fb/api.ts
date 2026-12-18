/**
 * Núcleo PURO de las funciones api/fb/* (sin Vercel ni red: la DB entra por el puerto FbDb).
 * Todas exigen la cookie de sesión firmada (la misma que valida el middleware): sin ella → 401.
 */
import {
  baseMime, isUuid, mediaPath, MAX_BATCH_ITEMS, MAX_BODY_BYTES, MAX_MEDIA_BYTES, TABLES, validateItem,
  type MediaSignResponse, type SyncItem, type SyncResponse, type TableName,
} from '../../src/bitacora/shared/protocol.js';
import { isDataError, type FbDb } from './db.js';
import { hasValidSession, type SessionEnv } from './session.js';

export interface ApiRequest {
  method: string;
  url: string;
  cookie: string | null;
  body: string;
}
export interface ApiResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
}
export interface ApiDeps {
  db: FbDb | null;
  now(): number;
  log?(m: string): void;
}

const BASE_HEADERS = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' };
const json = (status: number, data: unknown): ApiResponse => ({ status, headers: { ...BASE_HEADERS }, body: JSON.stringify(data) });
const err = (status: number, code: string, message: string) => json(status, { error: { code, message } });

async function guard(req: ApiRequest, env: SessionEnv, deps: ApiDeps, method: string): Promise<ApiResponse | null> {
  if (!(await hasValidSession(req.cookie, env, deps.now()))) return err(401, 'session', 'Sesión no válida o revocada.');
  if (req.method !== method) return err(405, 'method', 'Método no permitido.');
  if (!deps.db) return err(503, 'config', 'Servidor de la bitácora no configurado.');
  return null;
}

function parse(body: string): unknown {
  if (body.length > MAX_BODY_BYTES) throw new Error('too_big');
  return JSON.parse(body);
}

/** GET /api/fb/ping — valida red Y cookie. El cliente no drena la cola si esto da 401. */
export async function handlePing(req: ApiRequest, env: SessionEnv, deps: ApiDeps): Promise<ApiResponse> {
  if (!(await hasValidSession(req.cookie, env, deps.now()))) return err(401, 'session', 'Sesión no válida o revocada.');
  return json(200, { ok: true, now: new Date(deps.now()).toISOString(), db: !!deps.db });
}

/** Agrupa cada entrada con su media (van juntas o no va ninguna). */
function groups(items: SyncItem[]): SyncItem[][] {
  const byEntry = new Map<string, SyncItem[]>();
  const out: SyncItem[][] = [];
  for (const it of items) {
    if (it.t === 'entries') {
      const g = byEntry.get(it.row.id) ?? [];
      g.unshift(it);
      byEntry.set(it.row.id, g);
    }
  }
  for (const it of items) {
    if (it.t === 'media' && byEntry.has(it.row.entry_id)) byEntry.get(it.row.entry_id)!.push(it);
    else if (it.t !== 'entries') out.push([it]);
  }
  return [...byEntry.values(), ...out];
}

function toPayload(items: SyncItem[]): Partial<Record<TableName, unknown[]>> {
  const p: Partial<Record<TableName, unknown[]>> = {};
  for (const it of items) (p[it.t] ??= []).push(it.row);
  return p;
}

/** POST /api/fb/sync — lote serializado e idempotente (on conflict (id) do nothing). */
export async function handleSync(req: ApiRequest, env: SessionEnv, deps: ApiDeps): Promise<ApiResponse> {
  const g = await guard(req, env, deps, 'POST');
  if (g) return g;
  let raw: unknown;
  try {
    raw = parse(req.body);
  } catch {
    return err(400, 'body', 'Cuerpo inválido o demasiado grande.');
  }
  const items = (raw as { items?: unknown })?.items;
  if (!Array.isArray(items) || items.length > MAX_BATCH_ITEMS) return err(400, 'body', `Se esperan hasta ${MAX_BATCH_ITEMS} registros.`);

  const out: SyncResponse = { accepted: [], deferred: [], rejected: [] };
  const valid: SyncItem[] = [];
  for (const it of items) {
    const why = validateItem(it);
    const id = String((it as { row?: { id?: unknown } })?.row?.id ?? '');
    if (why) out.rejected.push({ id, code: 'invalid', reason: why });
    else valid.push(it as SyncItem);
  }
  if (valid.length === 0) return json(200, out);

  const db = deps.db!;
  try {
    const r = await db.syncBatch(toPayload(valid));
    out.accepted.push(...r.accepted);
    out.deferred.push(...r.deferred);
  } catch (e) {
    if (!isDataError(e)) {
      deps.log?.(`fb-sync: fallo de servidor (${(e as Error).message})`);
      return err(502, 'db', 'La base de datos no respondió. Se reintenta solo.');
    }
    // Un registro venenoso no debe bloquear la cola: se aísla por grupos (entrada+media juntas).
    for (const grp of groups(valid)) {
      try {
        const r = await db.syncBatch(toPayload(grp));
        out.accepted.push(...r.accepted);
        out.deferred.push(...r.deferred);
      } catch (e2) {
        if (!isDataError(e2)) return err(502, 'db', 'La base de datos no respondió. Se reintenta solo.');
        for (const it of grp) out.rejected.push({ id: it.row.id, code: 'invalid', reason: `El servidor lo rechazó (${(e2 as { code?: string }).code ?? 'dato'})` });
      }
    }
  }
  return json(200, out);
}

/** GET /api/fb/pull?since=N&limit=M — lo del servidor (otro dispositivo) después del cursor. */
export async function handlePull(req: ApiRequest, env: SessionEnv, deps: ApiDeps): Promise<ApiResponse> {
  const g = await guard(req, env, deps, 'GET');
  if (g) return g;
  const u = new URL(req.url, 'http://x');
  const since = Number(u.searchParams.get('since') ?? 0);
  const limit = Number(u.searchParams.get('limit') ?? 500);
  if (!Number.isInteger(since) || since < 0 || !Number.isInteger(limit) || limit < 1 || limit > 1000) return err(400, 'query', 'Cursor inválido.');
  try {
    return json(200, await deps.db!.pull(since, limit));
  } catch (e) {
    deps.log?.(`fb-pull: ${(e as Error).message}`);
    return err(502, 'db', 'La base de datos no respondió.');
  }
}

/**
 * POST /api/fb/media-sign {media_id, kind, mime, bytes, taken_at}
 * Ruta determinista; si el objeto ya existe con el mismo tamaño → «exists» (éxito del reintento).
 * Sin upsert: nunca se sobrescribe un binario.
 */
export async function handleMediaSign(req: ApiRequest, env: SessionEnv, deps: ApiDeps): Promise<ApiResponse> {
  const g = await guard(req, env, deps, 'POST');
  if (g) return g;
  let b: Record<string, unknown>;
  try {
    b = parse(req.body) as Record<string, unknown>;
  } catch {
    return err(400, 'body', 'Cuerpo inválido.');
  }
  const mime = typeof b?.mime === 'string' ? baseMime(b.mime) : null;
  const reject = (code: string, reason: string) => json(200, { status: 'rejected', code, reason } satisfies MediaSignResponse);
  if (!isUuid(b?.media_id)) return reject('invalid', 'id no es UUID');
  if (!mime) return reject('mime', 'Formato de archivo no permitido');
  if ((b.kind === 'foto') !== mime.startsWith('image/') || (b.kind !== 'foto' && b.kind !== 'audio')) return reject('invalid', 'Tipo de media inválido');
  if (!Number.isInteger(b.bytes) || (b.bytes as number) < 1 || (b.bytes as number) > MAX_MEDIA_BYTES) return reject('size', 'Archivo vacío o de más de 10 MB');
  if (typeof b.taken_at !== 'string' || Number.isNaN(Date.parse(b.taken_at))) return reject('invalid', 'Fecha inválida');

  const path = mediaPath(b.media_id as string, mime, b.taken_at);
  try {
    const size = await deps.db!.objectSize(path);
    if (size !== null) {
      if (size === b.bytes) return json(200, { status: 'exists', path } satisfies MediaSignResponse);
      return reject('size_mismatch', 'Ya hay otro archivo con ese id y distinto tamaño');
    }
    const url = await deps.db!.signUpload(path);
    return json(200, { status: 'upload', url, path } satisfies MediaSignResponse);
  } catch (e) {
    deps.log?.(`fb-media-sign: ${(e as Error).message}`);
    return err(502, 'storage', 'Storage no respondió. Se reintenta solo.');
  }
}

/** GET /api/fb/media-url?id=<uuid> — URL firmada de lectura de corta duración (10 min). */
export async function handleMediaUrl(req: ApiRequest, env: SessionEnv, deps: ApiDeps): Promise<ApiResponse> {
  const g = await guard(req, env, deps, 'GET');
  if (g) return g;
  const id = new URL(req.url, 'http://x').searchParams.get('id');
  if (!isUuid(id)) return err(400, 'query', 'id inválido.');
  try {
    const path = await deps.db!.mediaPathById(id);
    if (!path) return err(404, 'not_found', 'No existe esa media en el servidor.');
    const url = await deps.db!.signDownload(path, 600);
    if (!url) return err(502, 'storage', 'Storage no firmó la URL.');
    return json(200, { url, expires_in: 600 });
  } catch (e) {
    deps.log?.(`fb-media-url: ${(e as Error).message}`);
    return err(502, 'storage', 'Storage no respondió.');
  }
}

export { TABLES };
