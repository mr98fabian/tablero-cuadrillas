/**
 * Funciones api/fb/* (núcleo puro server/fb/api.ts) contra Postgres REAL (PGlite + foreman.sql).
 * Cubre: 401 sin cookie, sync idempotente, rechazos visibles (no bucle), aislamiento de un registro
 * venenoso, media-sign con ruta determinista y «ya existe» = éxito, pull y media-url.
 */
import { randomBytes } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { handleMediaSign, handleMediaUrl, handlePing, handlePull, handleSync, type ApiDeps } from '../../server/fb/api';
import { COOKIE_NAME, signSession } from '../../server/fb/session';
import { mediaPath, type SyncResponse } from '../../src/bitacora/shared/protocol';
import { foremanDb } from './helpers/pg';
import { createPgliteFbDb, type PgliteFbDb } from './helpers/pglite-fbdb';

const SECRET = randomBytes(32).toString('base64url');
const env = { cookieSecret: SECRET, sessionVersion: '3' };
const NOW = Date.parse('2026-12-17T20:00:00Z');
let db: PgliteFbDb;
let deps: ApiDeps;
let cookie: string;

const uuid = () => crypto.randomUUID();
const entryRow = (id = uuid(), extra: Record<string, unknown> = {}) => ({
  id, created_at: '2026-12-17T14:00:00.000Z', tipo: 'hecho', texto: 'Peinado de cables listo (ficticio)', transcripcion: null, chips: [],
  zone_key: 'galeria', equipment_key: 'pdu-1', run_id: null, auto: false, client_day: '2026-12-17', by_name: 'Foreman Demo', device_name: 'Android demo', ...extra,
});
const post = (body: unknown, c: string | null = cookie) => ({ method: 'POST', url: '/api/fb/sync', cookie: c, body: JSON.stringify(body) });

beforeAll(async () => {
  db = createPgliteFbDb(await foremanDb());
  deps = { db, now: () => NOW };
  cookie = `${COOKIE_NAME}=${await signSession(SECRET, '3', Math.floor(NOW / 1000))}`;
}, 60_000);

describe('sesión', () => {
  it('ping: 200 con cookie válida; 401 sin cookie o con versión vieja (el cliente pausa la cola)', async () => {
    expect((await handlePing({ method: 'GET', url: '/api/fb/ping', cookie, body: '' }, env, deps)).status).toBe(200);
    expect((await handlePing({ method: 'GET', url: '/api/fb/ping', cookie: null, body: '' }, env, deps)).status).toBe(401);
    const old = `${COOKIE_NAME}=${await signSession(SECRET, '2', Math.floor(NOW / 1000))}`;
    expect((await handlePing({ method: 'GET', url: '/api/fb/ping', cookie: old, body: '' }, env, deps)).status).toBe(401);
  });
  it('todas las funciones de datos exigen la cookie (401) y nunca tocan la DB sin ella', async () => {
    const noDb = { db: null, now: () => NOW };
    for (const h of [handleSync, handlePull, handleMediaSign, handleMediaUrl]) {
      const r = await h({ method: 'POST', url: '/api/fb/x', cookie: null, body: '{}' }, env, noDb);
      expect(r.status).toBe(401);
      expect(r.headers['Cache-Control']).toBe('no-store');
    }
  });
});

describe('POST /api/fb/sync', () => {
  it('(a) sync idempotente: el mismo UUID enviado dos veces = UN registro', async () => {
    const id = uuid();
    const body = { items: [{ t: 'entries', row: entryRow(id) }] };
    const r1 = JSON.parse((await handleSync(post(body), env, deps)).body) as SyncResponse;
    const r2 = JSON.parse((await handleSync(post(body), env, deps)).body) as SyncResponse;
    expect(r1.accepted).toEqual([id]);
    expect(r2.accepted).toEqual([id]);
    const n = await db.pg.query<{ n: number }>('select count(*)::int as n from fb_log_entries where id = $1', [id]);
    expect(n.rows[0]!.n).toBe(1);
  });

  it('inválidos quedan RECHAZADOS y visibles (con motivo), sin bloquear al resto del lote', async () => {
    const good = uuid();
    const body = { items: [
      { t: 'entries', row: entryRow(good) },
      { t: 'entries', row: entryRow(uuid(), { tipo: 'chisme' }) },
      { t: 'entries', row: entryRow('no-es-uuid') },
      { t: 'entries', row: entryRow(uuid(), { texto: '   ' }) },
      { t: 'marks', row: { id: uuid(), run_id: uuid(), sequence_key: 'energ-swgr', revision: 1, orden: 999, accion: 'marcar', done_at: '2026-12-17T14:00:00Z', by_name: null, nota: null, device_name: null, created_at: '2026-12-17T14:00:00Z' } },
    ] };
    const r = JSON.parse((await handleSync(post(body), env, deps)).body) as SyncResponse;
    expect(r.accepted).toEqual([good]);
    expect(r.rejected.map((x) => x.reason)).toEqual(['tipo de entrada inválido', 'id no es UUID', 'falta el texto', 'revisión u orden inválidos']);
  });

  it('un registro que pasa la validación pero Postgres rechaza se aísla; el resto entra', async () => {
    const good = uuid();
    const poison = uuid();
    // client_day con forma válida pero fecha imposible: pasa el regex, Postgres lo rechaza (22008).
    const body = { items: [{ t: 'entries', row: entryRow(good) }, { t: 'entries', row: entryRow(poison, { client_day: '2026-13-45' }) }] };
    const r = JSON.parse((await handleSync(post(body), env, deps)).body) as SyncResponse;
    expect(r.accepted).toEqual([good]);
    expect(r.rejected.map((x) => x.id)).toEqual([poison]);
  });

  it('cuerpo roto o lote demasiado grande → 400 (no 5xx: no se reintenta en bucle)', async () => {
    expect((await handleSync({ method: 'POST', url: '/api/fb/sync', cookie, body: '{' }, env, deps)).status).toBe(400);
    const many = { items: Array.from({ length: 61 }, () => ({ t: 'entries', row: entryRow() })) };
    expect((await handleSync(post(many), env, deps)).status).toBe(400);
  });

  it('caída de la DB (no es error de datos) → 502 para que el cliente reintente con backoff', async () => {
    const broken = { ...db, syncBatch: async () => { throw new Error('ECONNRESET'); } };
    const r = await handleSync(post({ items: [{ t: 'entries', row: entryRow() }] }), env, { db: broken, now: () => NOW });
    expect(r.status).toBe(502);
  });
});

describe('media: binario primero, después entrada+media en una transacción', () => {
  it('media-sign → subir → sync; el reintento con el objeto ya subido es «exists» (éxito) y no duplica', async () => {
    const entryId = uuid();
    const mediaId = uuid();
    const takenAt = '2026-12-17T15:30:00.000Z';
    const bytes = new Uint8Array(2048).fill(7);
    const sign = async () => JSON.parse((await handleMediaSign({ method: 'POST', url: '/api/fb/media-sign', cookie, body: JSON.stringify({ media_id: mediaId, kind: 'foto', mime: 'image/jpeg', bytes: bytes.byteLength, taken_at: takenAt }) }, env, deps)).body);
    const s1 = await sign();
    expect(s1.status).toBe('upload');
    expect(s1.path).toBe(`fb/2026/12/${mediaId}.jpg`);
    expect(s1.path).toBe(mediaPath(mediaId, 'image/jpeg', takenAt));
    expect(s1.url).toContain('token=');

    const mediaRow = { id: mediaId, entry_id: entryId, kind: 'foto', mime: 'image/jpeg', storage_path: s1.path, taken_at: takenAt, bytes: bytes.byteLength, duration_ms: null, device_name: 'd', created_at: takenAt };
    const items = { items: [{ t: 'entries', row: entryRow(entryId, { tipo: 'foto', texto: 'Foto del PDU-1 (ficticio)' }) }, { t: 'media', row: mediaRow }] };
    // Si el cliente se adelanta (sin binario), la entrada y la media se difieren juntas.
    const early = JSON.parse((await handleSync(post(items), env, deps)).body) as SyncResponse;
    expect(early.accepted).toEqual([]);
    expect(early.deferred.map((d) => d.id).sort()).toEqual([entryId, mediaId].sort());

    expect(await db.putObject(s1.path, bytes, 'image/jpeg')).toBe('ok');
    expect(await db.putObject(s1.path, bytes, 'image/jpeg')).toBe('exists'); // Storage sin upsert
    const s2 = await sign();
    expect(s2).toEqual({ status: 'exists', path: s1.path });

    const r = JSON.parse((await handleSync(post(items), env, deps)).body) as SyncResponse;
    expect(r.accepted.sort()).toEqual([entryId, mediaId].sort());
    const again = JSON.parse((await handleSync(post(items), env, deps)).body) as SyncResponse;
    expect(again.accepted.sort()).toEqual([entryId, mediaId].sort());
    const n = await db.pg.query<{ n: number }>('select count(*)::int as n from fb_media where entry_id = $1', [entryId]);
    expect(n.rows[0]!.n).toBe(1);

    const url = JSON.parse((await handleMediaUrl({ method: 'GET', url: `/api/fb/media-url?id=${mediaId}`, cookie, body: '' }, env, deps)).body);
    expect(url.url).toContain(s1.path);
    expect(url.expires_in).toBe(600);
  });

  it('media-sign rechaza formatos fuera del bucket y tamaños > 10 MB (visible, sin reintento)', async () => {
    const sign = async (b: Record<string, unknown>) => JSON.parse((await handleMediaSign({ method: 'POST', url: '/api/fb/media-sign', cookie, body: JSON.stringify({ media_id: uuid(), kind: 'foto', mime: 'image/jpeg', bytes: 10, taken_at: '2026-12-17T15:30:00Z', ...b }) }, env, deps)).body);
    expect((await sign({ mime: 'image/heic' })).code).toBe('mime');
    expect((await sign({ bytes: 11 * 1024 * 1024 })).code).toBe('size');
    expect((await sign({ kind: 'audio' })).code).toBe('invalid');
    expect((await sign({ kind: 'audio', mime: 'audio/webm;codecs=opus' })).status).toBe('upload');
  });
});

describe('GET /api/fb/pull', () => {
  it('trae lo del servidor después del cursor (segundo dispositivo)', async () => {
    const r = JSON.parse((await handlePull({ method: 'GET', url: '/api/fb/pull?since=0&limit=1000', cookie, body: '' }, env, deps)).body);
    expect(r.rows.length).toBeGreaterThan(3);
    const r2 = JSON.parse((await handlePull({ method: 'GET', url: `/api/fb/pull?since=${r.cursor}`, cookie, body: '' }, env, deps)).body);
    expect(r2.rows).toEqual([]);
    expect((await handlePull({ method: 'GET', url: '/api/fb/pull?since=-1', cookie, body: '' }, env, deps)).status).toBe(400);
  });
});
