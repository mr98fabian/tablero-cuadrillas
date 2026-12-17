/**
 * SyncNet en proceso: el cliente habla con los handlers REALES (server/fb/api.ts) y Postgres REAL (PGlite).
 * Simula red caída, 401 y «el servidor guardó pero la respuesta se perdió».
 */
import { handleMediaSign, handlePing, handlePull, handleSync, type ApiDeps } from '../../../server/fb/api';
import { NetError, type SyncNet } from '../../../src/bitacora/core/sync';
import type { PgliteFbDb } from './pglite-fbdb';

export interface Knobs {
  online: boolean;
  cookie: string | null;
  /** El servidor procesa el próximo sync pero la respuesta no llega (corte de WiFi justo después). */
  loseNextSyncResponse: boolean;
  calls: { sync: number; upload: number; sign: number };
}

export function inprocNet(db: PgliteFbDb, env: { cookieSecret: string; sessionVersion: string }, now: () => number): SyncNet & { knobs: Knobs } {
  const knobs: Knobs = { online: true, cookie: null, loseNextSyncResponse: false, calls: { sync: 0, upload: 0, sign: 0 } };
  const deps: ApiDeps = { db, now };
  const send = async (h: typeof handleSync, method: string, url: string, body = '') => {
    if (!knobs.online) throw new NetError('offline', 'Sin red');
    const r = await h({ method, url, cookie: knobs.cookie, body }, env, deps);
    if (r.status === 401) throw new NetError('unauthorized', 'Sesión revocada');
    if (r.status >= 500) throw new NetError('server', `HTTP ${r.status}`);
    return JSON.parse(r.body);
  };
  return {
    knobs,
    async ping() {
      if (!knobs.online) return 'offline';
      const r = await handlePing({ method: 'GET', url: '/api/fb/ping', cookie: knobs.cookie, body: '' }, env, deps);
      return r.status === 401 ? 'unauthorized' : 'ok';
    },
    async mediaSign(m) { knobs.calls.sign++; return send(handleMediaSign, 'POST', '/api/fb/media-sign', JSON.stringify(m)); },
    async upload(url, blob, mime) {
      if (!knobs.online) throw new NetError('offline', 'Sin red');
      knobs.calls.upload++;
      const path = decodeURIComponent(new URL(url).pathname.replace(/^\/upload\/sign\/fb-media\//, ''));
      return db.putObject(path, new Uint8Array(await blob.arrayBuffer()), mime);
    },
    async sync(items) {
      knobs.calls.sync++;
      const out = await send(handleSync, 'POST', '/api/fb/sync', JSON.stringify({ items }));
      if (knobs.loseNextSyncResponse) { knobs.loseNextSyncResponse = false; throw new NetError('offline', 'Respuesta perdida'); }
      return out;
    },
    async pull(since, limit) { return send(handlePull, 'GET', `/api/fb/pull?since=${since}&limit=${limit}`); },
  };
}
