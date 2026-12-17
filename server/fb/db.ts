/**
 * Puerto de datos de la Bitácora (servidor). Los handlers (api.ts) solo conocen esta interfaz.
 * Implementación real: PostgREST + Storage de Supabase con la clave de servidor, por fetch directo
 * (sin supabase-js: lo usa también el middleware). La lógica vive en SQL (supabase/foreman.sql).
 */
import type { TableName } from '../../src/bitacora/shared/protocol.js';

export const BUCKET = 'fb-media';

export class DbError extends Error {
  constructor(message: string, readonly code: string | null, readonly status: number) {
    super(message);
  }
}

/** Errores de datos (no de red ni de servidor): clase 22 (dato), 23 (integridad), 42501 (permiso). */
export const isDataError = (e: unknown) =>
  e instanceof DbError && !!e.code && (/^2[23]/.test(e.code) || e.code === '42501');

export interface PullPage {
  rows: { t: TableName; seq: number; row: Record<string, unknown> }[];
  cursor: number;
}

export interface FbDb {
  syncBatch(payload: Partial<Record<TableName, unknown[]>>): Promise<{ accepted: string[]; deferred: { id: string; code: string }[] }>;
  pull(since: number, limit: number): Promise<PullPage>;
  objectSize(path: string): Promise<number | null>;
  signUpload(path: string): Promise<string>;
  signDownload(path: string, seconds: number): Promise<string | null>;
  mediaPathById(id: string): Promise<string | null>;
  gateBlocked(key: string, windowS: number, limit: number): Promise<boolean>;
  gateFail(key: string, windowS: number): Promise<void>;
}

export function createSupabaseFbDb(baseUrl: string, serviceKey: string, fetchFn: typeof fetch = fetch): FbDb {
  const url = baseUrl.replace(/\/+$/, '');
  const auth = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` };

  async function call(path: string, init: RequestInit): Promise<unknown> {
    const r = await fetchFn(`${url}${path}`, { ...init, headers: { ...auth, 'Content-Type': 'application/json', ...(init.headers ?? {}) } });
    const text = await r.text();
    let json: unknown = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* cuerpo no JSON */ }
    if (!r.ok) {
      const j = (json ?? {}) as { code?: string; message?: string; error?: string; statusCode?: string };
      throw new DbError(j.message ?? j.error ?? `HTTP ${r.status}`, j.code ?? j.statusCode ?? null, r.status);
    }
    return json;
  }
  const rpc = (fn: string, args: Record<string, unknown>) => call(`/rest/v1/rpc/${fn}`, { method: 'POST', body: JSON.stringify(args) });
  const enc = (p: string) => p.split('/').map(encodeURIComponent).join('/');

  return {
    async syncBatch(payload) {
      return (await rpc('fb_sync_batch', { p: payload })) as Awaited<ReturnType<FbDb['syncBatch']>>;
    },
    async pull(since, limit) {
      return (await rpc('fb_pull', { p_since: since, p_limit: limit })) as PullPage;
    },
    async objectSize(path) {
      const v = await rpc('fb_media_object_size', { p_path: path });
      return v === null || v === undefined ? null : Number(v);
    },
    async signUpload(path) {
      const d = (await call(`/storage/v1/object/upload/sign/${BUCKET}/${enc(path)}`, { method: 'POST', body: '{}' })) as { url?: string };
      if (!d?.url || !d.url.includes('token=')) throw new DbError('Storage no devolvió URL firmada', null, 502);
      return `${url}/storage/v1${d.url}`;
    },
    async signDownload(path, seconds) {
      const d = (await call(`/storage/v1/object/sign/${BUCKET}/${enc(path)}`, { method: 'POST', body: JSON.stringify({ expiresIn: seconds }) })) as { signedURL?: string };
      return d?.signedURL ? encodeURI(`${url}/storage/v1${d.signedURL}`) : null;
    },
    async mediaPathById(id) {
      const rows = (await call(`/rest/v1/fb_media?id=eq.${encodeURIComponent(id)}&select=storage_path`, { method: 'GET' })) as { storage_path: string }[];
      return rows?.[0]?.storage_path ?? null;
    },
    async gateBlocked(key, windowS, limit) {
      return (await rpc('fb_gate_blocked', { p_key: key, p_window_s: windowS, p_limit: limit })) === true;
    },
    async gateFail(key, windowS) {
      await rpc('fb_gate_fail', { p_key: key, p_window_s: windowS });
    },
  };
}
