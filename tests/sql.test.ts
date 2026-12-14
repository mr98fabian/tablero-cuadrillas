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
    expect(noComments).toMatch(/revoke all on table profiles, people, data_version, audit_log from public, anon, authenticated;/);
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

describe('re-ejecución sobre base existente: get_people_safe() (ERROR 42P13)', () => {
  const create = 'create or replace function get_people_safe()';
  const iCreate = noComments.indexOf(create);
  /** Bloque `do $$ ... end $$;` que contiene el drop de get_people_safe. */
  const iDrop = noComments.search(/drop function %I\.get_people_safe\(\)/);
  const doStart = noComments.lastIndexOf('do $$', iDrop);
  const doBlock = noComments.slice(doStart, noComments.indexOf('end $$;', iDrop) + 7);

  it('existe un drop de get_people_safe y va ANTES de su create', () => {
    expect(iCreate).toBeGreaterThan(-1);
    expect(iDrop, 'drop de get_people_safe').toBeGreaterThan(-1);
    expect(iDrop).toBeLessThan(iCreate);
    expect(doStart).toBeGreaterThan(-1);
    // Nada más entre el bloque del drop y el create (ventana mínima)
    expect(noComments.slice(doStart + doBlock.length, iCreate).trim()).toBe('');
  });

  it('drop condicional: solo si el retorno vivo no es jsonb escalar', () => {
    expect(doBlock).toMatch(/p\.proname = 'get_people_safe'/);
    expect(doBlock).toMatch(/p\.pronargs = 0/);
    expect(doBlock).toMatch(/p\.prorettype <> 'jsonb'::regtype/);
    expect(doBlock).toMatch(/p\.proretset/);
    expect(doBlock).toMatch(/p\.proallargtypes is not null/);
    expect(doBlock).toMatch(/restrict/);
  });

  it('grants de get_people_safe restaurados inmediatamente después del create', () => {
    const fnEnd = noComments.indexOf('$$;', noComments.indexOf('$$', iCreate) + 2) + 3;
    const nextStmt = noComments.indexOf('create or replace function', fnEnd);
    const between = noComments.slice(fnEnd, nextStmt);
    expect(between).toMatch(/^\s*revoke all on function get_people_safe\(\) from public, anon;\s*grant execute on function get_people_safe\(\) to authenticated;\s*$/);
  });

  it('get_people_safe nunca se concede a anon ni a public', () => {
    expect(noComments).not.toMatch(/grant [^;]*get_people_safe[^;]* to [^;]*\b(anon|public)\b/);
  });

  it('no se elimina ninguna otra función/rutina, tabla, schema ni datos', () => {
    const drops = noComments.match(/drop\s+(function|routine|procedure)\b[^;]*/gi) ?? [];
    // get_people_safe (condicional) + can_write/is_active legacy (condicional, sección 6c)
    expect(drops.length).toBe(2);
    expect(drops[0]).toMatch(/get_people_safe/);
    expect(drops[1]).toMatch(/^drop function %s restrict'/);
    expect(noComments).not.toMatch(/drop\s+(table|schema|view|type|publication)\b/i);
    // Único «delete from» permitido: dentro de save_people() (borrado del usuario, guardado por versión y umbral).
    const iSave = noComments.indexOf('create or replace function save_people(');
    const outside = noComments.slice(0, iSave) + noComments.slice(noComments.indexOf('$$;', noComments.indexOf('$$', iSave) + 2));
    expect(outside).not.toMatch(/\btruncate\b|\bdelete\s+from\b/i);
    expect(noComments.match(/\bdelete\s+from\b/gi)?.length).toBe(1);
    expect(noComments).not.toMatch(/drop[^;]*get_my_role/i);
  });

  it('sin CASCADE en ningún drop (solo «on delete cascade» de FKs)', () => {
    const cascades = noComments.match(/.{0,12}\bcascade\b/gi) ?? [];
    for (const c of cascades) expect(c).toMatch(/on delete cascade$/i);
    for (const d of noComments.match(/drop\b[^;]*;/gi) ?? []) expect(d).not.toMatch(/cascade/i);
  });

  it('todo create de trigger/policy va precedido de su drop if exists', () => {
    for (const m of noComments.matchAll(/create (trigger|policy) ("?[\w]+"?) on ([\w.]+)/g)) {
      const [, kind, name, table] = m;
      const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const re = new RegExp(`drop ${kind} if exists ${esc(name)}\\s+on ${esc(table)};`);
      expect(noComments.slice(0, m.index), `${kind} ${name}`).toMatch(re);
    }
  });
});

// ==========================================================================
// Policies legacy y privilegios mínimos (cierre de PR #6 / PR #7)
// ==========================================================================

/** Policies de despliegues anteriores que siguen vivas en Supabase y deben eliminarse. */
const LEGACY: Array<[string, string]> = [
  ['audit_log_select_owner', 'audit_log'],
  ['data_version_select_active', 'data_version'],
  ['people_delete_writer', 'people'],
  ['people_insert_writer', 'people'],
  ['people_update_writer', 'people'],
  ['people_select_active', 'people'],
  ['profiles_owner_write', 'profiles'],
];
const TABLES = ['profiles', 'people', 'data_version', 'audit_log'];

/** Todas las sentencias `create policy ... ;` con su posición. */
const creates = [...noComments.matchAll(/create policy "(\w+)" on (\w+)([\s\S]*?);/g)].map((m) => ({
  name: m[1], table: m[2], body: m[3], text: m[0], index: m.index!,
}));

/** Grants de tabla: { tabla: { grantee: Set(privilegios) } } */
function tableGrants(): Record<string, Record<string, Set<string>>> {
  const out: Record<string, Record<string, Set<string>>> = {};
  for (const m of noComments.matchAll(/\bgrant\s+([^;]*?)\s+on\s+table\s+([^;]*?)\s+to\s+([^;]*?);/gi)) {
    const privs = m[1].split(',').map((x) => x.trim().toLowerCase());
    for (const t of m[2].split(',').map((x) => x.trim())) {
      for (const g of m[3].split(',').map((x) => x.trim().toLowerCase())) {
        out[t] ??= {};
        out[t][g] ??= new Set();
        for (const p of privs) out[t][g].add(p);
      }
    }
  }
  return out;
}

describe('policies legacy eliminadas', () => {
  it('drop if exists explícito de las 7 policies legacy', () => {
    for (const [name, table] of LEGACY) {
      expect(noComments, `drop ${name}`).toMatch(new RegExp(`drop policy if exists "${name}"\\s+on ${table};`));
    }
  });
  it('ninguna policy legacy se crea', () => {
    for (const [name] of LEGACY) expect(noComments).not.toContain(`create policy "${name}"`);
  });
  it('los drops legacy van antes de crear cualquier policy', () => {
    const firstCreate = Math.min(...creates.map((c) => c.index));
    for (const [name] of LEGACY) {
      expect(noComments.indexOf(`drop policy if exists "${name}"`)).toBeLessThan(firstCreate);
    }
  });
  it('ninguna policy usa can_write() ni is_active()', () => {
    for (const c of creates) expect(c.text).not.toMatch(/can_write|is_active/);
  });
});

describe('policies: todas «to authenticated», nunca public/anon', () => {
  it('conjunto exacto de policies creadas', () => {
    expect(creates.map((c) => c.name).sort()).toEqual([
      'audit_log_select', 'data_version_select',
      'people_delete', 'people_insert', 'people_select', 'people_update',
      'profiles_delete_owner', 'profiles_insert_owner', 'profiles_select_all', 'profiles_select_own', 'profiles_update_owner',
    ]);
  });
  it('cada create policy lleva «for <cmd> to authenticated»', () => {
    for (const c of creates) {
      expect(c.body, c.name).toMatch(/^\s*for (select|insert|update|delete) to authenticated\s/);
      expect(c.body, c.name).not.toMatch(/\bto\s+(public|anon)\b/);
    }
  });
  it('update con WITH CHECK explícito (profiles y people)', () => {
    expect(policy('profiles_update_owner')).toMatch(/using \(get_my_role\(\) = 'owner'\)\s*with check \(get_my_role\(\) = 'owner'\)/);
    expect(policy('people_update')).toMatch(/with check \(get_my_role\(\) = 'admin'\)/);
  });
});

describe('people: escritura solo admin; sin select directo para viewer', () => {
  const onPeople = creates.filter((c) => c.table === 'people');
  it('insert/update/delete de people solo admin (ni owner ni rol activo genérico)', () => {
    const writes = onPeople.filter((c) => /for (insert|update|delete)/.test(c.body));
    expect(writes.map((c) => c.name).sort()).toEqual(['people_delete', 'people_insert', 'people_update']);
    for (const c of writes) {
      const exprs = [...c.body.matchAll(/(using|with check) \(([^)]*\)[^)]*)\)/g)];
      expect(exprs.length, c.name).toBeGreaterThan(0);
      for (const m of exprs) expect(m[2], c.name).toBe("get_my_role() = 'admin'");
    }
  });
  it('select de people: una sola policy, owner/admin; nunca viewer ni «is not null»', () => {
    const selects = onPeople.filter((c) => /for select/.test(c.body));
    expect(selects.map((c) => c.name)).toEqual(['people_select']);
    expect(selects[0].body).toMatch(/using \(get_my_role\(\) in \('owner', 'admin'\)\)/);
    expect(selects[0].body).not.toMatch(/viewer|is not null/);
  });
});

describe('privilegios de tabla mínimos', () => {
  const revokeAll = 'revoke all on table profiles, people, data_version, audit_log from public, anon, authenticated;';
  it('revoke amplio de public/anon/authenticated ANTES de cualquier grant de tabla', () => {
    const iRevoke = noComments.indexOf(revokeAll);
    expect(iRevoke).toBeGreaterThan(-1);
    for (const m of noComments.matchAll(/\bgrant\s+[^;]*\s+on\s+table\s+[^;]*;/gi)) {
      expect(m.index!).toBeGreaterThan(iRevoke);
    }
  });
  it('el revoke va después de las policies nuevas (corte a mitad = más cerrado, no más abierto)', () => {
    const iRevoke = noComments.indexOf(revokeAll);
    for (const c of creates) expect(c.index).toBeLessThan(iRevoke);
  });
  it('conjunto EXACTO de grants de tabla', () => {
    const g = tableGrants();
    const flat = Object.fromEntries(
      Object.entries(g).map(([t, byRole]) => [t, Object.fromEntries(Object.entries(byRole).map(([r, s]) => [r, [...s].sort()]))]),
    );
    expect(flat).toEqual({
      // people: escritura SOLO vía save_people() (transaccional, versión, anti-borrado masivo)
      people: { authenticated: ['select'] },
      profiles: { authenticated: ['select', 'update'] },
      data_version: { authenticated: ['select'] },
      audit_log: { authenticated: ['select'] },
    });
  });
  it('ningún grant de TRUNCATE/TRIGGER/REFERENCES/ALL a anon, authenticated o public', () => {
    for (const m of noComments.matchAll(/\bgrant\s+([^;]*?)\s+on\s+([^;]*?)\s+to\s+([^;]*?);/gi)) {
      if (!/\b(anon|authenticated|public)\b/i.test(m[3])) continue;
      expect(m[1], m[0]).not.toMatch(/\b(truncate|trigger|references|all)\b/i);
    }
  });
  it('anon sin grants de tablas ni secuencias', () => {
    expect(noComments).not.toMatch(/grant [^;]* on (table|sequence|all tables|all sequences)[^;]* to [^;]*\banon\b/i);
  });
  it('secuencia identity de audit_log sin privilegios para public/anon/authenticated', () => {
    expect(noComments).toMatch(/pg_get_serial_sequence\(format\('%I\.audit_log', current_schema\(\)\), 'id'\)/);
    expect(noComments).toMatch(/revoke all on sequence %s from public, anon, authenticated/);
    expect(noComments).not.toMatch(/grant [^;]* on sequence/i);
  });
  it('service_role no se toca', () => {
    expect(noComments).not.toMatch(/(grant|revoke)[^;]*service_role/i);
  });
  it('todas las tablas de la app tienen su grant mínimo a authenticated', () => {
    const g = tableGrants();
    for (const t of TABLES) expect(g[t]?.authenticated?.has('select'), t).toBe(true);
  });
});

describe('can_write() / is_active() legacy', () => {
  const iFn = noComments.search(/p\.proname in \('can_write', 'is_active'\)/);
  const doStart = noComments.lastIndexOf('do $$', iFn);
  const block = noComments.slice(doStart, noComments.indexOf('end $$;', iFn) + 7);
  it('bloque condicional sobre pg_depend; drop RESTRICT, nunca CASCADE', () => {
    expect(iFn).toBeGreaterThan(-1);
    expect(block).toMatch(/from pg_depend d/);
    expect(block).toMatch(/d\.refclassid = 'pg_proc'::regclass/);
    expect(block).toMatch(/d\.refobjid = r\.oid/);
    expect(block).toMatch(/if deps is not null then\s*raise warning/);
    expect(block).toMatch(/elsif not r\.can_drop then\s*raise warning '[^']*'[^;]*;\s*else\s*execute format\('drop function %s restrict', r\.sig\);/);
    expect(block).toMatch(/pg_has_role\(p\.proowner, 'MEMBER'\) as can_drop/);
    expect(block).toMatch(/raise warning/);
    expect(block).not.toMatch(/cascade/i);
  });
  it('excluye funciones de extensiones (drop restrict abortaría el script)', () => {
    expect(block).toMatch(/e\.deptype = 'e'/);
  });
  it('va DESPUÉS de eliminar las policies legacy que las usaban', () => {
    for (const [name] of LEGACY) expect(noComments.indexOf(`drop policy if exists "${name}"`)).toBeLessThan(doStart);
  });
  it('no se revoca execute ni se recrean (no romper dependencias desconocidas)', () => {
    expect(noComments).not.toMatch(/(revoke|grant)[^;]*(can_write|is_active)/);
    expect(noComments).not.toMatch(/create (or replace )?function (can_write|is_active)/);
  });
});
