#!/usr/bin/env node
/**
 * Gestión de tokens MCP de CuadrillaOS — LO EJECUTA MIJO (nunca Fabian, nunca el endpoint MCP).
 *
 * Requiere en el entorno (NO en el repo; p. ej. un archivo .env.mcp.local, ignorado por git):
 *   SUPABASE_URL (o VITE_SUPABASE_URL) y SUPABASE_SERVICE_ROLE_KEY
 *
 * Uso:
 *   node --env-file=.env.mcp.local scripts/mcp-token.mjs create --email ricardo@ejemplo.com \
 *        [--scopes read,write] [--label "Muse de Ricardo"] [--expires-days 180]
 *   node --env-file=.env.mcp.local scripts/mcp-token.mjs list
 *   node --env-file=.env.mcp.local scripts/mcp-token.mjs revoke --id <uuid-del-token>
 *
 * El token en claro se imprime UNA SOLA VEZ al crearlo. En la DB solo queda su hash SHA-256.
 * La DB (mcp_issue_token) exige perfil activo y solo permite scope write a perfiles admin.
 */
import { createHash, randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';

export const TOKEN_PREFIX = 'cos_mcp_';
export const generateToken = () => TOKEN_PREFIX + randomBytes(32).toString('base64url');
export const hashToken = (t) => createHash('sha256').update(t, 'utf8').digest('hex');

function parseFlags(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) throw new Error(`Argumento inesperado: ${a}`);
    const v = argv[i + 1];
    if (v === undefined || v.startsWith('--')) throw new Error(`Falta valor para ${a}`);
    out[a.slice(2)] = v;
    i++;
  }
  return out;
}

function env() {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Faltan SUPABASE_URL/VITE_SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY en el entorno.');
  return { base: url.replace(/\/+$/, '') + '/rest/v1', key };
}

async function rest(path, init = {}) {
  const { base, key } = env();
  const r = await fetch(base + path, {
    ...init,
    headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Accept: 'application/json' },
  });
  const text = await r.text();
  if (!r.ok) {
    // Mensaje de Postgres (sin secretos: nunca contiene la clave ni el token).
    let msg = `HTTP ${r.status}`;
    try { msg = JSON.parse(text).message ?? msg; } catch { /* ignorar */ }
    throw new Error(msg);
  }
  return text ? JSON.parse(text) : null;
}

export async function createToken({ email, scopes = 'read,write', label = 'MCP', expiresDays }) {
  if (!email) throw new Error('Falta --email');
  const sc = String(scopes).split(',').map((s) => s.trim()).filter(Boolean);
  if (!sc.length || sc.some((s) => s !== 'read' && s !== 'write')) throw new Error('--scopes debe ser read, write o read,write');
  let expiresAt = null;
  if (expiresDays !== undefined) {
    const n = Number(expiresDays);
    if (!Number.isInteger(n) || n < 1 || n > 3650) throw new Error('--expires-days debe ser un entero entre 1 y 3650');
    expiresAt = new Date(Date.now() + n * 86400000).toISOString();
  }
  const token = generateToken();
  const id = await rest('/rpc/mcp_issue_token', {
    method: 'POST',
    body: JSON.stringify({
      p_email: email,
      p_token_hash: hashToken(token),
      p_hint: token.slice(-4),
      p_label: String(label).slice(0, 80),
      p_scopes: sc,
      p_expires_at: expiresAt,
    }),
  });
  return { id, token, scopes: sc, expiresAt };
}

async function main() {
  const [cmd, ...rest_] = process.argv.slice(2);
  const f = parseFlags(rest_);
  if (cmd === 'create') {
    const r = await createToken({ email: f.email, scopes: f.scopes, label: f.label, expiresDays: f['expires-days'] });
    process.stderr.write(`Token creado (id ${r.id}, scopes ${r.scopes.join('+')}, expira ${r.expiresAt ?? 'nunca'}).\n`);
    process.stderr.write('Se muestra UNA SOLA VEZ. Entrégalo por un canal privado y no lo guardes en el repo ni en chats.\n\n');
    process.stdout.write(r.token + '\n');
  } else if (cmd === 'list') {
    const rows = await rest('/mcp_tokens?select=id,user_id,hint,label,scopes,created_at,expires_at,revoked_at,last_used_at&order=created_at.desc');
    for (const t of rows ?? []) {
      const state = t.revoked_at ? 'REVOCADO' : t.expires_at && Date.parse(t.expires_at) <= Date.now() ? 'EXPIRADO' : 'activo';
      console.log(`${t.id}  …${t.hint ?? '????'}  ${state}  [${(t.scopes ?? []).join('+')}]  ${t.label ?? ''}  usuario=${t.user_id}  último uso=${t.last_used_at ?? 'nunca'}`);
    }
  } else if (cmd === 'revoke') {
    if (!/^[0-9a-f-]{36}$/i.test(f.id ?? '')) throw new Error('Falta --id <uuid> (usa «list» para verlo)');
    const ok = await rest('/rpc/mcp_revoke_token', { method: 'POST', body: JSON.stringify({ p_token_id: f.id }) });
    console.log(ok ? 'Token revocado.' : 'No se encontró un token activo con ese id.');
  } else {
    console.log('Uso: mcp-token.mjs create --email <correo> [--scopes read,write] [--label texto] [--expires-days N] | list | revoke --id <uuid>');
    process.exitCode = cmd ? 1 : 0;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(`Error: ${e instanceof Error ? e.message : 'desconocido'}`);
    process.exitCode = 1;
  });
}
