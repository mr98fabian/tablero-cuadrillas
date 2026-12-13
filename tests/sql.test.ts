/**
 * Pruebas de texto/estructura sobre supabase/schema.sql.
 * No hay Postgres local: NO ejecutan SQL; verifican que el esquema declare las garantías.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';

const sql = readFileSync(join(__dirname, '..', 'supabase', 'schema.sql'), 'utf8');
const noComments = sql.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');

/** Cuerpo de `create or replace function <name>()` hasta el cierre `$$;`. */
function fn(name: string): string {
  const i = noComments.indexOf(`create or replace function ${name}()`);
  expect(i, `función ${name}`).toBeGreaterThan(-1);
  return noComments.slice(i, noComments.indexOf('$$;', noComments.indexOf('$$', i) + 2) + 3);
}
/** Sentencia `create policy "<name>" ...;` */
function policy(name: string): string {
  const i = noComments.indexOf(`create policy "${name}"`);
  expect(i, `policy ${name}`).toBeGreaterThan(-1);
  return noComments.slice(i, noComments.indexOf(';', i) + 1);
}

describe('get_people_public()', () => {
  const f = fn('get_people_public');
  it('security definer, search_path fijo, stable, devuelve jsonb', () => {
    expect(f).toMatch(/security definer/);
    expect(f).toMatch(/set search_path = public/);
    expect(f).toMatch(/returns jsonb/);
  });
  it('lista explícita de columnas: sin to_jsonb(p) ni p.*', () => {
    expect(f).not.toMatch(/to_jsonb\s*\(\s*p\s*\)/);
    expect(f).not.toMatch(/p\.\*/);
    expect(f).not.toMatch(/created_at|updated_at/);
    for (const c of ['id', 'name', 'nickname', 'role', 'title', 'parent_id', 'building', 'certs', 'circuits_assigned', 'circuits_done', 'vacant']) {
      expect(f).toContain(`'${c}'`);
    }
  });
  it("phone siempre null (nunca p.phone) y certs sin 'Badge de sitio'", () => {
    expect(f).toMatch(/'phone',\s*null/);
    expect(f).not.toMatch(/p\.phone/);
    expect(f).toContain("'Badge de sitio'");
  });
  it('no exige sesión (anon puede ejecutarla) y es idempotente', () => {
    expect(f).not.toMatch(/auth\.uid\(\)/);
    expect(noComments).toMatch(/revoke all on function get_people_public\(\) from public/);
    expect(noComments).toMatch(/grant execute on function get_people_public\(\) to anon, authenticated/);
  });
});

describe('get_people_safe() sigue cerrada a anon', () => {
  it('revoke a anon y grant solo a authenticated', () => {
    expect(noComments).toMatch(/revoke all on function get_people_safe\(\) from public, anon/);
    expect(noComments).toMatch(/grant execute on function get_people_safe\(\) to authenticated/);
  });
});

describe('RLS: anon sin acceso a tablas', () => {
  it('ninguna policy menciona anon ni usa «using (true)»', () => {
    const policies = noComments.match(/create policy[\s\S]*?;/g) ?? [];
    expect(policies.length).toBeGreaterThan(0);
    for (const p of policies) {
      expect(p).not.toMatch(/\banon\b/);
      expect(p).not.toMatch(/using\s*\(\s*true\s*\)|with check\s*\(\s*true\s*\)/);
      expect(p).not.toMatch(/\bto\s+public\b/);
    }
  });
  it('revoke de tablas a anon', () => {
    expect(noComments).toMatch(/revoke all on table profiles, people, data_version, audit_log from anon/);
  });
  it('RLS activo en las 4 tablas', () => {
    for (const t of ['profiles', 'people', 'data_version', 'audit_log']) {
      expect(noComments).toMatch(new RegExp(`alter table ${t}\\s+enable row level security`));
    }
  });
  it('no se concede nada de tablas a anon', () => {
    expect(noComments).not.toMatch(/grant [^;]* on (table )?(profiles|people|data_version|audit_log)[^;]* to [^;]*anon/);
  });
});

describe('people: escritura solo admin; owner lee', () => {
  it('insert/update/delete = solo admin', () => {
    expect(policy('people_insert')).toMatch(/get_my_role\(\) = 'admin'/);
    expect(policy('people_update')).toMatch(/using \(get_my_role\(\) = 'admin'\)/);
    expect(policy('people_update')).toMatch(/with check \(get_my_role\(\) = 'admin'\)/);
    expect(policy('people_delete')).toMatch(/get_my_role\(\) = 'admin'/);
    for (const n of ['people_insert', 'people_update', 'people_delete']) {
      expect(policy(n)).not.toMatch(/owner/);
    }
  });
  it('select people: owner y admin (recuperación/respaldo)', () => {
    expect(policy('people_select')).toMatch(/in \('owner', 'admin'\)/);
  });
  it('profiles: gestión solo owner (recuperación)', () => {
    for (const n of ['profiles_insert_owner', 'profiles_update_owner', 'profiles_delete_owner', 'profiles_select_all']) {
      expect(policy(n)).toMatch(/get_my_role\(\) = 'owner'/);
    }
  });
  it('data_version solo con rol activo; audit_log owner/admin', () => {
    expect(policy('data_version_select')).toMatch(/get_my_role\(\) is not null/);
    expect(policy('audit_log_select')).toMatch(/in \('owner', 'admin'\)/);
  });
  it('handle_new_user crea profile inactivo viewer (invitaciones)', () => {
    const f = fn('handle_new_user');
    expect(f).toMatch(/'viewer',\s*false/);
  });
});
