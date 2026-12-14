/**
 * Revisión estática de supabase/mcp.sql y de garantías del servidor MCP que no se pueden
 * ejecutar sin Postgres/Vercel reales (no ejecutan SQL; verifican que el código las declare).
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';

const root = join(__dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');
const sql = read('supabase/mcp.sql');
const code = sql.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');

function fn(name: string): string {
  const i = code.indexOf(`create or replace function ${name}(`);
  expect(i, `función ${name}`).toBeGreaterThan(-1);
  const start = code.indexOf('$$', i);
  return code.slice(i, code.indexOf('$$;', start + 2) + 3);
}

function walkFiles(dir: string): string[] {
  return readdirSync(join(root, dir)).flatMap((f) => {
    const p = join(dir, f);
    return statSync(join(root, p)).isDirectory() ? walkFiles(p) : [p];
  });
}

const TABLES = ['mcp_tokens', 'mcp_rate', 'mcp_audit'];
const FUNCS = ['mcp_person_safe', 'mcp_authenticate', 'mcp_rate_hit', 'mcp_write_person', 'mcp_issue_token', 'mcp_revoke_token'];

describe('mcp.sql: tablas solo servidor', () => {
  it('idempotente: create if not exists / create or replace', () => {
    for (const t of TABLES) expect(code).toMatch(new RegExp(`create table if not exists ${t}\\b`));
    expect(code).not.toMatch(/create table (?!if not exists)/);
    expect(code).not.toMatch(/create function /);
    expect(code).toMatch(/create index if not exists/);
  });
  it('RLS activada y SIN policies; revoke a public/anon/authenticated; sin grants a anon/authenticated', () => {
    for (const t of TABLES) expect(code).toMatch(new RegExp(`alter table ${t}\\s+enable row level security`));
    expect(code).not.toMatch(/create policy/);
    expect(code).toMatch(/revoke all on table mcp_tokens, mcp_rate, mcp_audit from public, anon, authenticated/);
    expect(code).not.toMatch(/grant [^;]*to [^;]*\b(anon|authenticated|public)\b/);
  });
  it('secuencia identity de mcp_audit sin privilegios para public/anon/authenticated', () => {
    expect(code).toMatch(/pg_get_serial_sequence\(format\('%I\.mcp_audit', current_schema\(\)\), 'id'\)/);
    expect(code).toMatch(/revoke all on sequence %s from public, anon, authenticated/);
    expect(code).not.toMatch(/grant [^;]* on sequence/i);
  });
  it('no reintroduce policies legacy, can_write/is_active ni grants amplios de tablas de la app', () => {
    expect(code).not.toMatch(/can_write|is_active/);
    expect(code).not.toMatch(/_writer"|_select_active"|_select_owner"|profiles_owner_write/);
    expect(code).not.toMatch(/\b(grant|revoke)\b[^;]*\bon\s+(table\s+)?(people|profiles|data_version|audit_log)\b/i);
    expect(code).not.toMatch(/\bgrant\s+(all|[^;]*\b(truncate|trigger|references)\b)/i);
  });
  it('tokens: solo hash SHA-256 hex, único (índice), scopes read/write, expiración y revocación', () => {
    expect(code).toMatch(/token_hash\s+text not null constraint mcp_tokens_token_hash_key unique\s+constraint mcp_tokens_token_hash_hex check \(token_hash ~ '\^\[0-9a-f\]\{64\}\$'\)/);
    expect(code).toMatch(/scopes <@ array\['read', 'write'\]/);
    for (const c of ['expires_at', 'revoked_at', 'last_used_at']) expect(fn('mcp_authenticate') + code).toContain(c);
    expect(code).not.toMatch(/\btoken\s+text\b/); // nunca una columna con el token en claro
  });
  it('todas las funciones: security definer + search_path fijo; solo service_role ejecuta', () => {
    for (const f of FUNCS) {
      const body = fn(f);
      if (f !== 'mcp_person_safe') expect(body, f).toMatch(/security definer/);
      expect(body, f).toMatch(/set search_path = public/);
      expect(code).toMatch(new RegExp(`revoke all on function ${f}\\([^)]*\\) from public, anon, authenticated;`));
      expect(code).toMatch(new RegExp(`grant execute on function ${f}\\([^)]*\\) to service_role;`));
    }
  });
});

describe('mcp.sql: reglas impuestas también en SQL', () => {
  it('mcp_person_safe: lista explícita, sin phone ni certs ni to_jsonb', () => {
    const f = fn('mcp_person_safe');
    expect(f).not.toMatch(/phone|certs|to_jsonb|\.\*/);
    for (const c of ['id', 'name', 'role', 'parent_id', 'building', 'vacant']) expect(f).toContain(`'${c}'`);
  });
  it('mcp_write_person: exige token vigente + write + admin activo, whitelist de campos, nunca phone/certs del usuario', () => {
    const f = fn('mcp_write_person');
    expect(f).toMatch(/t\.revoked_at is null/);
    expect(f).toMatch(/t\.expires_at is null or t\.expires_at > now\(\)/);
    expect(f).toMatch(/'write' = any \(t\.scopes\)/);
    expect(f).toMatch(/pr\.rol = 'admin'/);
    expect(f).toMatch(/pr\.activo = true/);
    expect(f).toMatch(/k not in \('name', 'nickname', 'role', 'title', 'parent_id', 'building',\s*'circuits_assigned', 'circuits_done', 'vacant'\)/);
    // insert fija phone null y certs vacíos; update no menciona phone ni certs
    expect(f).toMatch(/null, '\[\]'::jsonb/);
    const upd = f.slice(f.indexOf('update people set'), f.indexOf('returning * into v_after', f.indexOf('update people set')));
    expect(upd).not.toMatch(/phone|certs/);
    expect(f).toMatch(/for update/);
    expect(f).toMatch(/'conflict'/);
    expect(f).toMatch(/insert into mcp_audit/);
    expect(f).toMatch(/mcp_person_safe\(v_after\)/);
  });
  it('mcp_write_person: valida jefe por puesto, super nunca sin jefe, jefatura no se mueve, sin cambio de rol', () => {
    const f = fn('mcp_write_person');
    expect(f).toMatch(/case v_role when 'super' then 'jefatura' when 'gf' then 'super' when 'foreman' then 'gf' else 'foreman' end/);
    expect(f).toMatch(/v_before\.role = 'jefatura'/);
    expect(f).toMatch(/p_values \? 'role'/);
    expect(f).not.toMatch(/delete from people/);
  });
  it('mcp_issue_token: perfil activo y write solo admin; el endpoint no la usa', () => {
    const f = fn('mcp_issue_token');
    expect(f).toMatch(/pr\.activo = true/);
    expect(f).toMatch(/'write' = any \(p_scopes\) and v_rol <> 'admin'/);
    for (const file of ['server/mcp/handler.ts', 'server/mcp/tools.ts', 'server/mcp/db.ts', 'api/mcp.ts']) {
      expect(read(file), file).not.toMatch(/mcp_issue_token|mcp_revoke_token|auth\/v1\/admin|from\('profiles'\)|\/profiles/);
    }
  });
  it('schema.sql del observador no se modificó para el MCP', () => {
    expect(read('supabase/schema.sql')).not.toMatch(/mcp_/);
  });
});

/**
 * Esquema vivo heredado: mcp_tokens/mcp_audit ya existían con otro diseño (nombre, creado_por,
 * args, resultado, detalle, ip; tabla mcp_proposals). CREATE TABLE IF NOT EXISTS no las toca, así
 * que el mcp.sql original "aplicaba" pero las RPC fallaban al ejecutarse (column "hint" does not
 * exist). Estas pruebas habrían cazado ese hueco. Estáticas: no ejecutan SQL.
 */
describe('mcp.sql: esquema heredado (reconciliación no destructiva)', () => {
  const cols = (list: string) => list.split(',').map((c) => c.trim()).filter(Boolean).sort();
  const insertCols = (table: string): string[] => {
    const m = code.match(new RegExp(`insert into ${table}(?: as \\w+)? \\(([^)]*)\\)`));
    expect(m, `insert into ${table}`).not.toBeNull();
    return cols(m![1]);
  };
  const addCols = (table: string) =>
    [...code.matchAll(new RegExp(`alter table ${table} add column if not exists (\\w+)`, 'g'))].map((m) => m[1]);

  it('transacción única y preflight de tipos ANTES de crear o alterar nada', () => {
    expect(code.trim()).toMatch(/^begin;/);
    expect(code.trim()).toMatch(/commit;$/);
    const pre = code.indexOf('abortado sin cambios');
    expect(pre).toBeGreaterThan(-1);
    expect(pre).toBeLessThan(code.indexOf('create table'));
    expect(pre).toBeLessThan(code.indexOf('alter table'));
    expect(code).toMatch(/raise exception 'mcp\.sql: faltan people\/profiles/);
  });

  it('sin operaciones destructivas: nada de drop table/column/function/policy, truncate ni delete de tokens/audit', () => {
    expect(code).not.toMatch(/\bdrop\s+(table|column|schema|function|policy|index|constraint|type|view|sequence|trigger)\b/i);
    expect(code).not.toMatch(/\btruncate\b/i);
    expect(code).not.toMatch(/delete from (mcp_tokens|mcp_audit|mcp_proposals|people|profiles)\b/i);
    expect(code).not.toMatch(/\bnot valid\b/i); // un CHECK not valid se re-evalúa en UPDATE: bloquearía revocar
    expect(code).not.toMatch(/alter column \S+ (set data )?type\b/i); // no convierte tipos vivos
    expect(code).not.toMatch(/update mcp_(tokens|audit) set (?!last_used_at|revoked_at)/); // no reescribe filas heredadas
    // el único "drop" permitido es aflojar NOT NULL de columnas heredadas
    for (const m of code.matchAll(/\bdrop\b[^;']*/gi)) expect(m[0]).toMatch(/^drop not null/);
  });

  it('idempotencia: tablas/índices if not exists, columnas add column if not exists, constraints con guarda por nombre', () => {
    expect(code).not.toMatch(/add column (?!if not exists)/);
    expect(code).not.toMatch(/create (unique )?index (?!if not exists)/);
    for (const c of ['mcp_tokens_token_hash_hex', 'mcp_tokens_scopes_valid', 'mcp_tokens_hint_len', 'mcp_tokens_label_len']) {
      expect(code).toMatch(new RegExp(`conname = '${c}'`));
      expect(code).toMatch(new RegExp(`add constraint ${c}\\b`));
    }
    // cada add constraint va precedido de su comprobación de filas existentes
    for (const m of code.matchAll(/alter table mcp_tokens add constraint (\w+)/g)) {
      const before = code.slice(code.lastIndexOf(`conname = '${m[1]}'`, m.index), m.index);
      expect(before, m[1]).toMatch(/if exists \(select 1 from mcp_tokens/);
    }
  });

  it('reconcilia en tablas preexistentes TODA columna que la API lee o escribe', () => {
    const tokenCols = new Set<string>([
      ...insertCols('mcp_tokens'),
      // alias t = mcp_tokens dentro de las funciones que lo consultan
      ...[...(fn('mcp_authenticate') + fn('mcp_write_person')).matchAll(/\bt\.(\w+)/g)].map((m) => m[1]),
      ...read('scripts/mcp-token.mjs').match(/\/mcp_tokens\?select=([\w,]+)/)![1].split(','),
    ]);
    tokenCols.delete('id'); // id lo comprueba el preflight (PK uuid); no se puede "añadir"
    for (const c of tokenCols) expect(addCols('mcp_tokens'), `mcp_tokens.${c}`).toContain(c);
    for (const c of insertCols('mcp_rate')) expect(addCols('mcp_rate'), `mcp_rate.${c}`).toContain(c);
    for (const c of insertCols('mcp_audit')) expect(addCols('mcp_audit'), `mcp_audit.${c}`).toContain(c);
    expect(addCols('mcp_audit')).toContain('created_at'); // mcp_audit_created_idx
    // columnas añadidas nullable (una NOT NULL nueva fallaría con filas heredadas)
    expect(code).not.toMatch(/add column if not exists [^;]*not null/);
    // y el preflight valida el tipo de cada una (y de id)
    for (const c of [...tokenCols, 'id']) expect(code, `preflight mcp_tokens.${c}`).toMatch(new RegExp(`\\('mcp_tokens', '${c}',`));
    for (const c of insertCols('mcp_audit')) expect(code, `preflight mcp_audit.${c}`).toMatch(new RegExp(`\\('mcp_audit',\\s+'${c}',`));
    for (const c of insertCols('mcp_rate')) expect(code, `preflight mcp_rate.${c}`).toMatch(new RegExp(`\\('mcp_rate',\\s+'${c}',`));
  });

  it('columnas heredadas NOT NULL sin default no rompen los INSERT: lista blanca = columnas de cada INSERT', () => {
    for (const t of ['mcp_tokens', 'mcp_rate', 'mcp_audit']) {
      const m = code.match(new RegExp(`c\\.relname = '${t}'\\s+and a\\.attname in \\(([^)]*)\\)`));
      expect(m, `lista ${t}`).not.toBeNull();
      expect(cols(m![1].replace(/'/g, '')), t).toEqual(insertCols(t));
    }
    expect(code).toMatch(/a\.attnotnull and not a\.atthasdef and a\.attidentity = '' and a\.attgenerated = ''/);
    expect(code).toMatch(/alter table %s alter column %I drop not null/);
    // id/created_at omitidos por los INSERT: default seguro (uuid / identity tras max(id) / now())
    expect(code).toMatch(/alter column id set default gen_random_uuid\(\)/);
    expect(code).toMatch(/alter column id add generated by default as identity/);
    expect(code).toMatch(/setval\(%L, coalesce\(\(select max\(id\) from %s\), 0\) \+ 1, false\)/);
    expect(code).toMatch(/alter column created_at set default now\(\)/);
  });

  it('instalación fresca no depende de columnas heredadas', () => {
    // fuera de literales ('nombre' es un mensaje de error de mcp_write_person, no una columna)
    expect(code.replace(/'[^']*'/g, "''")).not.toMatch(/\b(nombre|creado_por|args|resultado|detalle|ip)\b/);
  });

  it('mcp_proposals: no se crea (la API no la usa) pero toda relación/secuencia/función mcp_* queda cerrada al cliente', () => {
    expect(code).not.toMatch(/create table[^;]*mcp_proposals/);
    for (const f of [...walkFiles('server'), 'api/mcp.ts', 'scripts/mcp-token.mjs']) expect(read(f), f).not.toMatch(/mcp_proposals/);
    expect(code).toMatch(/c\.relname like 'mcp\\_%'/);
    expect(code).toMatch(/execute format\('alter table %s enable row level security', r\.rel\)/);
    expect(code).toMatch(/execute format\('revoke all on table %s from public, anon, authenticated', r\.rel\)/);
    expect(code).toMatch(/execute format\('revoke all on sequence %s from public, anon, authenticated', r\.seq\)/);
    expect(code).toMatch(/p\.proname like 'mcp\\_%'/);
    expect(code).toMatch(/execute format\('revoke all on function %s from public, anon, authenticated', r\.fn\)/);
  });

  it('cada RPC que llaman server/mcp y scripts/mcp-token.mjs existe con EXACTAMENTE esos parámetros', () => {
    const calls: Array<[string, string[]]> = [];
    for (const m of read('server/mcp/db.ts').matchAll(/rpc\('(\w+)',\s*\{([\s\S]*?)\}\)/g)) {
      calls.push([m[1], [...m[2].matchAll(/\b(p_\w+)\s*:/g)].map((k) => k[1])]);
    }
    for (const m of read('scripts/mcp-token.mjs').matchAll(/rest\('\/rpc\/(\w+)',[\s\S]*?JSON\.stringify\(\{([\s\S]*?)\}\)/g)) {
      calls.push([m[1], [...m[2].matchAll(/\b(p_\w+)\s*:/g)].map((k) => k[1])]);
    }
    expect(calls.map((c) => c[0]).sort()).toEqual(['mcp_authenticate', 'mcp_issue_token', 'mcp_rate_hit', 'mcp_revoke_token', 'mcp_write_person']);
    for (const [name, keys] of calls) {
      const head = fn(name).match(/function \w+\(([\s\S]*?)\)\s*returns/);
      expect(head, name).not.toBeNull();
      const params = [...head![1].matchAll(/\b(p_\w+)\s+\w/g)].map((p) => p[1]);
      expect(keys.sort(), name).toEqual(params.sort());
      expect(head![1], `${name} sin defaults: PostgREST exige todos`).not.toMatch(/\bdefault\b/);
    }
  });
});

describe('clave de servidor y bundle', () => {
  const walk = (dir: string): string[] =>
    readdirSync(join(root, dir)).flatMap((f) => {
      const p = join(dir, f);
      return statSync(join(root, p)).isDirectory() ? walk(p) : [p];
    });
  it('el front (src/) nunca menciona la service role ni server/', () => {
    for (const f of walk('src')) {
      const s = read(f);
      expect(s, f).not.toMatch(/SERVICE_ROLE|service_role|server\/mcp/);
    }
  });
  it('la clave se lee sin prefijo VITE_ (Vite solo expone VITE_* al bundle)', () => {
    const api = read('api/mcp.ts');
    expect(api).toMatch(/process\.env\.SUPABASE_SERVICE_ROLE_KEY/);
    expect(api).not.toMatch(/VITE_SUPABASE_SERVICE|VITE_[A-Z_]*ROLE/);
    expect(read('vite.config.ts')).not.toMatch(/envPrefix/);
  });
  it('imports relativos del servidor con extensión .js (ESM en Vercel)', () => {
    const files = [...walk('server'), 'api/mcp.ts', 'src/lib/alerts.ts', 'src/lib/counts.ts', 'src/lib/search.ts', 'src/lib/types.ts'];
    for (const f of files) {
      for (const m of read(f).matchAll(/from '(\.[^']+)'/g)) expect(m[1], `${f}: ${m[1]}`).toMatch(/\.js$/);
    }
  });
  it('el servidor no registra cabeceras, cuerpos ni tokens', () => {
    for (const f of [...walk('server'), 'api/mcp.ts']) {
      const s = read(f);
      expect(s, f).not.toMatch(/console\.(log|info|debug|warn)\(/);
      expect(s, f).not.toMatch(/console\.error\([^)]*(headers|body|token|authorization)/i);
    }
  });
});
