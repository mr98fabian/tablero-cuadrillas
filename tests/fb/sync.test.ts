/**
 * Ciclo offline → online de punta a punta en Node: repositorio local (backend en memoria, misma lógica
 * que IndexedDB) → motor de sync → handlers reales → Postgres real (PGlite + foreman.sql).
 * Conteos exactos local vs servidor; cero duplicados en reintentos, cortes y respuestas perdidas.
 */
import { randomBytes } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { COOKIE_NAME, signSession } from '../../server/fb/session';
import { backoffMs, drain, singleFlight } from '../../src/bitacora/core/sync';
import { memoryBackend } from '../../src/bitacora/db/backend';
import { createRepo, type Repo } from '../../src/bitacora/db/repo';
import { mediaPath } from '../../src/bitacora/shared/protocol';
import { foremanDb } from './helpers/pg';
import { inprocNet } from './helpers/inproc-net';
import { createPgliteFbDb, type PgliteFbDb } from './helpers/pglite-fbdb';

const SECRET = randomBytes(32).toString('base64url');
const env = { cookieSecret: SECRET, sessionVersion: '1' };
let clock = Date.parse('2026-12-17T18:00:00Z');
const now = () => clock;
const TABLES = ['runs', 'marks', 'entries', 'events', 'media', 'summaries'] as const;
const SQL_TABLE = { runs: 'fb_sequence_runs', marks: 'fb_step_marks', entries: 'fb_log_entries', events: 'fb_state_events', media: 'fb_media', summaries: 'fb_day_summaries' };

let db: PgliteFbDb;
let repo: Repo;
let net: ReturnType<typeof inprocNet>;

const uuid = () => crypto.randomUUID();
const ts = (m: number) => new Date(Date.parse('2026-12-17T13:00:00Z') + m * 60000).toISOString();
const base = { by_name: 'Foreman Demo', device_name: 'Galaxy demo' };
const entry = (tipo: string, texto: string | null, m: number, extra = {}) => ({
  id: uuid(), created_at: ts(m), tipo, texto, transcripcion: null, chips: [], zone_key: 'galeria', equipment_key: 'pdu-1', run_id: null, auto: false, client_day: '2026-12-17', ...base, ...extra,
});

async function serverCounts() {
  const out: Record<string, number> = {};
  for (const t of TABLES) out[t] = (await db.pg.query<{ n: number }>(`select count(*)::int n from ${SQL_TABLE[t]}`)).rows[0]!.n;
  return out;
}
async function localCounts(r: Repo = repo) {
  const d = await r.loadAll();
  return Object.fromEntries(TABLES.map((t) => [t, d[t].length]));
}

/** Turno típico creado SIN red: secuencia completa de un equipo, 5 tipos de entrada, foto+voz, problema resuelto, idea y resumen. */
async function turnoOffline(r: Repo) {
  const run = { id: uuid(), sequence_key: 'energ-pdu', equipment_key: 'pdu-1', revision: 1, started_at: ts(0), lead_name: 'Foreman Demo', finished_at: null, device_name: 'Galaxy demo', created_at: ts(0) };
  await r.add('runs', run);
  for (let o = 1; o <= 10; o++) await r.add('marks', { id: uuid(), run_id: run.id, sequence_key: 'energ-pdu', revision: 1, orden: o, accion: 'marcar', done_at: ts(o), nota: null, created_at: ts(o), ...base });
  await r.add('events', { id: uuid(), created_at: ts(11), entidad: 'corrida', target_id: run.id, evento: 'corrida_completada', nota: null, ...base });
  await r.addEntry(entry('hecho', 'Secuencia completada: PDU-1', 11, { auto: true, run_id: run.id }));
  await r.addEntry(entry('hecho', 'Peinado de cable listo', 12));
  const prob = entry('problema', 'Falta tornillería', 13, { chips: ['Falta material'] });
  await r.addEntry(prob);
  const idea = entry('idea', 'Kit de tornillería por PDU', 14);
  await r.addEntry(idea);
  const foto = entry('foto', 'Foto del PDU-1', 15);
  const fotoMedia = { id: uuid(), entry_id: foto.id, kind: 'foto', mime: 'image/jpeg', taken_at: ts(15), bytes: 3000, duration_ms: null, created_at: ts(15), device_name: 'Galaxy demo' };
  await r.addEntry(foto, { row: { ...fotoMedia, storage_path: mediaPath(fotoMedia.id, 'image/jpeg', ts(15)) }, blob: new Blob([new Uint8Array(3000).fill(1)], { type: 'image/jpeg' }) });
  const voz = entry('voz', null, 16);
  const vozMedia = { id: uuid(), entry_id: voz.id, kind: 'audio', mime: 'audio/webm', taken_at: ts(16), bytes: 4096, duration_ms: 12000, created_at: ts(16), device_name: 'Galaxy demo' };
  await r.addEntry(voz, { row: { ...vozMedia, storage_path: mediaPath(vozMedia.id, 'audio/webm', ts(16)) }, blob: new Blob([new Uint8Array(4096).fill(2)], { type: 'audio/webm' }) });
  await r.add('events', { id: uuid(), created_at: ts(17), entidad: 'problema', target_id: prob.id, evento: 'problema_resuelto', nota: null, ...base });
  await r.add('events', { id: uuid(), created_at: ts(18), entidad: 'idea', target_id: idea.id, evento: 'idea_planeada', nota: null, ...base });
  await r.add('summaries', { id: uuid(), day: '2026-12-17', version: 1, generated_at: ts(30), secciones: { hecho: [] }, texto: 'Resumen de prueba', entry_count: 6, created_at: ts(30), ...base });
}

beforeEach(async () => {
  db = createPgliteFbDb(await foremanDb());
  repo = createRepo(memoryBackend(), () => 0.5);
  net = inprocNet(db, env, now);
  net.knobs.cookie = `${COOKIE_NAME}=${await signSession(SECRET, '1', Math.floor(clock / 1000))}`;
}, 60_000);

describe('ciclo offline → online', () => {
  it('sin red no sale nada; al volver la red sincroniza el 100% con conteos idénticos local = servidor', async () => {
    await turnoOffline(repo);
    net.knobs.online = false;
    const off = await drain(repo, net, { now });
    expect(off.status).toBe('offline');
    expect(await repo.pendingCount()).toBe(23); // 1 corrida + 10 marcas + 3 eventos + 6 entradas + 2 media + 1 resumen
    expect(await serverCounts()).toEqual({ runs: 0, marks: 0, entries: 0, events: 0, media: 0, summaries: 0 });

    net.knobs.online = true;
    const on = await drain(repo, net, { now });
    expect(on.status).toBe('ok');
    expect(on.rejected).toBe(0);
    expect(await repo.pendingCount()).toBe(0);
    const local = await localCounts();
    expect(local).toEqual({ runs: 1, marks: 10, entries: 6, events: 3, media: 2, summaries: 1 });
    expect(await serverCounts()).toEqual(local);
    const d = await repo.loadAll();
    for (const t of TABLES) for (const r of d[t]) expect(r._sync, `${t} ${r.id}`).toBe('synced');
    expect(net.knobs.calls.upload).toBe(2);
    expect(db.readObject(d.media[0]!.storage_path)?.byteLength).toBe(d.media[0]!.bytes);
  });

  it('el servidor guardó pero la respuesta se perdió (WiFi que se corta) → reintento sin duplicados', async () => {
    await turnoOffline(repo);
    net.knobs.loseNextSyncResponse = true;
    const r1 = await drain(repo, net, { now });
    expect(r1.status).toBe('offline');
    const mid = await serverCounts();
    expect(Object.values(mid).reduce((a, b) => a + b, 0)).toBeGreaterThan(0); // algo SÍ llegó
    expect(await repo.pendingCount()).toBeGreaterThan(0); // pero el cliente no lo marcó: sin ack no hay ✅
    clock += 10 * 60_000; // pasa el backoff
    const r2 = await drain(repo, net, { now });
    expect(r2.status).toBe('ok');
    expect(await serverCounts()).toEqual(await localCounts());
    expect(await repo.pendingCount()).toBe(0);
    expect(net.knobs.calls.upload).toBe(2); // el binario no se volvió a subir
  });

  it('drenar dos veces seguidas y en paralelo no duplica (single-flight + on conflict do nothing)', async () => {
    await turnoOffline(repo);
    const once = singleFlight(() => drain(repo, net, { now }));
    const [a, b] = await Promise.all([once(), once()]);
    expect(a).toBe(b);
    await drain(repo, net, { now });
    expect(await serverCounts()).toEqual(await localCounts());
  });

  it('subida hecha pero sync caído: el reintento detecta «ya existe» (mismo tamaño) y no re-sube', async () => {
    await turnoOffline(repo);
    const origSync = net.sync;
    net.sync = async () => { throw new (await import('../../src/bitacora/core/sync')).NetError('server', 'HTTP 502'); };
    const r1 = await drain(repo, net, { now });
    expect(r1.status).toBe('retry');
    expect(net.knobs.calls.upload).toBeGreaterThan(0);
    net.sync = origSync;
    // Simula que el teléfono perdió el flag local de «subido» (p. ej. se cerró la app a medio camino).
    const d = await repo.loadAll();
    for (const m of d.media) await repo.setUploaded(m.id, false);
    clock += 60 * 60_000;
    const uploadsBefore = net.knobs.calls.upload;
    const signsBefore = net.knobs.calls.sign;
    const r2 = await drain(repo, net, { now });
    expect(r2.status).toBe('ok');
    expect(net.knobs.calls.sign - signsBefore).toBe(2); // media-sign responde «exists» (mismo tamaño)…
    expect(net.knobs.calls.upload - uploadsBefore).toBe(0); // …y no se vuelve a subir nada
    expect(await serverCounts()).toEqual(await localCounts());
  });

  it('carrera: media-sign dio URL pero el PUT responde «ya existe» → se re-pregunta y cuenta como éxito', async () => {
    const e = entry('foto', 'Foto', 1);
    const mid = uuid();
    const bytes = new Uint8Array(500).fill(9);
    const path = mediaPath(mid, 'image/jpeg', ts(1));
    await repo.addEntry(e, { row: { id: mid, entry_id: e.id, kind: 'foto', mime: 'image/jpeg', storage_path: path, taken_at: ts(1), bytes: 500, duration_ms: null, created_at: ts(1), ...base }, blob: new Blob([bytes]) });
    const realSign = net.mediaSign.bind(net);
    let first = true;
    net.mediaSign = async (m) => {
      const r = await realSign(m);
      if (first && r.status === 'upload') { first = false; await db.putObject(path, bytes, 'image/jpeg'); } // otro intento subió en medio
      return r;
    };
    const r = await drain(repo, net, { now });
    expect(r.status).toBe('ok');
    expect(r.rejected).toBe(0);
    expect(await serverCounts()).toMatchObject({ entries: 1, media: 1 });
  });
});

describe('sesión revocada (C10)', () => {
  it('ping 401 → no se drena nada y la cola queda intacta', async () => {
    await turnoOffline(repo);
    net.knobs.cookie = `${COOKIE_NAME}=${await signSession(SECRET, '0', Math.floor(clock / 1000))}`; // versión vieja
    const r = await drain(repo, net, { now });
    expect(r.status).toBe('revoked');
    expect(net.knobs.calls.sync).toBe(0);
    expect(net.knobs.calls.sign).toBe(0);
    expect(await repo.pendingCount()).toBe(23);
  });
});

describe('rechazos y backoff', () => {
  it('un registro inválido queda RECHAZADO y visible; no se reintenta en bucle ni frena al resto', async () => {
    await repo.addEntry(entry('hecho', 'Bueno', 1));
    await repo.addEntry({ ...entry('hecho', 'x', 2), chips: Array.from({ length: 20 }, () => 'c') });
    const r = await drain(repo, net, { now });
    expect(r.accepted).toBe(1);
    expect(r.rejected).toBe(1);
    const ob = await repo.outbox();
    expect(ob).toHaveLength(1);
    expect(ob[0]!.state).toBe('rejected');
    expect(ob[0]!.lastError).toBe('chips inválidos');
    const d = await repo.loadAll();
    expect(d.entries.find((e) => e._sync === 'rejected')?._err).toBe('chips inválidos');
    const calls = net.knobs.calls.sync;
    await drain(repo, net, { now });
    expect(net.knobs.calls.sync).toBe(calls); // el rechazado no vuelve a salir
  });
  it('media rechazada por formato: la entrada de texto se sincroniza igual y la media queda rechazada', async () => {
    const e = entry('foto', 'Foto rara', 1);
    const mid = uuid();
    await repo.addEntry(e, { row: { id: mid, entry_id: e.id, kind: 'foto', mime: 'image/heic', storage_path: `fb/2026/12/${mid}.heic`, taken_at: ts(1), bytes: 10, duration_ms: null, created_at: ts(1), ...base }, blob: new Blob([new Uint8Array(10)]) });
    const r = await drain(repo, net, { now });
    expect(r.accepted).toBe(1);
    expect(r.rejected).toBe(1);
    expect((await serverCounts()).entries).toBe(1);
    expect((await serverCounts()).media).toBe(0);
  });
  it('backoff exponencial con jitter y tope de 5 min', () => {
    expect(backoffMs(1, 1)).toBe(2000);
    expect(backoffMs(2, 1)).toBe(4000);
    expect(backoffMs(3, 1)).toBe(8000);
    expect(backoffMs(30, 1)).toBe(300_000);
    expect(backoffMs(3, 0)).toBe(4000);
  });
});

describe('segundo dispositivo', () => {
  it('otro teléfono con el link ve todo lo sincronizado (pull), con los mismos conteos', async () => {
    await turnoOffline(repo);
    await drain(repo, net, { now });
    const repo2 = createRepo(memoryBackend());
    const r = await drain(repo2, net, { now });
    expect(r.pulled).toBe(23);
    expect(await localCounts(repo2)).toEqual(await serverCounts());
    expect(await repo2.pendingCount()).toBe(0);
    const d2 = await repo2.loadAll();
    expect(d2.media.every((m) => m._uploaded && !m._hasBlob)).toBe(true); // el binario se pide con URL firmada al verlo
    // Repetir el pull no duplica.
    await repo2.setCursor(0);
    await drain(repo2, net, { now });
    expect(await localCounts(repo2)).toEqual(await serverCounts());
  });
});
