/**
 * Regresión del incidente de dic-2026: 69 personas borradas (audit_log 73-141) por un estado
 * local vacío/no hidratado, y re-insert fallido con title = null (23502).
 *
 * Servidor simulado fiel a save_people()/get_people_admin() de supabase/schema.sql:
 * versión, regla de borrado masivo, title NOT NULL. Nunca se toca la tabla directa.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Person } from '../src/lib/types';
import { deleteNeedsConfirm, personToRow, planSave, type PeopleRow, type WriteRow } from '../src/lib/syncPlan';
import { MassDeleteError, formatSaveError, toSaveErrorInfo } from '../src/lib/saveError';

// ─── servidor simulado ──────────────────────────────────────────────────────
const srv = vi.hoisted(() => {
  const state = {
    rows: new Map<string, Record<string, unknown>>(),
    version: 1,
    down: false,
    failCode: null as null | { code: string; message: string; details?: string },
    calls: [] as Array<{ fn: string; args: Record<string, unknown> | undefined }>,
    fromCalls: 0,
  };
  const err = (code: string, message: string, details?: string) => ({ data: null, error: { code, message, details: details ?? null, hint: null } });
  const rule = (n: number, t: number) => n > 0 && (n >= t || n > 5 || (n >= 2 && n * 5 > t));
  const fake = {
    rpc: async (fn: string, args?: Record<string, unknown>) => {
      state.calls.push({ fn, args });
      if (state.down) return { data: null, error: { message: 'TypeError: Failed to fetch', details: '', hint: '', code: '' } };
      if (fn === 'get_people_admin') return { data: { version: state.version, people: [...state.rows.values()] }, error: null };
      if (fn === 'save_people') {
        const a = args as { p_base_version: number; p_upserts: Array<Record<string, unknown>>; p_delete_ids: string[]; p_confirm_deletes: number | null };
        if (a.p_base_version !== state.version) return err('40001', 'conflicto_version', `Versión base ${a.p_base_version}, versión actual ${state.version}.`);
        if (state.failCode) return err(state.failCode.code, state.failCode.message, state.failCode.details);
        for (const u of a.p_upserts) if (u.title === null || u.title === undefined) return err('23502', 'null value in column "title" of relation "people" violates not-null constraint', 'Failing row contains (x, Nombre, null, journeyman, null, ..., (555) 000-0000)');
        const n = a.p_delete_ids.filter((id) => state.rows.has(id)).length;
        if (rule(n, state.rows.size) && a.p_confirm_deletes !== n) return err('P0001', 'borrado_masivo_bloqueado');
        for (const u of a.p_upserts) { state.rows.set(u.id as string, u); state.version++; }
        for (const id of a.p_delete_ids) if (state.rows.delete(id)) state.version++;
        return { data: { ok: true, version: state.version }, error: null };
      }
      return err('PGRST202', `Could not find the function public.${fn}`);
    },
    from: () => { state.fromCalls++; throw new Error('acceso directo a tablas prohibido'); },
    channel: () => { const c = { on: () => c, subscribe: () => c }; return c; },
    removeChannel: () => undefined,
  };
  const cache = new Map<string, { people: unknown[]; cachedAt: string }>();
  return { state, fake, cache };
});

vi.mock('../src/lib/supabase', () => ({ supabase: srv.fake }));
vi.mock('../src/lib/offlineCache', () => ({
  cachePeople: async (people: unknown[], clase: string) => { srv.cache.set(clase, { people, cachedAt: '2026-12-13T00:00:00Z' }); },
  getCachedPeople: async (clase: string) => srv.cache.get(clase) ?? null,
  clearAllCache: async () => srv.cache.clear(),
  clearPublicCache: async () => srv.cache.delete('public'),
}));

const saveCalls = () => srv.state.calls.filter((c) => c.fn === 'save_people');
const wait = (ms = 450) => new Promise((r) => setTimeout(r, ms));

function row(i: number): PeopleRow {
  return {
    id: i === 0 ? 'root-1' : `id${i}`, name: `Persona ${i}`, nickname: null,
    role: i === 0 ? 'jefatura' : 'journeyman', title: '', parent_id: i === 0 ? null : 'root-1',
    building: '301', phone: `(555) 000-${String(i).padStart(4, '0')}`, certs: [], circuits_assigned: null, circuits_done: null, vacant: false,
  };
}
/** El tablero del incidente: 69 personas en el servidor. */
function seed69() {
  srv.state.rows.clear();
  for (let i = 0; i < 69; i++) srv.state.rows.set(row(i).id, { ...row(i) });
  srv.state.version = 500;
  srv.state.down = false;
  srv.state.failCode = null;
  srv.state.calls.length = 0;
  srv.cache.clear();
}

let repo: typeof import('../src/lib/repository');

beforeAll(async () => {
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true });
  Object.defineProperty(globalThis, 'location', { value: { search: '' }, configurable: true });
  Object.defineProperty(globalThis, 'window', {
    value: { matchMedia: () => ({ matches: false }), addEventListener: () => undefined, removeEventListener: () => undefined },
    configurable: true,
  });
  repo = await import('../src/lib/repository');
});

beforeEach(() => {
  seed69();
  repo.setBaseline(null);
});

async function hydrate(): Promise<Person[]> {
  const r = await repo.loadPeople('admin');
  expect(repo.adoptLoad(r)).toBe(true);
  return r!.people;
}

// ─── planificación pura ─────────────────────────────────────────────────────
describe('planSave / personToRow (puro)', () => {
  const ppl = (n: number): Person[] => Array.from({ length: n }, (_, i) => ({ id: `id${i}`, name: `P${i}`, role: 'journeyman', parentId: null, building: '', certs: [] }));

  it('remoto 69 + estado local vacío NO hidratado ⇒ 0 deletes (noop)', () => {
    expect(planSave(null, [])).toEqual({ kind: 'noop' });
  });
  it('sin baseline y con estado local ⇒ bloqueado, nada sale a la red', () => {
    expect(planSave(null, ppl(3))).toEqual({ kind: 'blocked', reason: 'not_hydrated' });
  });
  it('baseline 69 + local vacío ⇒ exige confirmación (delete-all)', () => {
    const p = planSave({ version: 1, people: ppl(69) }, []);
    expect(p.kind).toBe('write');
    if (p.kind === 'write') { expect(p.deleteIds).toHaveLength(69); expect(p.needsConfirm).toBe(true); }
  });
  it('umbral explícito: 1 de 69 libre; 6 de 69 (> 5) o 3 de 10 (> 20 %) exigen confirmación; último exige', () => {
    expect(deleteNeedsConfirm(1, 69)).toBe(false);
    expect(deleteNeedsConfirm(5, 69)).toBe(false);
    expect(deleteNeedsConfirm(6, 69)).toBe(true);
    expect(deleteNeedsConfirm(2, 10)).toBe(false);
    expect(deleteNeedsConfirm(3, 10)).toBe(true);
    expect(deleteNeedsConfirm(1, 1)).toBe(true);
    expect(deleteNeedsConfirm(0, 69)).toBe(false);
  });
  it('title ausente/null ⇒ "" y ninguna columna NOT NULL sale null', () => {
    const weird = { id: 'x', name: '  Ana ', role: 'foreman', parentId: undefined, building: undefined, certs: undefined, title: null } as unknown as Person;
    const r: WriteRow = personToRow(weird);
    expect(r.title).toBe('');
    expect(r.name).toBe('Ana');
    expect(r.building).toBe('');
    expect(r.certs).toEqual([]);
    expect(r.vacant).toBe(false);
    expect(r.parent_id).toBeNull(); // nullable (raíz / Sin asignar)
    for (const k of ['id', 'name', 'role', 'title', 'building', 'certs', 'vacant'] as const) expect(r[k], k).not.toBeNull();
  });
  it("title '' del servidor ≡ ausente en memoria: no genera updates fantasma", () => {
    const base = [{ id: 'a', name: 'A', role: 'super', parentId: null, building: '', certs: [] } as Person];
    expect(planSave({ version: 1, people: base }, [{ ...base[0]!, title: '' }])).toEqual({ kind: 'noop' });
  });
});

// ─── repositorio + servidor simulado ────────────────────────────────────────
describe('repository: guardado seguro', () => {
  it('admin carga por get_people_admin (personas + versión), nunca de la tabla directa', async () => {
    const people = await hydrate();
    expect(people).toHaveLength(69);
    expect(repo.getBaseline()?.version).toBe(500);
    expect(srv.state.fromCalls).toBe(0);
  });

  it('remoto 69 + estado local vacío/no hidratado ⇒ 0 deletes, 0 escrituras', async () => {
    await expect(repo.savePeople([], 'admin')).resolves.toBe('noop');
    await expect(repo.savePeople([{ id: 'n', name: 'N', role: 'super', parentId: null, building: '', certs: [] }], 'admin')).rejects.toMatchObject({ code: 'NO_HIDRATADO' });
    expect(saveCalls()).toHaveLength(0);
    expect(srv.state.rows.size).toBe(69);
  });

  it('carga fallida (servidor caído) con caché de 69 ⇒ no es baseline ⇒ 0 escrituras', async () => {
    await hydrate(); // deja caché editor con 69
    repo.setBaseline(null);
    srv.state.down = true;
    const r = await repo.loadPeople('admin');
    expect(r?.fromRemote).toBe(false);
    expect(r?.people).toHaveLength(69);
    expect(repo.adoptLoad(r)).toBe(false);
    await expect(repo.savePeople(r!.people.slice(1), 'admin')).rejects.toMatchObject({ code: 'NO_HIDRATADO' });
    expect(saveCalls()).toHaveLength(0);
  });

  it('caché/draft vacío ⇒ 0 deletes', async () => {
    srv.state.down = true;
    srv.cache.set('editor', { people: [], cachedAt: 'x' });
    const r = await repo.loadPeople('admin');
    expect(r).toMatchObject({ people: [], fromRemote: false });
    expect(repo.adoptLoad(r)).toBe(false);
    await expect(repo.savePeople([], 'admin')).resolves.toBe('noop');
    expect(saveCalls()).toHaveLength(0);
    expect(srv.state.rows.size).toBe(69);
  });

  it('hidratado 69 + estado vacío (delete-all) ⇒ MassDeleteError, 0 llamadas', async () => {
    await hydrate();
    const e = await repo.savePeople([], 'admin').catch((x) => x);
    expect(e).toBeInstanceOf(MassDeleteError);
    expect(e).toMatchObject({ count: 69, total: 69 });
    expect(saveCalls()).toHaveLength(0);
    expect(repo.getBaseline()?.version).toBe(500);
  });

  it('borrado masivo (6 de 69) rechazado sin confirmación; con confirmación exacta va en UNA llamada', async () => {
    const people = await hydrate();
    await expect(repo.savePeople(people.slice(6), 'admin')).rejects.toBeInstanceOf(MassDeleteError);
    await expect(repo.savePeople(people.slice(6), 'admin', { confirmDeletes: 5 })).rejects.toBeInstanceOf(MassDeleteError);
    expect(saveCalls()).toHaveLength(0);
    await expect(repo.savePeople(people.slice(6), 'admin', { confirmDeletes: 6 })).resolves.toBe('saved');
    expect(saveCalls()).toHaveLength(1);
    expect(saveCalls()[0]!.args).toMatchObject({ p_base_version: 500, p_confirm_deletes: 6 });
    expect(srv.state.rows.size).toBe(63);
  });

  it('borrado normal (1 de 69): una llamada atómica, baseline avanza a la versión del servidor', async () => {
    const people = await hydrate();
    await expect(repo.savePeople(people.filter((p) => p.id !== 'id5'), 'admin')).resolves.toBe('saved');
    expect(saveCalls()[0]!.args).toMatchObject({ p_delete_ids: ['id5'], p_upserts: [], p_confirm_deletes: null });
    expect(repo.getBaseline()?.version).toBe(501);
    expect(repo.getBaseline()?.people).toHaveLength(68);
  });

  it('re-insert de personas sin title (el incidente) ⇒ title "" y entra', async () => {
    await hydrate();
    const back = [...srv.state.rows.values()].map((r) => repo.rowToPerson(r as unknown as PeopleRow));
    // simulamos el baseline vacío tras el borrado y re-insertamos las 69
    srv.state.rows.clear();
    repo.setBaseline({ version: srv.state.version, people: [] });
    await expect(repo.savePeople(back, 'admin')).resolves.toBe('saved');
    const ups = saveCalls()[0]!.args!.p_upserts as WriteRow[];
    expect(ups).toHaveLength(69);
    expect(ups.every((u) => u.title === '')).toBe(true);
    expect(srv.state.rows.size).toBe(69);
  });

  it('versión cambiada en el servidor ⇒ rechazo 40001, baseline NO avanza, error con código', async () => {
    const people = await hydrate();
    srv.state.version = 777; // otro escritor (MCP, otro dispositivo)
    const e = await repo.savePeople(people.filter((p) => p.id !== 'id3'), 'admin').catch((x) => x);
    expect(toSaveErrorInfo(e).code).toBe('40001');
    expect(formatSaveError(e)).toMatch(/código 40001/);
    expect(repo.getBaseline()?.version).toBe(500);
    expect(srv.state.rows.has('id3')).toBe(true);
  });

  it('fallo a mitad (23502) ⇒ nada escrito, baseline NO avanza; error visible con código y sin datos personales', async () => {
    const people = await hydrate();
    srv.state.failCode = { code: '23502', message: 'null value in column "title" of relation "people" violates not-null constraint', details: 'Failing row contains (id1, Persona 1, (555) 000-0001)' };
    const next = people.map((p) => (p.id === 'id1' ? { ...p, name: 'Cambio' } : p));
    const e = await repo.savePeople(next, 'admin').catch((x) => x);
    const msg = formatSaveError(e);
    expect(msg).toMatch(/código 23502/);
    expect(msg).toMatch(/title/);
    expect(msg).not.toMatch(/desconocido|555|Failing row/);
    expect(repo.getBaseline()?.version).toBe(500);
    expect(repo.getBaseline()?.people).toBe(people);
    // reintento: el mismo diff sigue pendiente (no se perdió ni se dio por guardado)
    srv.state.failCode = null;
    await expect(repo.savePeople(next, 'admin')).resolves.toBe('saved');
  });

  it('PostgrestError plano (no instanceof Error) ya no es «error desconocido»', () => {
    const plain = { code: '23502', message: 'null value in column "title"', details: null, hint: null };
    expect(plain instanceof Error).toBe(false);
    expect(formatSaveError(plain)).toMatch(/^No se pudo guardar \(código 23502\)/);
    expect(formatSaveError(undefined)).not.toMatch(/desconocido/);
  });

  it('roles no admin nunca escriben', async () => {
    await hydrate();
    for (const r of ['owner', 'viewer', 'public', null] as const) await expect(repo.savePeople([], r)).resolves.toBe('noop');
    expect(saveCalls()).toHaveLength(0);
  });
});

// ─── store (autosave real) ──────────────────────────────────────────────────
describe('store: autosave seguro', () => {
  let useStore: typeof import('../src/store').useStore;
  beforeAll(async () => {
    ({ useStore } = await import('../src/store'));
  });

  it('carga fallida ⇒ no hidratado, edición bloqueada, 0 escrituras', async () => {
    srv.cache.set('editor', { people: [...srv.state.rows.values()].map((r) => repo.rowToPerson(r as unknown as PeopleRow)), cachedAt: 'x' });
    srv.state.down = true;
    await useStore.getState().init('admin');
    expect(useStore.getState().hydrated).toBe(false);
    useStore.getState().deletePerson('id1');
    useStore.getState().replaceAll([], 'x');
    expect(useStore.getState().people).toHaveLength(69);
    await wait();
    expect(saveCalls()).toHaveLength(0);
  });

  it('vaciar el tablero (replaceAll []) ⇒ diálogo con número exacto, 0 borrados, nunca «Guardado»; Cancelar restaura', async () => {
    await useStore.getState().init('admin');
    expect(useStore.getState().hydrated).toBe(true);
    useStore.getState().replaceAll([], 'vaciado');
    await wait();
    expect(saveCalls()).toHaveLength(0);
    expect(srv.state.rows.size).toBe(69);
    expect(useStore.getState().saveState).toBe('error');
    expect(useStore.getState().confirm?.title).toMatch(/69/);
    useStore.getState().cancelConfirm();
    await wait(700);
    expect(useStore.getState().people).toHaveLength(69);
    expect(saveCalls()).toHaveLength(0);
  });

  it('confirmación explícita ⇒ una sola llamada con p_confirm_deletes exacto', async () => {
    await useStore.getState().init('admin');
    useStore.getState().replaceAll([], 'vaciado');
    await wait();
    useStore.getState().confirm!.onOk();
    await wait();
    expect(saveCalls()).toHaveLength(1);
    expect(saveCalls()[0]!.args).toMatchObject({ p_confirm_deletes: 69 });
    expect(useStore.getState().saveState).toBe('saved');
  });

  it('borrar 1 persona ⇒ guardado normal, «Guardado»', async () => {
    await useStore.getState().init('admin');
    useStore.getState().deletePerson('id7');
    await wait();
    expect(saveCalls()).toHaveLength(1);
    expect(srv.state.rows.has('id7')).toBe(false);
    expect(useStore.getState().saveState).toBe('saved');
  });

  it('fallo del servidor ⇒ toast con código, estado error (no «Guardado»), baseline sin avanzar', async () => {
    await useStore.getState().init('admin');
    srv.state.failCode = { code: '23502', message: 'null value in column "title" of relation "people" violates not-null constraint' };
    useStore.getState().updatePerson('id2', { name: 'Otro' });
    await wait(250);
    expect(useStore.getState().toast?.text).toMatch(/código 23502/);
    expect(useStore.getState().toast?.text).not.toMatch(/desconocido/);
    expect(useStore.getState().saveState).toBe('error');
    expect(repo.getBaseline()?.version).toBe(500);
  });

  it('borrador abierto sobre otra versión ⇒ no se aplica', async () => {
    await useStore.getState().init('admin');
    useStore.setState({ draft: [], draftBase: 1 });
    useStore.getState().applyDraft();
    expect(useStore.getState().people).toHaveLength(69);
    await wait();
    expect(saveCalls()).toHaveLength(0);
  });
});
