/**
 * supabase/foreman.sql ejecutado DE VERDAD en PGlite (Postgres en proceso), aplicado 2 veces.
 * Shim mínimo de Supabase: roles anon/authenticated/service_role y esquema storage (buckets/objects).
 * Prueba: idempotencia del sync (mismo UUID dos veces = un registro), entrada+media atómicas,
 * permisos (nada para anon/authenticated; service_role sin update/delete), pull por cursor y limitador.
 */
import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { FOREMAN_SQL, foremanDb } from './helpers/pg';

const SQL = FOREMAN_SQL;
const CODE = SQL.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
const TABLES = ['fb_sequence_runs', 'fb_step_marks', 'fb_log_entries', 'fb_state_events', 'fb_media', 'fb_day_summaries', 'fb_gate_fails'];

let db: PGlite;
const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

async function asRole<T = Record<string, unknown>>(role: string, q: string, params: unknown[] = []) {
  await db.exec('begin');
  try {
    await db.exec(`set local role ${role}`);
    return (await db.query<T>(q, params)).rows;
  } finally {
    await db.exec('rollback');
  }
}
async function errCode(p: Promise<unknown>) {
  try { await p; return undefined; } catch (e) { return (e as { code?: string }).code; }
}
async function sync(payload: unknown) {
  const r = await db.query<{ r: { accepted: string[]; deferred: { id: string; code: string }[] } }>(
    'select fb_sync_batch($1::jsonb) as r', [JSON.stringify(payload)]);
  return r.rows[0]!.r;
}
const count = async (t: string) => Number((await db.query<{ n: number }>(`select count(*)::int as n from ${t}`)).rows[0]!.n);

const entry = (id: string, extra: Record<string, unknown> = {}) => ({
  id, created_at: '2026-12-17T14:00:00Z', tipo: 'hecho', texto: 'Se terminó el peinado del SWGR-A (ficticio)', chips: [],
  zone_key: 'swgr', equipment_key: 'swgr-a', run_id: null, auto: false, client_day: '2026-12-17', by_name: 'Foreman Demo',
  device_name: 'Android demo', transcripcion: null, ...extra,
});

beforeAll(async () => {
  db = await foremanDb(2); // idempotente: aplicado 2 veces
}, 60_000);

describe('foreman.sql: forma estática', () => {
  it('idempotente (if not exists / or replace) y en archivo propio, sin tocar tablas del organigrama', () => {
    for (const t of TABLES) expect(CODE).toMatch(new RegExp(`create table if not exists ${t}\\b`));
    expect(CODE).not.toMatch(/create table (?!if not exists)/);
    expect(CODE).not.toMatch(/create function /);
    expect(CODE).not.toMatch(/\b(people|profiles|data_version|audit_log|mcp_\w+)\b/);
  });
  it('RLS activada SIN policies; nada de grants a anon/authenticated/public', () => {
    for (const t of TABLES) expect(CODE).toMatch(new RegExp(`alter table ${t}\\s+enable row level security`));
    expect(CODE).not.toMatch(/create policy/i);
    expect(CODE).not.toMatch(/grant [^;]*to [^;]*\b(anon|authenticated|public)\b/i);
  });
  it('el catálogo NO se duplica en tablas (vive solo en src/data)', () => {
    expect(CODE).not.toMatch(/fb_(zones|equipment|sequences|sequence_steps)\b/);
  });
});

describe('foreman.sql: permisos reales', () => {
  it('anon y authenticated no pueden leer ni escribir ninguna tabla fb_* ni llamar a las funciones', async () => {
    for (const role of ['anon', 'authenticated']) {
      for (const t of TABLES) {
        expect(await errCode(asRole(role, `select * from ${t}`)), `${role} ${t}`).toBe('42501');
      }
      expect(await errCode(asRole(role, `select fb_sync_batch('{}'::jsonb)`))).toBe('42501');
      expect(await errCode(asRole(role, `select fb_pull(0, 10)`))).toBe('42501');
      expect(await errCode(asRole(role, `select fb_gate_blocked('k', 600, 10)`))).toBe('42501');
    }
  });
  it('service_role: puede leer e insertar, pero NO update ni delete (append-only)', async () => {
    await sync({ entries: [entry(U(900))] });
    expect((await asRole('service_role', 'select id from fb_log_entries where id = $1', [U(900)])).length).toBe(1);
    expect(await errCode(asRole('service_role', `update fb_log_entries set texto = 'x' where id = '${U(900)}'`))).toBe('42501');
    expect(await errCode(asRole('service_role', `delete from fb_log_entries where id = '${U(900)}'`))).toBe('42501');
    expect(await errCode(asRole('service_role', `delete from fb_step_marks`))).toBe('42501');
    expect((await asRole<{ r: unknown }>('service_role', `select fb_pull(0, 5) as r`)).length).toBe(1);
  });
  it('bucket privado con límite de tamaño y tipos MIME', async () => {
    const b = (await db.query<{ public: boolean; file_size_limit: number; allowed_mime_types: string[] }>(
      `select public, file_size_limit, allowed_mime_types from storage.buckets where id = 'fb-media'`)).rows[0]!;
    expect(b.public).toBe(false);
    expect(Number(b.file_size_limit)).toBe(10 * 1024 * 1024);
    expect(b.allowed_mime_types.sort()).toEqual(['audio/mp4', 'audio/webm', 'image/jpeg', 'image/webp'].sort());
  });
});

describe('fb_sync_batch: idempotente', () => {
  it('mismo UUID dos veces = un registro (en todas las tablas append-only)', async () => {
    const run = { id: U(1), sequence_key: 'energ-swgr', equipment_key: 'swgr-a', revision: 1, started_at: '2026-12-17T13:00:00Z', lead_name: 'Foreman Demo', finished_at: null, device_name: 'd', created_at: '2026-12-17T13:00:00Z' };
    const mark = { id: U(2), run_id: U(1), sequence_key: 'energ-swgr', revision: 1, orden: 1, accion: 'marcar', done_at: '2026-12-17T13:01:00Z', by_name: 'Foreman Demo', nota: null, device_name: 'd', created_at: '2026-12-17T13:01:00Z' };
    const ev = { id: U(3), created_at: '2026-12-17T13:05:00Z', entidad: 'problema', target_id: U(4), evento: 'problema_resuelto', nota: null, by_name: 'Foreman Demo', device_name: 'd' };
    const sum = { id: U(5), day: '2026-12-17', version: 1, generated_at: '2026-12-17T22:00:00Z', by_name: 'Foreman Demo', secciones: { hecho: [] }, texto: 'Resumen', entry_count: 1, device_name: 'd', created_at: '2026-12-17T22:00:00Z' };
    const payload = { runs: [run], marks: [mark], entries: [entry(U(4), { tipo: 'problema' })], events: [ev], summaries: [sum] };
    const before = await Promise.all(TABLES.slice(0, 6).map(count));
    const a = await sync(payload);
    const b = await sync(payload); // reintento idéntico
    const c = await sync({ ...payload, entries: [entry(U(4), { tipo: 'problema', texto: 'versión pisada' })] }); // mismo id, otro contenido
    expect(a.accepted.sort()).toEqual([U(1), U(2), U(3), U(4), U(5)].sort());
    expect(b.accepted.sort()).toEqual(a.accepted.sort()); // los ya existentes también cuentan como aceptados
    expect(c.accepted).toContain(U(4));
    const after = await Promise.all(TABLES.slice(0, 6).map(count));
    expect(after.map((n, i) => n - before[i]!)).toEqual([1, 1, 1, 1, 0, 1]);
    const texto = (await db.query<{ texto: string }>(`select texto from fb_log_entries where id = $1`, [U(4)])).rows[0]!.texto;
    expect(texto).not.toBe('versión pisada'); // do nothing: reintentar nunca pisa
  });

  it('entrada + media: sin el binario en Storage ambas se difieren (nunca media sin entrada ni al revés)', async () => {
    const path = `fb/2026/12/${U(11)}.jpg`;
    const media = { id: U(11), entry_id: U(10), kind: 'foto', mime: 'image/jpeg', storage_path: path, taken_at: '2026-12-17T15:00:00Z', bytes: 1234, duration_ms: null, device_name: 'd', created_at: '2026-12-17T15:00:00Z' };
    const e = entry(U(10), { tipo: 'foto', texto: 'Foto del tablero (ficticio)' });
    const r1 = await sync({ entries: [e], media: [media] });
    expect(r1.accepted).toEqual([]);
    expect(r1.deferred.map((d) => d.id).sort()).toEqual([U(10), U(11)].sort());
    expect(r1.deferred.every((d) => d.code === 'media_missing')).toBe(true);
    expect((await db.query(`select 1 from fb_log_entries where id = $1`, [U(10)])).rows.length).toBe(0);

    await db.query(`insert into storage.objects (bucket_id, name, metadata) values ('fb-media', $1, '{"size": 1234}')`, [path]);
    const r2 = await sync({ entries: [e], media: [media] });
    expect(r2.accepted.sort()).toEqual([U(10), U(11)].sort());
    const r3 = await sync({ entries: [e], media: [media] });
    expect(r3.accepted.sort()).toEqual([U(10), U(11)].sort());
    expect(await db.query(`select count(*)::int n from fb_media where id = $1`, [U(11)]).then((x) => (x.rows[0] as { n: number }).n)).toBe(1);
    const size = await db.query<{ s: number }>(`select fb_media_object_size($1) as s`, [path]);
    expect(Number(size.rows[0]!.s)).toBe(1234);
  });

  it('media de una entrada que ya está en el servidor se acepta sola; media huérfana se rechaza', async () => {
    const path = `fb/2026/12/${U(12)}.m4a`;
    await db.query(`insert into storage.objects (bucket_id, name, metadata) values ('fb-media', $1, '{"size": 99}')`, [path]);
    const media = { id: U(12), entry_id: U(10), kind: 'audio', mime: 'audio/mp4', storage_path: path, taken_at: '2026-12-17T15:10:00Z', bytes: 99, duration_ms: 4000, device_name: 'd', created_at: '2026-12-17T15:10:00Z' };
    expect((await sync({ media: [media] })).accepted).toEqual([U(12)]);
    const orphanPath = `fb/2026/12/${U(13)}.jpg`;
    await db.query(`insert into storage.objects (bucket_id, name, metadata) values ('fb-media', $1, '{"size": 5}')`, [orphanPath]);
    const orphan = { ...media, id: U(13), entry_id: U(999), storage_path: orphanPath, kind: 'foto', mime: 'image/jpeg' };
    const r = await sync({ media: [orphan] });
    expect(r.accepted).toEqual([]);
    expect(r.deferred).toEqual([{ id: U(13), code: 'entry_missing' }]);
  });

  it('constraints: tipo fuera de catálogo, ruta de media no determinista → error de validación (clase 22/23)', async () => {
    expect(await errCode(sync({ entries: [entry(U(20), { tipo: 'chisme' })] }))).toMatch(/^2[23]/);
    const path = `otra/ruta/${U(21)}.jpg`;
    await db.query(`insert into storage.objects (bucket_id, name, metadata) values ('fb-media', $1, '{"size": 5}')`, [path]);
    const bad = { id: U(21), entry_id: U(10), kind: 'foto', mime: 'image/jpeg', storage_path: path, taken_at: '2026-12-17T15:00:00Z', bytes: 5, duration_ms: null, device_name: 'd', created_at: '2026-12-17T15:00:00Z' };
    expect(await errCode(sync({ media: [bad] }))).toMatch(/^2[23]/);
  });
});

describe('fb_pull: cursor para el segundo dispositivo', () => {
  it('devuelve todo lo recibido después del cursor, en orden, y avanza', async () => {
    const all = await db.query<{ r: { rows: { t: string; seq: number; row: { id: string } }[]; cursor: number } }>(`select fb_pull(0, 1000) as r`);
    const { rows, cursor } = all.rows[0]!.r;
    expect(rows.length).toBeGreaterThanOrEqual(8);
    const seqs = rows.map((x) => Number(x.seq));
    expect([...seqs].sort((a, b) => a - b)).toEqual(seqs);
    expect(Number(cursor)).toBe(Math.max(...seqs));
    expect(new Set(rows.map((x) => x.t))).toEqual(new Set(['runs', 'marks', 'entries', 'events', 'media', 'summaries']));
    await sync({ entries: [entry(U(30))] });
    const next = (await db.query<{ r: { rows: { row: { id: string } }[]; cursor: number } }>(`select fb_pull($1, 1000) as r`, [cursor])).rows[0]!.r;
    expect(next.rows.map((x) => x.row.id)).toEqual([U(30)]);
    const page = (await db.query<{ r: { rows: unknown[] } }>(`select fb_pull(0, 3) as r`)).rows[0]!.r;
    expect(page.rows.length).toBe(3);
  });
});

describe('limitador de la puerta (respaldo del WAF)', () => {
  it('cuenta fallos por clave y ventana; bloquea al llegar al límite', async () => {
    const k = 'a'.repeat(64);
    expect((await db.query<{ b: boolean }>(`select fb_gate_blocked($1, 600, 3) as b`, [k])).rows[0]!.b).toBe(false);
    for (let i = 0; i < 3; i++) await db.query(`select fb_gate_fail($1, 600)`, [k]);
    expect((await db.query<{ b: boolean }>(`select fb_gate_blocked($1, 600, 3) as b`, [k])).rows[0]!.b).toBe(true);
    expect((await db.query<{ b: boolean }>(`select fb_gate_blocked($1, 600, 3) as b`, ['b'.repeat(64)])).rows[0]!.b).toBe(false);
  });
});
