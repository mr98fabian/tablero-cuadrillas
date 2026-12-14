/**
 * Servidor MCP (server/mcp/*): transporte, autenticación, permisos, confirmación en dos pasos,
 * saneado (sin phone/badge), rate limit, aislamiento y reglas de jerarquía. DB falsa, sin red.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { handleMcp, type HttpReq, type McpDeps } from '../server/mcp/handler';
import { generateToken, hashToken, TOKEN_RE } from '../server/mcp/token';
import { deriveConfirmKey } from '../server/mcp/confirm';
import { createSupabaseDb, type McpDb, type PersonRecord, type WriteRequest } from '../server/mcp/db';
import * as script from '../scripts/mcp-token.mjs';

// ─── DB falsa ────────────────────────────────────────────────────────────────

interface FakeToken { tokenId: string; userId: string; scopes: string[]; expiresAt: string | null; revokedAt: string | null }

class FakeDb implements McpDb {
  tokens = new Map<string, FakeToken>(); // clave = hash (como la DB real: nunca el token en claro)
  profiles = new Map<string, { rol: string; activo: boolean }>();
  rate = new Map<string, number>();
  people: (PersonRecord & { phone?: string | null })[] = [];
  writes: WriteRequest[] = [];
  authCalls: string[] = [];
  failNext = false;
  private clock = 1;

  async authenticate(hash: string) {
    this.authCalls.push(hash);
    if (this.failNext) { this.failNext = false; throw new Error('boom secreto interno'); }
    const t = this.tokens.get(hash);
    if (!t) return null;
    const p = this.profiles.get(t.userId);
    return { ...t, scopes: [...t.scopes], rol: p?.rol ?? null, activo: p?.activo ?? false };
  }
  async rateHit(tokenId: string, _w: number, limit: number) {
    const n = (this.rate.get(tokenId) ?? 0) + 1;
    this.rate.set(tokenId, n);
    return n <= limit;
  }
  async listPeople() {
    return this.people.map((p) => JSON.parse(JSON.stringify(p)));
  }
  async writePerson(req: WriteRequest) {
    this.writes.push(JSON.parse(JSON.stringify(req)));
    const ts = `2026-12-13T00:00:${String(++this.clock).padStart(2, '0')}.000000+00:00`;
    if (req.op === 'insert') {
      const row = { id: req.id, name: '', nickname: null, role: 'journeyman', title: null, parent_id: null, building: '', certs: [], circuits_assigned: null, circuits_done: null, vacant: false, updated_at: ts, phone: null, ...req.values } as PersonRecord;
      this.people.push(row);
      return { ok: true as const, after: row };
    }
    const row = this.people.find((p) => p.id === req.id);
    if (!row) return { ok: false as const, reason: 'not_found' as const };
    if (row.updated_at !== req.expectedUpdatedAt) return { ok: false as const, reason: 'conflict' as const };
    Object.assign(row, req.values, { updated_at: ts });
    return { ok: true as const, after: JSON.parse(JSON.stringify(row)) };
  }

  addToken(opts: { rol?: string | null; activo?: boolean; scopes?: string[]; expiresAt?: string | null; revokedAt?: string | null; userId?: string } = {}) {
    const token = generateToken();
    const userId = opts.userId ?? `u-${this.tokens.size + 1}`;
    if (opts.rol !== null) this.profiles.set(userId, { rol: opts.rol ?? 'admin', activo: opts.activo ?? true });
    const tokenId = `t-${this.tokens.size + 1}`;
    this.tokens.set(hashToken(token), { tokenId, userId, scopes: opts.scopes ?? ['read', 'write'], expiresAt: opts.expiresAt ?? null, revokedAt: opts.revokedAt ?? null });
    return { token, tokenId };
  }
}

const PHONE = '555-867-5309';
const BADGE_DATE = '2031-07-04';

const row = (o: Partial<PersonRecord> & { id: string; role: string }): PersonRecord & { phone: string } => ({
  name: `Nombre ${o.id}`, nickname: null, title: null, parent_id: null, building: 'B',
  certs: [{ type: 'Badge de sitio', expires: BADGE_DATE }, { type: 'Gafete', expires: null }, { type: 'OSHA 10', expires: '2030-01-01' }, { type: 'CPR', expires: '2030-01-01' }],
  circuits_assigned: null, circuits_done: null, vacant: false, updated_at: `2026-01-01T00:00:00.000000+00:00`, phone: PHONE, ...o,
});

function seed(db: FakeDb) {
  db.people = [
    row({ id: 'j1', role: 'jefatura', name: 'Héctor Jefe', building: '' }),
    row({ id: 's1', role: 'super', parent_id: 'j1', name: 'Sara Super' }),
    row({ id: 's2', role: 'super', parent_id: 'j1', name: 'Samuel Super' }),
    row({ id: 'g1', role: 'gf', parent_id: 's1', name: 'Gustavo General' }),
    row({ id: 'g2', role: 'gf', parent_id: 's2', name: 'Gloria General' }),
    row({ id: 'f1', role: 'foreman', parent_id: 'g1', name: 'Fernando Foreman', building: 'A', circuits_assigned: 40, circuits_done: 10 }),
    row({ id: 'f2', role: 'foreman', parent_id: 'g2', name: 'Felipe Foreman', building: 'C' }),
    row({ id: 'jm1', role: 'journeyman', parent_id: 'f1', name: 'Juan Pérez', nickname: 'Juancho', building: 'A' }),
    row({ id: 'ap1', role: 'apprentice', parent_id: 'f1', name: 'Ana Aprendiz', building: 'A' }),
    row({ id: 'v1', role: 'journeyman', parent_id: 'f1', name: 'Vacante', vacant: true, building: 'A' }),
  ];
}

// ─── Helpers HTTP ────────────────────────────────────────────────────────────

let db: FakeDb;
let deps: McpDeps;
let admin: { token: string; tokenId: string };
const NOW = Date.parse('2026-12-13T12:00:00Z');
const logs: string[] = [];

beforeEach(() => {
  db = new FakeDb();
  seed(db);
  admin = db.addToken({ rol: 'admin', userId: 'ricardo' });
  logs.length = 0;
  deps = { db, confirmKey: deriveConfirmKey('clave-de-servidor-de-prueba'), now: () => NOW, rateLimit: { limit: 1000, windowSeconds: 60 }, log: (m) => logs.push(m) };
});

let nextId = 1;
function req(body: unknown, opts: { token?: string | null; headers?: Record<string, string>; url?: string; method?: string } = {}): HttpReq {
  const token = opts.token === undefined ? admin.token : opts.token;
  return {
    method: opts.method ?? 'POST',
    url: opts.url ?? '/api/mcp',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...opts.headers,
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  };
}
const rpc = (method: string, params?: unknown) => ({ jsonrpc: '2.0', id: nextId++, method, ...(params ? { params } : {}) });

async function send(body: unknown, opts?: Parameters<typeof req>[1]) {
  const r = await handleMcp(req(body, opts), deps);
  return { ...r, json: r.body ? JSON.parse(r.body) : null };
}
async function tool(name: string, args: Record<string, unknown> = {}, token = admin.token) {
  const r = await send(rpc('tools/call', { name, arguments: args }), { token });
  expect(r.status).toBe(200);
  const res = r.json.result;
  return { text: res.content[0].text as string, isError: res.isError as boolean, raw: r.body };
}
const codeOf = (text: string) => /"confirmacion": "(ok-[0-9a-f]{16})"/.exec(text)?.[1];

// ─── Transporte y handshake ──────────────────────────────────────────────────

describe('handshake MCP', () => {
  it('initialize negocia la versión pedida si se soporta', async () => {
    for (const v of ['2025-06-18', '2025-03-26', '2024-11-05']) {
      const r = await send(rpc('initialize', { protocolVersion: v, capabilities: {}, clientInfo: { name: 'test', version: '1' } }));
      expect(r.status).toBe(200);
      expect(r.headers['Content-Type']).toMatch(/application\/json/);
      expect(r.json.result.protocolVersion).toBe(v);
      expect(r.json.result.capabilities.tools).toBeDefined();
      expect(r.json.result.serverInfo.name).toBe('cuadrilla-os');
    }
  });
  it('versión desconocida → 2025-06-18', async () => {
    const r = await send(rpc('initialize', { protocolVersion: '1999-01-01' }));
    expect(r.json.result.protocolVersion).toBe('2025-06-18');
  });
  it('notificación → 202 sin cuerpo; ping → {}', async () => {
    const n = await send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    expect(n.status).toBe(202);
    expect(n.body).toBe('');
    const p = await send(rpc('ping'));
    expect(p.json.result).toEqual({});
  });
  it('tools/list del admin trae lectura y escritura con esquemas estrictos', async () => {
    const r = await send(rpc('tools/list'));
    const names = r.json.result.tools.map((t: { name: string }) => t.name);
    expect(names).toEqual(expect.arrayContaining(['resumen_organigrama', 'buscar_persona', 'ver_cuadrilla', 'ver_edificio', 'conteos', 'ver_vacantes', 'ver_alertas', 'anadir_persona', 'mover_persona', 'editar_persona', 'marcar_vacante']));
    for (const t of r.json.result.tools) {
      expect(t.name).toMatch(/^[a-z_]{1,64}$/);
      expect(t.inputSchema.additionalProperties).toBe(false);
    }
    // Ninguna herramienta de tokens, cuentas, usuarios o roles; ni borrado duro.
    expect(names.join(' ')).not.toMatch(/token|cuenta|usuario|perfil|rol_|borrar|eliminar/);
  });
  it('método desconocido → -32601; GET/DELETE → 405', async () => {
    expect((await send(rpc('resources/list'))).json.error.code).toBe(-32601);
    for (const method of ['GET', 'DELETE', 'PUT']) {
      const r = await send('', { method });
      expect(r.status).toBe(405);
      expect(r.headers.Allow).toBe('POST');
    }
  });
  it('JSON inválido, lotes, Content-Type, tamaño, Accept y versión de cabecera', async () => {
    expect((await send('{nope')).json.error.code).toBe(-32700);
    expect((await send([rpc('ping')])).status).toBe(400);
    expect((await send(rpc('ping'), { headers: { 'content-type': 'text/plain' } })).status).toBe(415);
    expect((await send({ jsonrpc: '2.0', id: 1, method: 'ping', pad: 'x'.repeat(70_000) })).status).toBe(413);
    expect((await send(rpc('ping'), { headers: { accept: 'text/html' } })).status).toBe(406);
    expect((await send(rpc('ping'), { headers: { 'mcp-protocol-version': '2020-01-01' } })).status).toBe(400);
    expect((await send(rpc('ping'), { headers: { 'mcp-protocol-version': '2025-03-26' } })).status).toBe(200);
  });
  it('Origin no permitido → 403; permitido → OK', async () => {
    expect((await send(rpc('ping'), { headers: { origin: 'https://evil.example' } })).status).toBe(403);
    deps.allowedOrigins = ['https://ricardocuadrilla.com'];
    expect((await send(rpc('ping'), { headers: { origin: 'https://ricardocuadrilla.com' } })).status).toBe(200);
  });
});

// ─── Autenticación ───────────────────────────────────────────────────────────

describe('autenticación: denegación por defecto y sin filtrar detalles', () => {
  const ping = () => rpc('ping');
  it('sin token / público → 401 con WWW-Authenticate, también initialize y tools/list', async () => {
    for (const m of [rpc('initialize', { protocolVersion: '2025-06-18' }), rpc('tools/list'), ping()]) {
      const r = await send(m, { token: null });
      expect(r.status).toBe(401);
      expect(r.headers['WWW-Authenticate']).toBe('Bearer');
    }
    expect(db.authCalls).toHaveLength(0);
  });
  it('mismo cuerpo 401 para: inválido, revocado, expirado, perfil inactivo, sin perfil, rol raro', async () => {
    const bodies = new Set<string>();
    const cases = [
      generateToken(),
      db.addToken({ revokedAt: '2026-01-01T00:00:00Z' }).token,
      db.addToken({ expiresAt: '2026-12-13T11:59:59Z' }).token,
      db.addToken({ activo: false }).token,
      db.addToken({ rol: null }).token,
      db.addToken({ rol: 'superadmin' }).token,
      db.addToken({ scopes: [] }).token,
    ];
    for (const token of cases) {
      const r = await send({ ...ping(), id: 1 }, { token });
      expect(r.status).toBe(401);
      bodies.add(r.body);
    }
    expect(bodies.size).toBe(1);
    expect([...bodies][0]).not.toMatch(/revoc|expir|inactiv|perfil|scope/i);
  });
  it('token con expiración futura sí entra', async () => {
    const { token } = db.addToken({ expiresAt: '2027-01-01T00:00:00Z' });
    expect((await send(ping(), { token })).status).toBe(200);
  });
  it('solo «Authorization: Bearer»; formato malo ni consulta la DB', async () => {
    for (const authorization of [`Basic ${admin.token}`, admin.token, `Bearer  ${admin.token}`, 'Bearer cos_mcp_corto', `bearer ${admin.token}x`]) {
      const r = await handleMcp({ ...req(ping(), { token: null }), headers: { 'content-type': 'application/json', authorization } }, deps);
      expect(r.status).toBe(401);
    }
    expect(db.authCalls).toHaveLength(0);
  });
  it('la DB recibe solo el hash SHA-256, nunca el token', async () => {
    await send(ping());
    expect(db.authCalls).toEqual([hashToken(admin.token)]);
    expect(db.authCalls[0]).toMatch(/^[0-9a-f]{64}$/);
  });
  it('token en query string → 400 aunque la cabecera sea válida, sin tocar la DB', async () => {
    for (const url of [`/api/mcp?token=${admin.token}`, `/api/mcp?access_token=x`, `/api/mcp?apikey=x`, `/api/mcp?x=${encodeURIComponent(admin.token)}`]) {
      const r = await send(ping(), { url });
      expect(r.status).toBe(400);
      expect(r.body).not.toContain(admin.token);
    }
    expect(db.authCalls).toHaveLength(0);
  });
  it('el token nunca aparece en respuestas ni logs, y los errores internos no filtran nada', async () => {
    db.failNext = true;
    const r = await send(ping());
    expect(r.status).toBe(500);
    expect(r.body).not.toMatch(/boom|secreto|stack|at |Error:/);
    expect(logs.join('\n')).not.toContain(admin.token);
    expect(logs.join('\n')).not.toContain('boom');
    const ok = await send(rpc('tools/list'));
    expect(ok.body).not.toContain(admin.token);
  });
});

// ─── Permisos ────────────────────────────────────────────────────────────────

describe('permisos de escritura', () => {
  const tryWrite = async (token: string) =>
    tool('editar_persona', { persona_id: 'jm1', titulo: 'Líder' }, token);

  it('admin con scope solo lectura: no ve ni ejecuta escritura', async () => {
    const { token } = db.addToken({ rol: 'admin', scopes: ['read'] });
    const list = await send(rpc('tools/list'), { token });
    const names = list.json.result.tools.map((t: { name: string }) => t.name);
    expect(names).toContain('buscar_persona');
    expect(names).not.toContain('editar_persona');
    const r = await tryWrite(token);
    expect(r.isError).toBe(true);
    expect(r.text).toBe('Permiso denegado.');
    expect(db.writes).toHaveLength(0);
  });
  it('viewer y owner NO escriben aunque su token tuviera scope write', async () => {
    for (const rol of ['viewer', 'owner']) {
      const { token } = db.addToken({ rol, scopes: ['read', 'write'] });
      const r = await tryWrite(token);
      expect(r.isError).toBe(true);
      expect(r.text).toBe('Permiso denegado.');
      // Ni con un código de confirmación «robado» del admin
      const prev = await tool('editar_persona', { persona_id: 'jm1', titulo: 'Líder' });
      const r2 = await tool('editar_persona', { persona_id: 'jm1', titulo: 'Líder', confirmacion: codeOf(prev.text) }, token);
      expect(r2.text).toBe('Permiso denegado.');
    }
    expect(db.writes).toHaveLength(0);
  });
  it('viewer con scope read sí puede leer (datos seguros)', async () => {
    const { token } = db.addToken({ rol: 'viewer', scopes: ['read'] });
    const r = await tool('buscar_persona', { texto: 'Juan' }, token);
    expect(r.isError).toBe(false);
    expect(r.text).toContain('Juan Pérez');
  });
  it('herramienta inexistente → error sin detalles', async () => {
    const r = await tool('crear_token', {});
    expect(r.isError).toBe(true);
    expect(r.text).toBe('Herramienta desconocida.');
  });
});

// ─── Confirmación en dos pasos ───────────────────────────────────────────────

describe('escritura: confirmación en dos pasos', () => {
  it('sin confirmación → vista previa, no escribe', async () => {
    const r = await tool('marcar_vacante', { persona_id: 'jm1' });
    expect(r.isError).toBe(false);
    expect(r.text).toMatch(/VISTA PREVIA/);
    expect(r.text).toMatch(/Juan Pérez/);
    expect(codeOf(r.text)).toBeTruthy();
    expect(db.writes).toHaveLength(0);
  });
  it('confirmación inventada o mal formada → rechazo, no escribe', async () => {
    for (const confirmacion of ['sí', 'SI', 'ok-0000000000000000', 'CONFIRMO']) {
      const r = await tool('marcar_vacante', { persona_id: 'jm1', confirmacion });
      expect(r.isError).toBe(true);
      expect(r.text).toMatch(/No se cambió nada/);
    }
    expect(db.writes).toHaveLength(0);
  });
  it('con el código correcto escribe una vez, solo campos permitidos y con versión esperada', async () => {
    const prev = await tool('marcar_vacante', { persona_id: 'jm1' });
    const r = await tool('marcar_vacante', { persona_id: 'jm1', confirmacion: codeOf(prev.text) });
    expect(r.isError).toBe(false);
    expect(r.text).toMatch(/^HECHO/);
    expect(db.writes).toHaveLength(1);
    const w = db.writes[0]!;
    expect(w).toMatchObject({ op: 'update', id: 'jm1', values: { vacant: true }, tokenId: admin.tokenId, tool: 'marcar_vacante', expectedUpdatedAt: '2026-01-01T00:00:00.000000+00:00' });
    expect(Object.keys(w.values)).not.toContain('phone');
    expect(Object.keys(w.values)).not.toContain('certs');
    // El código ya no vale: la fila cambió (versión distinta)
    const again = await tool('marcar_vacante', { persona_id: 'jm1', confirmacion: codeOf(prev.text) });
    expect(again.isError).toBe(true);
    expect(db.writes).toHaveLength(1);
  });
  it('el código queda atado a los datos: cambiar argumentos lo invalida', async () => {
    const prev = await tool('editar_persona', { persona_id: 'jm1', titulo: 'Líder' });
    const r = await tool('editar_persona', { persona_id: 'jm1', titulo: 'Otro', confirmacion: codeOf(prev.text) });
    expect(r.isError).toBe(true);
    expect(db.writes).toHaveLength(0);
  });
  it('aislamiento: el código de Ricardo no sirve con el token de otro admin', async () => {
    const other = db.addToken({ rol: 'admin', userId: 'otro-admin' });
    const prev = await tool('editar_persona', { persona_id: 'jm1', titulo: 'Líder' });
    const r = await tool('editar_persona', { persona_id: 'jm1', titulo: 'Líder', confirmacion: codeOf(prev.text) }, other.token);
    expect(r.isError).toBe(true);
    expect(db.writes).toHaveLength(0);
  });
  it('el código caduca (~10–20 min)', async () => {
    const prev = await tool('editar_persona', { persona_id: 'jm1', titulo: 'Líder' });
    deps.now = () => NOW + 25 * 60 * 1000;
    const r = await tool('editar_persona', { persona_id: 'jm1', titulo: 'Líder', confirmacion: codeOf(prev.text) });
    expect(r.isError).toBe(true);
    expect(db.writes).toHaveLength(0);
  });
  it('conflicto: si alguien editó entre vista previa y confirmación, no escribe', async () => {
    const prev = await tool('editar_persona', { persona_id: 'jm1', titulo: 'Líder' });
    db.people.find((p) => p.id === 'jm1')!.updated_at = '2026-06-06T00:00:00.000000+00:00';
    const r = await tool('editar_persona', { persona_id: 'jm1', titulo: 'Líder', confirmacion: codeOf(prev.text) });
    expect(r.isError).toBe(true);
    expect(db.writes).toHaveLength(0);
  });
  it('las descripciones de escritura ordenan resumir y pedir el «sí» de Ricardo', async () => {
    const list = await send(rpc('tools/list'));
    for (const t of list.json.result.tools.filter((x: { annotations: { readOnlyHint: boolean } }) => !x.annotations.readOnlyHint)) {
      expect(t.description).toMatch(/Ricardo/);
      expect(t.description).toMatch(/«sí» explícito/);
      expect(t.inputSchema.properties.confirmacion).toBeDefined();
    }
  });
});

// ─── Herramientas de escritura y reglas de jerarquía ─────────────────────────

async function confirmed(name: string, args: Record<string, unknown>) {
  const prev = await tool(name, args);
  if (prev.isError) return prev;
  return tool(name, { ...args, confirmacion: codeOf(prev.text) });
}

describe('jerarquía y validación', () => {
  it('añadir journeyman bajo foreman: hereda edificio, sin phone ni certs', async () => {
    const r = await confirmed('anadir_persona', { nombre: 'Nuevo Uno', rol: 'journeyman', jefe_id: 'f1' });
    expect(r.isError).toBe(false);
    const w = db.writes[0]!;
    expect(w.op).toBe('insert');
    expect(w.values).toEqual({ name: 'Nuevo Uno', role: 'journeyman', parent_id: 'f1', building: 'A', title: '' });
    expect(w.id).toMatch(/^[0-9a-f-]{36}$/);
  });
  it('añadir con jefe de puesto incorrecto / super sin jefe / jefatura → rechazo', async () => {
    expect((await tool('anadir_persona', { nombre: 'X', rol: 'journeyman', jefe_id: 'g1' })).text).toMatch(/debe reportar a un Foreman/);
    expect((await tool('anadir_persona', { nombre: 'X', rol: 'super', jefe_id: 'sin_asignar' })).isError).toBe(true);
    expect((await tool('anadir_persona', { nombre: 'X', rol: 'jefatura', jefe_id: 'sin_asignar' })).isError).toBe(true);
    expect((await tool('anadir_persona', { nombre: 'X', rol: 'foreman', jefe_id: 'nadie' })).isError).toBe(true);
    expect(db.writes).toHaveLength(0);
  });
  it('mover: reglas de puesto, jefatura fija, super no a Sin asignar, mismo jefe', async () => {
    expect((await tool('mover_persona', { persona_id: 'f1', nuevo_jefe_id: 'jm1' })).isError).toBe(true);
    expect((await tool('mover_persona', { persona_id: 'jm1', nuevo_jefe_id: 'g1' })).isError).toBe(true);
    expect((await tool('mover_persona', { persona_id: 'j1', nuevo_jefe_id: 's1' })).text).toMatch(/jefatura no se mueve/);
    expect((await tool('mover_persona', { persona_id: 's1', nuevo_jefe_id: 'sin_asignar' })).isError).toBe(true);
    expect((await tool('mover_persona', { persona_id: 'jm1', nuevo_jefe_id: 'f1' })).text).toMatch(/ya reporta/);
    expect(db.writes).toHaveLength(0);
  });
  it('mover detecta ciclos aun con datos corruptos', async () => {
    // Datos corruptos: la jefatura «cuelga» de s2. Mover s2 bajo j1 cerraría un ciclo.
    db.people.find((p) => p.id === 'j1')!.parent_id = 's2';
    db.people.find((p) => p.id === 's2')!.parent_id = null;
    const r = await tool('mover_persona', { persona_id: 's2', nuevo_jefe_id: 'j1' });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/ciclo/);
    expect(db.writes).toHaveLength(0);
  });
  it('mover journeyman a otro foreman: toma su edificio', async () => {
    const r = await confirmed('mover_persona', { persona_id: 'jm1', nuevo_jefe_id: 'f2' });
    expect(r.isError).toBe(false);
    expect(db.writes[0]!.values).toEqual({ parent_id: 'f2', building: 'C' });
  });
  it('editar: circuitos solo foremen, terminados ≤ asignados, sin cambios → error', async () => {
    expect((await tool('editar_persona', { persona_id: 'jm1', circuitos_asignados: 5 })).text).toMatch(/solo se llevan en foremen/);
    expect((await tool('editar_persona', { persona_id: 'f1', circuitos_terminados: 99 })).isError).toBe(true);
    expect((await tool('editar_persona', { persona_id: 'jm1', nombre: 'Juan Pérez' })).text).toMatch(/No hay ningún cambio/);
    const ok = await confirmed('editar_persona', { persona_id: 'f1', circuitos_terminados: 30, apodo: '' });
    expect(ok.isError).toBe(false);
    expect(db.writes[0]!.values).toEqual({ circuits_done: 30 });
  });
  it('validación estricta: argumentos desconocidos, tipos y longitudes', async () => {
    expect((await tool('editar_persona', { persona_id: 'jm1', telefono: '1' })).text).toMatch(/no permitido/);
    expect((await tool('editar_persona', { persona_id: 'jm1', phone: '1' })).text).toMatch(/no permitido/);
    expect((await tool('editar_persona', { persona_id: 'jm1', certs: [] })).text).toMatch(/no permitido/);
    expect((await tool('editar_persona', { persona_id: 'jm1', nombre: 'x'.repeat(81) })).isError).toBe(true);
    expect((await tool('editar_persona', { persona_id: 'jm1', nombre: 'a\u0000b' })).isError).toBe(true);
    expect((await tool('editar_persona', { persona_id: '../../etc' })).isError).toBe(true);
    expect((await tool('buscar_persona', { texto: 7 })).isError).toBe(true);
    const bad = await send(rpc('tools/call', { name: 'buscar_persona', arguments: [1] }));
    expect(bad.json.error.code).toBe(-32602);
    expect(db.writes).toHaveLength(0);
  });
  it('ocupar vacante y marcar vacante validan el estado', async () => {
    expect((await tool('ocupar_vacante', { persona_id: 'jm1', nombre: 'X' })).text).toMatch(/no está vacante/);
    expect((await tool('marcar_vacante', { persona_id: 'v1' })).text).toMatch(/ya está vacante/);
    expect((await tool('marcar_vacante', { persona_id: 'j1' })).isError).toBe(true);
    const r = await confirmed('ocupar_vacante', { persona_id: 'v1', nombre: 'Luis Nuevo' });
    expect(r.isError).toBe(false);
    expect(db.writes[0]!.values).toEqual({ vacant: false, name: 'Luis Nuevo', nickname: null });
  });
});

// ─── Sin teléfonos ni badges ─────────────────────────────────────────────────

describe('respuestas sin phone ni badge aunque la fila los traiga', () => {
  const clean = (s: string) => {
    expect(s).not.toContain(PHONE);
    expect(s).not.toContain('867');
    expect(s).not.toContain(BADGE_DATE);
    expect(s).not.toMatch(/Badge de sitio|Gafete/);
    expect(s).not.toMatch(/"phone"|"telefono"/i);
  };
  it('todas las herramientas de lectura', async () => {
    const calls: [string, Record<string, unknown>][] = [
      ['resumen_organigrama', {}], ['buscar_persona', { texto: 'Juan' }], ['buscar_persona', { texto: 'edificio A' }],
      ['ver_persona', { persona_id: 'jm1' }], ['ver_cuadrilla', { foreman: 'Fernando Foreman' }], ['ver_cuadrilla', { foreman: 'f1' }],
      ['ver_edificio', { edificio: 'A' }], ['conteos', {}], ['conteos', { persona_id: 's1' }], ['ver_vacantes', {}], ['ver_alertas', {}],
    ];
    for (const [name, args] of calls) {
      const r = await tool(name, args);
      expect(r.isError, `${name}: ${r.text}`).toBe(false);
      clean(r.raw);
    }
  });
  it('la ficha conserva certs no sensibles (OSHA, CPR)', async () => {
    const r = await tool('ver_persona', { persona_id: 'jm1' });
    expect(r.text).toContain('OSHA 10');
    expect(r.text).toContain('CPR');
  });
  it('alertas: sin alerta de badge aunque falte; sí la de OSHA', async () => {
    db.people.find((p) => p.id === 'jm1')!.certs = [{ type: 'CPR', expires: '2030-01-01' }];
    const r = await tool('ver_alertas', {});
    clean(r.raw);
    expect(r.text).toMatch(/OSHA 10\/30/);
    expect(r.text).not.toMatch(/badge/i);
  });
  it('vista previa y confirmación de escritura tampoco los muestran', async () => {
    const prev = await tool('editar_persona', { persona_id: 'jm1', titulo: 'Líder' });
    clean(prev.raw);
    const done = await tool('editar_persona', { persona_id: 'jm1', titulo: 'Líder', confirmacion: codeOf(prev.text) });
    expect(done.isError).toBe(false);
    clean(done.raw);
  });
  it('las búsquedas por nombre ambiguo devuelven candidatos saneados', async () => {
    db.people.push(row({ id: 'f3', role: 'foreman', parent_id: 'g2', name: 'Fernando Foreman', building: 'C' }));
    const r = await tool('ver_cuadrilla', { foreman: 'Fernando Foreman' });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/varias coincidencias/);
    clean(r.raw);
  });
});

// ─── Rate limit ──────────────────────────────────────────────────────────────

describe('rate limit por token', () => {
  it('pasa el límite → 429 con Retry-After; otro token no se ve afectado', async () => {
    deps.rateLimit = { limit: 3, windowSeconds: 60 };
    for (let i = 0; i < 3; i++) expect((await send(rpc('ping'))).status).toBe(200);
    const r = await send(rpc('ping'));
    expect(r.status).toBe(429);
    expect(r.headers['Retry-After']).toBe('60');
    const other = db.addToken({ rol: 'viewer', scopes: ['read'] });
    expect((await send(rpc('ping'), { token: other.token })).status).toBe(200);
  });
});

// ─── Token y script ──────────────────────────────────────────────────────────

describe('tokens', () => {
  it('256 bits con prefijo; script y servidor generan/hashean igual', () => {
    const t = generateToken();
    expect(t).toMatch(TOKEN_RE);
    expect(Buffer.from(t.slice('cos_mcp_'.length), 'base64url')).toHaveLength(32);
    const s = script.generateToken();
    expect(s).toMatch(TOKEN_RE);
    expect(script.hashToken(s)).toBe(hashToken(s));
    expect(new Set(Array.from({ length: 50 }, generateToken)).size).toBe(50);
  });
});

// ─── Adaptador Supabase (fetch falso) ────────────────────────────────────────

describe('createSupabaseDb', () => {
  it('lee columnas explícitas (sin phone ni *) y no propaga errores de la DB', async () => {
    const urls: string[] = [];
    const fake = (async (u: string) => {
      urls.push(String(u));
      if (String(u).includes('/rpc/')) return new Response('{"message":"detalle interno secreto"}', { status: 400 });
      return new Response('[]', { status: 200 });
    }) as unknown as typeof fetch;
    const sdb = createSupabaseDb('https://x.supabase.co/', 'k', fake);
    await sdb.listPeople();
    expect(urls[0]).toMatch(/\/rest\/v1\/people\?select=id,name,nickname,role,title,parent_id,building,certs,circuits_assigned,circuits_done,vacant,updated_at&/);
    expect(urls[0]).not.toMatch(/phone|select=\*/);
    await expect(sdb.authenticate('a'.repeat(64))).rejects.toThrow(/^db$/);
  });
});
