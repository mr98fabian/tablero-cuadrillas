/**
 * Garantías SQL del guardado seguro (schema.sql §9), MCP sin title null y el script de
 * restauración manual. Sin Postgres local: pruebas de texto/estructura (no ejecutan SQL).
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MASS_DELETE_FRACTION, MASS_DELETE_MAX } from '../src/lib/syncPlan';

const root = join(__dirname, '..');
const strip = (s: string) => s.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
const schema = strip(readFileSync(join(root, 'supabase', 'schema.sql'), 'utf8'));
const mcp = strip(readFileSync(join(root, 'supabase', 'mcp.sql'), 'utf8'));
const RESTORE = 'RESTAURAR-incidente-2026-12-people-desde-audit-73-141.sql';
const restoreRaw = readFileSync(join(root, 'supabase', 'manual', RESTORE), 'utf8');
const restore = strip(restoreRaw);

function body(src: string, head: string): string {
  const i = src.indexOf(head);
  expect(i, head).toBeGreaterThan(-1);
  return src.slice(i, src.indexOf('$$;', src.indexOf('$$', i) + 2) + 3);
}

describe('schema.sql §9: title NOT NULL', () => {
  it("backfill '' + default '' + not null", () => {
    expect(schema).toMatch(/update people set title = '' where title is null;/);
    expect(schema).toMatch(/alter table people alter column title set default '';/);
    expect(schema).toMatch(/alter table people alter column title set not null;/);
  });
});

describe('regla de borrado masivo: una sola, espejo en el cliente', () => {
  const f = body(schema, 'create or replace function people_delete_needs_confirm(');
  it('constantes iguales a src/lib/syncPlan.ts', () => {
    expect(f).toContain(`p_n > ${MASS_DELETE_MAX}`);
    expect(f).toContain(`p_n * ${Math.round(1 / MASS_DELETE_FRACTION)} >`);
    expect(f).toMatch(/p_n >= coalesce\(p_total, 0\)/);
  });
});

describe('trigger por sentencia anti-borrado masivo (todas las rutas)', () => {
  it('after delete, for each statement, con tabla de transición', () => {
    expect(schema).toMatch(/create trigger people_mass_delete_guard\s+after delete on people\s+referencing old table as deleted_rows\s+for each statement/);
  });
  it('solo se salta con la confirmación del número exacto en la transacción', () => {
    const f = body(schema, 'create or replace function people_mass_delete_guard()');
    expect(f).toMatch(/people_delete_needs_confirm\(v_n, v_n \+ v_remaining\)/);
    expect(f).toMatch(/current_setting\('cuadrilla\.mass_delete_ok', true\)/);
    expect(f).toMatch(/is distinct from v_n::text/);
    expect(f).toMatch(/raise exception 'borrado_masivo_bloqueado'/);
  });
});

describe('get_people_admin(): personas + versión en una instantánea', () => {
  const f = body(schema, 'create or replace function get_people_admin()');
  it('solo admin/owner activos; nunca «vacío» silencioso', () => {
    expect(f).toMatch(/security definer/);
    expect(f).toMatch(/get_my_role\(\) not in \('admin', 'owner'\)/);
    expect(f).toMatch(/errcode = '42501'/);
    expect(f).toMatch(/'version'/);
    expect(f).toMatch(/'title',\s+coalesce\(p\.title, ''\)/);
  });
  it('grants: authenticated, nunca anon', () => {
    expect(schema).toMatch(/revoke all on function get_people_admin\(\) from public, anon;/);
    expect(schema).toMatch(/grant execute on function get_people_admin\(\) to authenticated;/);
  });
});

describe('save_people(): transaccional, versión, validación, guard', () => {
  const f = body(schema, 'create or replace function save_people(');
  it('solo admin activo', () => {
    expect(f).toMatch(/get_my_role\(\) is distinct from 'admin'/);
  });
  it('exige baseline y bloquea data_version antes de escribir; rechaza versión distinta (40001)', () => {
    const iLock = f.indexOf('for update');
    expect(f).toMatch(/if p_base_version is null then/);
    expect(iLock).toBeGreaterThan(-1);
    expect(f).toMatch(/v_version <> p_base_version/);
    expect(f).toMatch(/errcode = '40001'/);
    expect(iLock).toBeLessThan(f.indexOf('insert into people'));
  });
  it('valida id/nombre/rol/autojefe/duplicados y aplica la regla masiva antes de escribir', () => {
    for (const re of [/coalesce\(btrim\(e ->> 'name'\), ''\) = ''/, /not in \('jefatura', 'super', 'gf', 'foreman', 'journeyman', 'apprentice'\)/, /id_duplicado/, /id_en_upsert_y_delete/, /people_delete_needs_confirm\(v_del, v_total\)/, /p_confirm_deletes is distinct from v_del/]) {
      expect(f).toMatch(re);
    }
    expect(f.indexOf('people_delete_needs_confirm')).toBeLessThan(f.indexOf('insert into people'));
  });
  it("NOT NULL: title/building/certs/vacant nunca null", () => {
    expect(f).toMatch(/coalesce\(e ->> 'title', ''\)/);
    expect(f).toMatch(/coalesce\(e ->> 'building', ''\)/);
    expect(f).toMatch(/else '\[\]'::jsonb end/);
    expect(f).toMatch(/coalesce\(\(e ->> 'vacant'\)::boolean, false\)/);
  });
  it('upserts antes que deletes; chequeo de ciclos al final', () => {
    expect(f.indexOf('insert into people')).toBeLessThan(f.indexOf('delete from people'));
    expect(f.indexOf('delete from people')).toBeLessThan(f.indexOf('ciclo_de_jefes'));
  });
  it('grants: authenticated, nunca anon/public', () => {
    expect(schema).toMatch(/revoke all on function save_people\(bigint, jsonb, text\[\], integer\) from public, anon;/);
    expect(schema).toMatch(/grant execute on function save_people\(bigint, jsonb, text\[\], integer\) to authenticated;/);
  });
  it('people sin insert/update/delete directo para authenticated (cliente viejo falla cerrado)', () => {
    expect(schema).toMatch(/revoke insert, update, delete on table people from authenticated;/);
    expect(schema).not.toMatch(/grant [^;]*\b(insert|update|delete)\b[^;]* on table people\b/);
  });
});

describe('MCP: title nunca null', () => {
  const f = body(mcp, 'create or replace function mcp_write_person(');
  it("insert y update coalesce(title, '')", () => {
    expect(f).toMatch(/coalesce\(p_values ->> 'title', ''\),/);
    expect(f).toMatch(/then coalesce\(p_values ->> 'title', ''\)/);
    expect(f).not.toMatch(/v_role, p_values ->> 'title',/);
  });
  it('MCP no tiene ninguna operación de borrado', () => {
    expect(f).not.toMatch(/\bdelete\b/i);
    const tools = readFileSync(join(root, 'server', 'mcp', 'tools.ts'), 'utf8');
    expect(tools).not.toMatch(/op: 'delete'/);
    expect(tools).not.toMatch(/title = [^;]*\|\| null/);
  });
});

describe('restauración manual (no se ejecuta sola)', () => {
  it('vive fuera de schema/mcp y ninguno la referencia como paso automático', () => {
    expect(readdirSync(join(root, 'supabase'))).not.toContain(RESTORE);
    expect(schema).not.toMatch(/RESTAURAR|_restore/);
    expect(mcp).not.toMatch(/RESTAURAR|_restore/);
    expect(restoreRaw).toMatch(/NO ES UNA MIGRACIÓN/);
  });
  it('UNA transacción, termina en commit explícito y con lock', () => {
    expect(restore.trim().startsWith('begin;')).toBe(true);
    expect(restore.trim().endsWith('commit;')).toBe(true);
    expect(restore.match(/\bbegin;/g)).toHaveLength(1);
    expect(restore).toMatch(/lock table people in share row exclusive mode;/);
  });
  it('aborta si people no está vacía, si no hay 69 deletes / 69 ids distintos o snapshots incompletos', () => {
    expect(restore).toMatch(/if v_people <> 0 then/);
    expect(restore).toMatch(/from audit_log where id between 73 and 141/);
    expect(restore).toMatch(/v_rows <> 69 or v_deletes <> 69 or v_distinct <> 69/);
    expect(restore).toMatch(/antes ->> 'id' is distinct from entidad_id/);
    expect(restore).toMatch(/coalesce\(btrim\(antes ->> 'name'\), ''\) = ''/);
  });
  it("mapea columnas reales, title '' y preserva ids", () => {
    expect(restore).toMatch(/jsonb_populate_record\(null::people, a\.antes\)/);
    expect(restore).toMatch(/title\s+= coalesce\(title, ''\)/);
    expect(restore).toMatch(/insert into people select \* from _restore;/);
  });
  it('verifica jefes dentro del conjunto, ciclos, y al final 69/distinct/huérfanos/NOT NULL del catálogo', () => {
    expect(restore).toMatch(/parent_id fuera del conjunto restaurado/);
    expect(restore).toMatch(/ciclo de jefes/);
    expect(restore).toMatch(/v_count <> 69 or v_distinct <> 69/);
    expect(restore).toMatch(/v_orphans <> 0/);
    expect(restore).toMatch(/a\.attnotnull/);
  });
  it('no borra, no trunca, no toca data_version ni audit_log a mano', () => {
    expect(restore).not.toMatch(/\bdelete\s+from\b|\btruncate\b|\bdrop\s+table\b/i);
    expect(restore).not.toMatch(/update\s+(data_version|audit_log)|insert\s+into\s+(data_version|audit_log)/i);
  });
});
