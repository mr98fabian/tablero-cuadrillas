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
    expect(code).toMatch(/token_hash\s+text not null unique check \(token_hash ~ '\^\[0-9a-f\]\{64\}\$'\)/);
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
