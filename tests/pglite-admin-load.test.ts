/**
 * Carga admin contra el esquema REAL (supabase/schema.sql aplicado 2 veces + mcp.sql) en PGlite.
 * Shim mínimo de Supabase: roles anon/authenticated/service_role, auth.users, auth.uid() desde
 * request.jwt.claim.sub (como PostgREST), publicación supabase_realtime.
 * Ejecuta exactamente las consultas que hace el cliente (RPC y respaldo versionado).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { ADMIN_PEOPLE_COLUMNS } from '../src/lib/repository';

const root = join(__dirname, '..');
const sql = (f: string) => readFileSync(join(root, 'supabase', f), 'utf8');

const ADMIN = '11111111-1111-1111-1111-111111111111';
const OWNER = '22222222-2222-2222-2222-222222222222';
const VIEWER = '33333333-3333-3333-3333-333333333333';
const INACTIVE = '44444444-4444-4444-4444-444444444444';

let db: PGlite;

/** Ejecuta como PostgREST: rol + claims locales a la transacción; siempre rollback. */
async function as<T = Record<string, unknown>>(role: 'anon' | 'authenticated', uid: string | null, query: string): Promise<T[]> {
  await db.exec('begin');
  try {
    await db.exec(`set local role ${role}`);
    if (uid) await db.query(`select set_config('request.jwt.claim.sub', $1, true)`, [uid]);
    return (await db.query<T>(query)).rows;
  } finally {
    await db.exec('rollback');
  }
}

async function errCode(p: Promise<unknown>): Promise<string | undefined> {
  try { await p; return undefined; } catch (e) { return (e as { code?: string }).code; }
}

beforeAll(async () => {
  db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(`
    create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    create schema auth;
    create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}');
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to anon, authenticated, service_role;
    grant usage on schema public to anon, authenticated, service_role;
    create publication supabase_realtime;
  `);
  await db.exec(sql('schema.sql'));
  await db.exec(sql('schema.sql')); // idempotente: aplicado 2 veces como en producción
  await db.exec(sql('mcp.sql'));
  await db.exec(`
    insert into auth.users (id, email) values
      ('${ADMIN}', 'ricardopinto@usuarios.ricardocuadrilla.com'), ('${OWNER}', 'owner@test'), ('${VIEWER}', 'viewer@test'), ('${INACTIVE}', 'x@test');
    update profiles set rol = 'admin',  activo = true  where user_id = '${ADMIN}';
    update profiles set rol = 'owner',  activo = true  where user_id = '${OWNER}';
    update profiles set rol = 'viewer', activo = true  where user_id = '${VIEWER}';
    update profiles set rol = 'admin',  activo = false where user_id = '${INACTIVE}';
  `);
  // 69 filas restauradas (como RESTAURAR-…sql: inserts con triggers ⇒ data_version sube 69)
  const vals = [`('root','Jefatura','jefatura','',null,'[]')`];
  for (let i = 1; i <= 68; i++) {
    const sup = i <= 8;
    vals.push(`('p${i}','Persona ${i}','${sup ? 'super' : 'journeyman'}','','${sup ? 'root' : `p${1 + (i % 8)}`}','[{"type":"Badge de sitio","expires":null}]')`);
  }
  await db.exec(`insert into people (id, name, role, title, parent_id, certs) values ${vals.join(',')}`);
}, 60_000);

describe('schema.sql real: carga del admin con 69 filas restauradas', () => {
  it('data_version subió con la restauración y people tiene 69', async () => {
    const [{ n }] = (await db.query<{ n: number }>('select count(*)::int as n from people')).rows as [{ n: number }];
    expect(n).toBe(69);
    const [{ v }] = (await db.query<{ v: number }>('select version::int as v from data_version where id = 1')).rows as [{ v: number }];
    expect(v).toBe(70); // 1 inicial + 69 inserts
  });

  it('admin: get_people_admin() ⇒ version numérica + 69 personas con teléfono/certs', async () => {
    const [{ d }] = await as<{ d: { version: number; people: Array<Record<string, unknown>> } }>('authenticated', ADMIN, 'select get_people_admin() as d');
    expect(d.version).toBe(70);
    expect(d.people).toHaveLength(69);
    expect(Object.keys(d.people[0]!).sort()).toEqual(ADMIN_PEOPLE_COLUMNS.split(',').sort());
  });

  it('owner: get_people_admin() también', async () => {
    const [{ d }] = await as<{ d: { people: unknown[] } }>('authenticated', OWNER, 'select get_people_admin() as d');
    expect(d.people).toHaveLength(69);
  });

  it('respaldo del cliente (consultas exactas) funciona con los grants/RLS del schema: admin ve 69 + versión', async () => {
    const v1 = await as<{ version: number }>('authenticated', ADMIN, 'select version from data_version where id = 1');
    const ppl = await as('authenticated', ADMIN, `select ${ADMIN_PEOPLE_COLUMNS} from people order by id`);
    expect(v1).toHaveLength(1);
    expect(Number(v1[0]!.version)).toBe(70);
    expect(ppl).toHaveLength(69);
  });

  it('perfil inactivo: get_people_admin 42501, data_version invisible (⇒ SIN_VERSION, nunca «0 personas» hidratado)', async () => {
    expect(await errCode(as('authenticated', INACTIVE, 'select get_people_admin()'))).toBe('42501');
    expect(await as('authenticated', INACTIVE, 'select version from data_version where id = 1')).toHaveLength(0);
    expect(await as('authenticated', INACTIVE, 'select id from people')).toHaveLength(0);
  });

  it('viewer: data_version visible pero people 0 por RLS ⇒ por eso el respaldo es SOLO admin/owner', async () => {
    expect(await as('authenticated', VIEWER, 'select version from data_version where id = 1')).toHaveLength(1);
    expect(await as('authenticated', VIEWER, 'select id from people')).toHaveLength(0);
    expect(await errCode(as('authenticated', VIEWER, 'select get_people_admin()'))).toBe('42501');
  });

  it('anon: sin get_people_admin; observador por get_people_public sin teléfonos ni badges', async () => {
    expect(await errCode(as('anon', null, 'select get_people_admin()'))).toBe('42501');
    const [{ d }] = await as<{ d: Array<{ phone: unknown; certs: Array<{ type: string }> }> }>('anon', null, 'select get_people_public() as d');
    expect(d).toHaveLength(69);
    expect(d.every((p) => p.phone === null && p.certs.every((c) => c.type !== 'Badge de sitio'))).toBe(true);
  });

  it('candado intacto: authenticated (incluso admin) no escribe people directo', async () => {
    expect(await errCode(as('authenticated', ADMIN, `insert into people (id, name, role, title) values ('z', 'Z', 'super', '')`))).toBe('42501');
    expect(await errCode(as('authenticated', ADMIN, `delete from people where id = 'p60'`))).toBe('42501');
  });

  it('agregar por save_people con la versión cargada ⇒ guarda y sube la versión', async () => {
    const rows = await as<{ r: { version: number } }>('authenticated', ADMIN, `
      select save_people(70, '[{"id":"nuevo","name":"Nuevo Ingreso","nickname":null,"role":"journeyman","title":"","parent_id":"p1","building":"301","phone":null,"certs":[],"circuits_assigned":null,"circuits_done":null,"vacant":false}]'::jsonb, array[]::text[], null) as r`);
    expect(Number(rows[0]!.r.version)).toBe(71);
  });

  it('save_people con versión vieja ⇒ 40001 (el baseline del respaldo también queda protegido)', async () => {
    expect(await errCode(as('authenticated', ADMIN, `select save_people(69, '[]'::jsonb, array['p60']::text[], null)`))).toBe('40001');
  });
});

describe('supabase/manual: SQL pendiente de la carga admin', () => {
  const strip = (t: string) => t.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
  const aplicar = sql('manual/APLICAR-get_people_admin-2026-12-14.sql');
  const verificar = sql('manual/VERIFICAR-carga-admin-2026-12-14.sql');
  const fn = (t: string) => {
    const i = t.indexOf('create or replace function get_people_admin()');
    const j = t.indexOf('grant execute on function get_people_admin() to authenticated;', i);
    expect(i).toBeGreaterThan(-1);
    expect(j).toBeGreaterThan(i);
    return t.slice(i, j);
  };

  it('APLICAR es copia exacta de schema.sql §9d (función + grants)', () => {
    expect(fn(aplicar)).toBe(fn(sql('schema.sql')));
  });

  it('APLICAR no toca datos, tablas, RLS ni el candado', () => {
    const body = strip(aplicar).toLowerCase();
    expect(body).not.toMatch(/\b(insert|update|delete|truncate|drop|alter)\b(?! on function)/);
    expect(body).not.toMatch(/policy|save_people|people_mass_delete_guard|grant (select|insert|update|delete)/);
  });

  it('APLICAR es idempotente en PGlite y la carga admin sigue igual', async () => {
    await db.exec(aplicar);
    await db.exec(aplicar);
    const [{ d }] = await as<{ d: { version: number; people: unknown[] } }>('authenticated', ADMIN, 'select get_people_admin() as d');
    expect(d.people).toHaveLength(69);
    expect(await errCode(as('anon', null, 'select get_people_admin()'))).toBe('42501');
  });

  it('VERIFICAR es read-only: sin DDL/DML y termina en rollback', () => {
    const body = strip(verificar).toLowerCase();
    expect(body).not.toMatch(/\b(insert|update|delete|truncate|drop|alter|create|grant|revoke|notify)\b/);
    expect(body).not.toMatch(/\bcommit\b/);
    expect(body.trim().split(/\s+/)).toContain('rollback;');
  });

  it('VERIFICAR corre en PGlite sin error y no cambia nada', async () => {
    const before = (await db.query<{ n: number; v: number }>('select (select count(*)::int from people) n, (select version::int from data_version) v')).rows[0];
    const res = await db.exec(verificar);
    const sim = res.find((r) => r.fields.some((f) => f.name === 'personas'));
    expect(sim?.rows[0]).toMatchObject({ get_my_role: 'admin', personas: 69 });
    const after = (await db.query<{ n: number; v: number }>('select (select count(*)::int from people) n, (select version::int from data_version) v')).rows[0];
    expect(after).toEqual(before);
    expect((await db.query<{ r: string }>('select current_user as r')).rows[0]!.r).not.toBe('authenticated');
  });
});
