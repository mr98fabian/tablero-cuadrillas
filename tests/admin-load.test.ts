/**
 * Regresión «admin conectado, 0 personas, Sin conexión — --:--» (2026-12-14, tras PR #9).
 *
 * Producción: login admin aceptado, observador público OK (64 visibles de 69 filas), pero el
 * tablero admin mostraba «Sin conexión — datos de las --:--», 0 personas y sin Agregar.
 * Causa en el cliente: TODO error de get_people_admin() (aunque el servidor respondiera con código)
 * caía al catch de loadPeople ⇒ isOnline = false ⇒ caché vacía ⇒ undefined ⇒ [] y no hidratado.
 * No había respaldo: el admin quedaba bloqueado si la RPC faltaba/fallaba en el servidor vivo.
 *
 * Servidor simulado: people con 69 filas restauradas + data_version realista (bigint), RLS como
 * schema.sql (people: owner/admin; data_version: rol activo). Escrituras directas = error.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PeopleRow } from '../src/lib/syncPlan';

type RpcMode = 'ok' | 'ok-string-version' | 'missing' | 'denied' | 'invalid' | 'down';

const srv = vi.hoisted(() => {
  const state = {
    rows: new Map<string, Record<string, unknown>>(),
    version: 209,
    activeRole: 'admin' as 'admin' | 'owner' | 'viewer' | null,
    rpcMode: 'ok' as string,
    publicMode: 'ok' as 'ok' | 'missing',
    bumpOnPeopleRead: false,
    rpcCalls: [] as Array<{ fn: string; args: Record<string, unknown> | undefined }>,
    reads: [] as string[],
    writes: 0,
  };
  const err = (code: string, message: string) => ({ data: null, error: { code, message, details: null, hint: null } });
  const netErr = { data: null, error: { message: 'TypeError: Failed to fetch', details: '', hint: '', code: '' } };
  const people = () => [...state.rows.values()].sort((a, b) => String(a.id).localeCompare(String(b.id)));

  /** Query builder mínimo de PostgREST: solo SELECT; cualquier escritura directa falla. */
  function from(table: string) {
    const deny = () => { state.writes++; throw new Error(`escritura directa a ${table} prohibida`); };
    let filtered = false;
    const exec = () => {
      if (state.rpcMode === 'down') return netErr;
      state.reads.push(table);
      if (table === 'data_version') {
        // RLS: solo con rol activo
        const visible = state.activeRole != null;
        return { data: visible ? [{ version: state.version }] : [], error: null };
      }
      if (table === 'people') {
        const rows = state.activeRole === 'admin' || state.activeRole === 'owner' ? people() : [];
        if (state.bumpOnPeopleRead) state.version++;
        return { data: rows, error: null };
      }
      return err('42501', `permission denied for table ${table}`);
    };
    const b = {
      select: () => b,
      eq: () => { filtered = true; return b; },
      order: () => b,
      maybeSingle: async () => {
        const r = exec();
        if (r.error) return r;
        const d = r.data as unknown[];
        return { data: d[0] ?? null, error: null };
      },
      then: (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(exec()).then(ok, ko),
      insert: deny, update: deny, upsert: deny, delete: deny,
    };
    void filtered;
    return b;
  }

  const fake = {
    rpc: async (fn: string, args?: Record<string, unknown>) => {
      state.rpcCalls.push({ fn, args });
      if (state.rpcMode === 'down') return netErr;
      if (fn === 'get_people_public') {
        if (state.publicMode === 'missing') return err('PGRST202', 'Could not find the function public.get_people_public without parameters in the schema cache');
        return { data: people(), error: null };
      }
      if (fn === 'get_people_safe') return { data: people(), error: null };
      if (fn === 'get_people_admin') {
        switch (state.rpcMode) {
          case 'missing': return err('PGRST202', 'Could not find the function public.get_people_admin without parameters in the schema cache');
          case 'denied': return err('42501', 'sin acceso');
          case 'invalid': return { data: people(), error: null }; // forma vieja: arreglo sin versión
          case 'ok-string-version': return { data: { version: String(state.version), people: people() }, error: null };
          default:
            if (state.activeRole !== 'admin' && state.activeRole !== 'owner') return err('42501', 'sin acceso');
            return { data: { version: state.version, people: people() }, error: null };
        }
      }
      if (fn === 'save_people') {
        if (state.activeRole !== 'admin') return err('42501', 'sin acceso');
        const a = args as { p_base_version: number; p_upserts: Array<Record<string, unknown>>; p_delete_ids: string[] };
        if (a.p_base_version !== state.version) return err('40001', 'conflicto_version');
        for (const u of a.p_upserts) { state.rows.set(u.id as string, u); state.version++; }
        for (const id of a.p_delete_ids) if (state.rows.delete(id)) state.version++;
        return { data: { ok: true, version: state.version }, error: null };
      }
      return err('PGRST202', `Could not find the function public.${fn}`);
    },
    from,
    channel: () => { const c = { on: () => c, subscribe: () => c }; return c; },
    removeChannel: () => undefined,
  };
  const cache = new Map<string, { people: unknown[]; cachedAt: string }>();
  return { state, fake, cache };
});

vi.mock('../src/lib/supabase', () => ({ supabase: srv.fake }));
vi.mock('../src/lib/offlineCache', () => ({
  cachePeople: async (people: unknown[], clase: string) => { srv.cache.set(clase, { people, cachedAt: '2026-12-14T11:00:00Z' }); },
  getCachedPeople: async (clase: string) => srv.cache.get(clase) ?? null,
  clearAllCache: async () => srv.cache.clear(),
  clearPublicCache: async () => srv.cache.delete('public'),
}));

const wait = (ms = 450) => new Promise((r) => setTimeout(r, ms));
const saveCalls = () => srv.state.rpcCalls.filter((c) => c.fn === 'save_people');

/** 69 filas como las restauradas desde audit_log (jefatura + supers + cuadrillas + vacantes). */
function restored69() {
  srv.state.rows.clear();
  const add = (r: Partial<PeopleRow> & { id: string; name: string; role: string }) =>
    srv.state.rows.set(r.id, {
      nickname: null, title: '', parent_id: null, building: '301', phone: '(555) 000-0000',
      certs: [{ type: 'Badge de sitio', expires: null }], circuits_assigned: null, circuits_done: null, vacant: false, ...r,
    });
  add({ id: 'root', name: 'Jefatura', role: 'jefatura' });
  for (let s = 1; s <= 8; s++) add({ id: `s${s}`, name: `Super ${s}`, role: 'super', parent_id: 'root' });
  for (let i = 1; i <= 60; i++) add({ id: `w${String(i).padStart(2, '0')}`, name: i > 55 ? '' : `Persona ${i}`, role: 'journeyman', parent_id: `s${1 + (i % 8)}`, vacant: i > 55 });
  expect(srv.state.rows.size).toBe(69);
}

let repo: typeof import('../src/lib/repository');
let useStore: typeof import('../src/store').useStore;
let canEditRole: typeof import('../src/lib/permissions').canEditRole;

const canEdit = () => { const s = useStore.getState(); return canEditRole(s.role, s.online) && s.hydrated; };

beforeAll(async () => {
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true });
  Object.defineProperty(globalThis, 'document', {
    value: { visibilityState: 'visible', addEventListener: () => undefined, removeEventListener: () => undefined },
    configurable: true,
  });
  Object.defineProperty(globalThis, 'location', { value: { search: '' }, configurable: true });
  Object.defineProperty(globalThis, 'window', {
    value: { matchMedia: () => ({ matches: false }), addEventListener: () => undefined, removeEventListener: () => undefined },
    configurable: true,
  });
  repo = await import('../src/lib/repository');
  ({ useStore } = await import('../src/store'));
  ({ canEditRole } = await import('../src/lib/permissions'));
});

beforeEach(() => {
  restored69();
  Object.assign(srv.state, { version: 209, activeRole: 'admin', rpcMode: 'ok', publicMode: 'ok', bumpOnPeopleRead: false, writes: 0 });
  srv.state.rpcCalls.length = 0;
  srv.state.reads.length = 0;
  srv.cache.clear();
  repo.setBaseline(null);
});

async function initAs(role: 'admin' | 'owner' | 'viewer' | 'public', mode: RpcMode) {
  srv.state.rpcMode = mode;
  await useStore.getState().init(role);
  return useStore.getState();
}

describe('admin con datos restaurados: carga conectada con controles', () => {
  it('RPC OK: 69 personas, conectado, hidratado, versión 209 como baseline, puede agregar', async () => {
    const s = await initAs('admin', 'ok');
    expect(s.people.length).toBe(69);
    expect(s.online).toBe(true);
    expect(s.loadError).toBeNull();
    expect(s.hydrated).toBe(true);
    expect(repo.getBaseline()?.version).toBe(209);
    expect(canEdit()).toBe(true);
    expect(srv.state.reads).toHaveLength(0); // camino normal: solo la RPC
  });

  it('versión bigint serializada como texto también es válida', async () => {
    const s = await initAs('admin', 'ok-string-version');
    expect(s.hydrated).toBe(true);
    expect(repo.getBaseline()?.version).toBe(209);
  });

  it('get_people_admin ausente en el servidor (PGRST202) ⇒ respaldo versionado: conectado, 69, Agregar guarda por save_people', async () => {
    const s = await initAs('admin', 'missing');
    expect(s.online).toBe(true); // antes: false ⇒ «Sin conexión — --:--»
    expect(s.loadError).toBeNull();
    expect(s.people.length).toBe(69); // antes: 0
    expect(s.hydrated).toBe(true);
    expect(repo.getBaseline()?.version).toBe(209);
    expect(canEdit()).toBe(true); // antes: sin controles
    // Teléfonos completos para el admin (no es la vista segura)
    expect(s.people.find((p) => p.id === 's1')?.phone).toBe('(555) 000-0000');

    useStore.getState().addPeople(['Nuevo Ingreso'], { parentId: 's1', role: 'journeyman', building: '301' });
    await wait();
    expect(saveCalls()).toHaveLength(1);
    const a = saveCalls()[0]!.args as { p_base_version: number; p_upserts: unknown[]; p_delete_ids: string[] };
    expect(a.p_base_version).toBe(209);
    expect(a.p_upserts).toHaveLength(1);
    expect(a.p_delete_ids).toHaveLength(0);
    expect(srv.state.rows.size).toBe(70);
    expect(useStore.getState().saveState).toBe('saved');
    expect(srv.state.writes).toBe(0); // jamás escritura directa a tablas
  });

  it('RPC con forma inesperada (arreglo sin versión) ⇒ respaldo versionado', async () => {
    const s = await initAs('admin', 'invalid');
    expect(s.hydrated).toBe(true);
    expect(s.people.length).toBe(69);
    expect(repo.getBaseline()?.version).toBe(209);
  });

  it('owner también carga por el respaldo (solo lectura: nunca edita)', async () => {
    srv.state.activeRole = 'owner';
    const s = await initAs('owner', 'missing');
    expect(s.people.length).toBe(69);
    expect(s.online).toBe(true);
    expect(canEdit()).toBe(false);
  });
});

describe('errores reales de carga: código específico, nunca «Sin conexión» disfrazado', () => {
  it('42501 (perfil sin rol activo en el servidor) ⇒ loadError con código, conectado, 0 escrituras', async () => {
    srv.state.activeRole = null; // RLS: data_version invisible, people vacío
    const s = await initAs('admin', 'denied');
    expect(s.online).toBe(true); // no es falta de red
    expect(s.loadError).toMatch(/código 42501/);
    expect(s.loadError).toMatch(/rol admin\/owner activo/);
    expect(s.hydrated).toBe(false);
    expect(s.people).toHaveLength(0); // nunca «tablero vacío» hidratado por RLS
    expect(canEdit()).toBe(false);
    useStore.getState().addPeople(['X'], { parentId: null, role: 'super', building: '' });
    await wait();
    expect(saveCalls()).toHaveLength(0);
  });

  it('42501 con caché previa ⇒ caché de solo lectura + error visible, no baseline', async () => {
    srv.cache.set('editor', { people: [...srv.state.rows.values()].map((r) => repo.rowToPerson(r as unknown as PeopleRow)), cachedAt: '2026-12-13T20:00:00Z' });
    srv.state.activeRole = null;
    const s = await initAs('admin', 'denied');
    expect(s.people.length).toBe(69);
    expect(s.loadError).toMatch(/42501/);
    expect(s.hydrated).toBe(false);
    expect(repo.getBaseline()).toBeNull();
  });

  it('versión inestable (escrituras concurrentes) ⇒ error VERSION_INESTABLE, sin baseline', async () => {
    srv.state.bumpOnPeopleRead = true;
    const s = await initAs('admin', 'missing');
    expect(s.loadError).toMatch(/código PGRST202/); // causa raíz
    expect(s.loadError).toMatch(/respaldo directo: VERSION_INESTABLE/);
    expect(s.hydrated).toBe(false);
    expect(repo.getBaseline()).toBeNull();
  });

  it('sin red ⇒ «Sin conexión» (online false), sin loadError, sin respaldo', async () => {
    const s = await initAs('admin', 'down');
    expect(s.online).toBe(false);
    expect(s.loadError).toBeNull();
    expect(s.hydrated).toBe(false);
    expect(srv.state.reads).toHaveLength(0);
  });

  it('Reintentar tras arreglar el servidor ⇒ hidrata y limpia el error', async () => {
    srv.state.activeRole = null;
    await initAs('admin', 'denied');
    expect(useStore.getState().loadError).toMatch(/42501/);
    srv.state.activeRole = 'admin';
    srv.state.rpcMode = 'ok';
    await expect(useStore.getState().retryLoad()).resolves.toBe(true);
    const s = useStore.getState();
    expect(s.loadError).toBeNull();
    expect(s.hydrated).toBe(true);
    expect(s.people.length).toBe(69);
    expect(canEdit()).toBe(true);
  });

  it('error del servidor en una recarga NO borra lo que hay en pantalla ni el baseline', async () => {
    await initAs('admin', 'ok');
    srv.state.activeRole = null;
    srv.state.rpcMode = 'denied';
    await expect(useStore.getState().retryLoad()).resolves.toBe(false);
    const s = useStore.getState();
    expect(s.people.length).toBe(69);
    expect(s.loadError).toMatch(/42501/);
    expect(repo.getBaseline()?.version).toBe(209);
  });
});

describe('observador y viewer intactos: nunca leen tablas, sin teléfonos ni badges', () => {
  it('public: RPC pública, sin phone ni Badge de sitio', async () => {
    const s = await initAs('public', 'ok');
    expect(s.people.length).toBe(69);
    expect(s.people.every((p) => p.phone === undefined)).toBe(true);
    expect(s.people.every((p) => p.certs.every((c) => c.type !== 'Badge de sitio'))).toBe(true);
    expect(srv.state.reads).toHaveLength(0);
  });

  it('public con RPC rota ⇒ error visible, NUNCA respaldo a la tabla', async () => {
    srv.state.publicMode = 'missing';
    const s = await initAs('public', 'ok');
    expect(s.loadError).toMatch(/PGRST202/);
    expect(s.people).toHaveLength(0);
    expect(srv.state.reads).toHaveLength(0);
  });

  it('viewer: RPC segura, sin teléfonos, nunca tabla', async () => {
    srv.state.activeRole = 'viewer';
    const s = await initAs('viewer', 'ok');
    expect(s.people.length).toBe(69);
    expect(s.people.every((p) => p.phone === undefined)).toBe(true);
    expect(srv.state.reads).toHaveLength(0);
  });
});

describe('mapeo robusto de filas restauradas', () => {
  it('certs no-arreglo (fila heredada) ⇒ [] sin romper', () => {
    const r = { id: 'x', name: 'X', nickname: null, role: 'journeyman', title: '', parent_id: null, building: '', phone: null, certs: 'basura' as unknown as [], circuits_assigned: null, circuits_done: null, vacant: false } as PeopleRow;
    expect(repo.rowToPerson(r).certs).toEqual([]);
    expect(repo.safeRowToPerson(r).certs).toEqual([]);
  });
});
