/**
 * Capa repositorio. Usa Supabase como fuente de verdad cuando está disponible;
 * IndexedDB como caché offline y para settings/draft (datos locales).
 */
import { supabase, type DataRole } from './supabase';
import { cachePeople, getCachedPeople } from './offlineCache';
import { isBadge } from './alerts';
import { canEditRole, isSafeRole, roleToCacheClass } from './permissions';
import type { Person } from './types';
import { planSave, type Baseline, type PeopleRow } from './syncPlan';
import { MassDeleteError, SyncError, logSaveError } from './saveError';

export type { PeopleRow } from './syncPlan';

// ─── IndexedDB (settings + draft + fallback) ─────────────────────────────────

const DB = 'tablero-cuadrillas';
const STORE = 'kv';

function openIdb(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => res(req.result);
    req.onerror = () => rej(req.error);
  });
}

async function idbGet<T>(key: string): Promise<T | undefined> {
  const db = await openIdb();
  return new Promise((res, rej) => {
    const r = db.transaction(STORE).objectStore(STORE).get(key);
    r.onsuccess = () => res(r.result as T | undefined);
    r.onerror = () => rej(r.error);
  });
}

async function idbSet(key: string, value: unknown): Promise<void> {
  const db = await openIdb();
  return new Promise((res, rej) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(value, key);
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
}

// ─── Mapeo Supabase ↔ Person ─────────────────────────────────────────────────

/** Convierte una fila snake_case (tabla o RPC) a Person camelCase. */
export function rowToPerson(r: PeopleRow): Person {
  return {
    id: r.id,
    name: r.name,
    ...(r.nickname ? { nickname: r.nickname } : {}),
    role: r.role as Person['role'],
    ...(r.title ? { title: r.title } : {}),
    parentId: r.parent_id,
    building: r.building ?? '',
    ...(r.phone ? { phone: r.phone } : {}),
    certs: r.certs ?? [],
    ...(r.circuits_assigned != null ? { circuitsAssigned: r.circuits_assigned } : {}),
    ...(r.circuits_done != null ? { circuitsDone: r.circuits_done } : {}),
    ...(r.vacant ? { vacant: true } : {}),
  };
}

/**
 * Mapeo para datos «seguros» (viewer / observador público). Defensa en el cliente aunque el
 * servidor fallara: fuerza phone = null y quita cualquier cert de tipo badge/gafete.
 */
export function safeRowToPerson(r: PeopleRow): Person {
  const p = rowToPerson({ ...r, phone: null, certs: (r.certs ?? []).filter((c) => !isBadge(c?.type ?? '')) });
  delete p.phone;
  return p;
}

/** Re-sanea personas ya mapeadas (p. ej. leídas de caché) antes de mostrarlas a viewer/observador. */
export function sanitizeSafePeople(list: Person[]): Person[] {
  return list.map((p) => {
    const { phone: _phone, ...rest } = p;
    return { ...rest, certs: (p.certs ?? []).filter((c) => !isBadge(c?.type ?? '')) };
  });
}

// ─── Online state (reactivo) ─────────────────────────────────────────────────

export let isOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
export let cachedAt: string | null = null;

/** Registra listeners de conectividad; devuelve cleanup. */
export function initOnlineListeners(onChange: (online: boolean) => void): () => void {
  const goOnline = () => { isOnline = true; onChange(true); };
  const goOffline = () => { isOnline = false; onChange(false); };
  window.addEventListener('online', goOnline);
  window.addEventListener('offline', goOffline);
  return () => {
    window.removeEventListener('online', goOnline);
    window.removeEventListener('offline', goOffline);
  };
}

// ─── Load ────────────────────────────────────────────────────────────────────

export interface LoadResult {
  people: Person[];
  cachedAt: string | null;
  /**
   * true SOLO si los datos vienen del servidor en esta llamada (no de caché).
   * Es el único origen válido para un baseline de guardado.
   */
  fromRemote: boolean;
  /** data_version leída en la misma instantánea (solo admin/owner, solo fromRemote). */
  version: number | null;
}

/** Respuesta de get_people_admin(): personas + versión en una sola instantánea. */
interface AdminSnapshot { version: number | string | null; people: PeopleRow[] | null }

export async function loadPeople(role?: DataRole | null): Promise<LoadResult | undefined> {
  if (!supabase) {
    // Sin Supabase: modo legacy IndexedDB (no hay servidor que borrar)
    const people = await idbGet<Person[]>('people');
    return people ? { people, cachedAt: null, fromRemote: false, version: null } : undefined;
  }

  // Sin rol activo: no devolver caché ni datos
  if (!role) return undefined;

  const clase = roleToCacheClass(role);

  try {
    let people: Person[];
    let version: number | null = null;

    if (role === 'public') {
      // Observador sin cuenta: SOLO la RPC pública (lista explícita de columnas, sin teléfonos ni badges)
      const { data, error } = await supabase.rpc('get_people_public');
      if (error) throw error;
      people = (data as PeopleRow[]).map(safeRowToPerson);
    } else if (role === 'viewer') {
      // Viewer con cuenta usa la función segura (sin teléfonos ni badges)
      const { data, error } = await supabase.rpc('get_people_safe');
      if (error) throw error;
      people = (data as PeopleRow[]).map(safeRowToPerson);
    } else {
      // Admin/owner: personas + versión en UNA instantánea. Falla (42501) si el rol no está
      // activo: nunca «0 personas» silencioso por RLS, que antes se tomaba como tablero vacío.
      const { data, error } = await supabase.rpc('get_people_admin');
      if (error) throw error;
      const snap = data as AdminSnapshot | null;
      const v = Number(snap?.version);
      if (!snap || !Array.isArray(snap.people) || !Number.isFinite(v)) {
        throw new SyncError('RESPUESTA_INVALIDA', 'Respuesta de get_people_admin sin people/version');
      }
      people = snap.people.map(rowToPerson);
      version = v;
    }

    isOnline = true;
    cachedAt = null;
    // Cachear para offline (separado por clase)
    await cachePeople(people, clase);
    return { people, cachedAt: new Date().toISOString(), fromRemote: true, version };
  } catch (err) {
    logSaveError('load', err);
    // Sin conexión o error: leer caché de la misma clase. Solo LECTURA: nunca es baseline.
    isOnline = false;
    const cached = await getCachedPeople(clase);
    if (cached) {
      cachedAt = cached.cachedAt;
      const list = isSafeRole(role) ? sanitizeSafePeople(cached.people) : cached.people;
      return { people: list, cachedAt: cached.cachedAt, fromRemote: false, version: null };
    }
    return undefined;
  }
}

// ─── Save (RPC transaccional save_people) ───────────────────────────────────

/**
 * Baseline confirmado por el servidor. null ⇒ no hidratado ⇒ no se escribe nada.
 * Solo lo fijan: una carga remota exitosa de admin (con versión) o un guardado exitoso.
 */
let baseline: Baseline | null = null;

export function setBaseline(b: Baseline | null) {
  baseline = b;
}
export function getBaseline(): Baseline | null {
  return baseline;
}
/** Fija el baseline desde un LoadResult, solo si es remoto y trae versión. Devuelve si lo fijó. */
export function adoptLoad(r: LoadResult | undefined): boolean {
  if (r && r.fromRemote && r.version != null && Number.isFinite(r.version)) {
    baseline = { version: r.version, people: r.people };
    return true;
  }
  return false;
}

/** Guardados en curso: se serializan para que cada uno parta del baseline del anterior. */
let chain: Promise<unknown> = Promise.resolve();
let inflight = 0;
export const isSaving = () => inflight > 0;

export type SaveOutcome = 'noop' | 'saved';

export interface SaveOptions {
  /**
   * Número EXACTO de borrados que el usuario confirmó en un diálogo explícito.
   * El autosave nunca lo pasa; sin él, un borrado masivo se rechaza (MassDeleteError).
   */
  confirmDeletes?: number;
}

export function savePeople(current: Person[], role?: DataRole | null, opts: SaveOptions = {}): Promise<SaveOutcome> {
  const run = () => doSave(current, role, opts);
  const p = chain.then(run, run);
  chain = p.catch(() => undefined);
  return p;
}

async function doSave(current: Person[], role: DataRole | null | undefined, opts: SaveOptions): Promise<SaveOutcome> {
  // Solo el admin escribe; cualquier otro rol (owner, viewer, public) nunca llega a la red
  if (!supabase || !canEditRole(role, true)) return 'noop';

  const plan = planSave(baseline, current);
  if (plan.kind === 'noop') return 'noop';
  if (plan.kind === 'blocked') {
    throw new SyncError('NO_HIDRATADO', 'No hay copia confirmada del servidor; no se escribió nada.');
  }
  if (!isOnline) throw new SyncError('SIN_CONEXION', 'Sin conexión: el cambio no se envió.');
  if (plan.needsConfirm && opts.confirmDeletes !== plan.deleteIds.length) {
    throw new MassDeleteError(plan.deleteIds.length, plan.total);
  }

  inflight++;
  try {
    const { data, error } = await supabase.rpc('save_people', {
      p_base_version: plan.baseVersion,
      p_upserts: plan.upserts,
      p_delete_ids: plan.deleteIds,
      p_confirm_deletes: plan.needsConfirm ? plan.deleteIds.length : null,
    });
    if (error) throw error;
    const v = Number((data as { version?: unknown } | null)?.version);
    if (!Number.isFinite(v)) throw new SyncError('RESPUESTA_INVALIDA', 'save_people no devolvió versión');
    // Solo tras éxito COMPLETO (transacción confirmada) avanza el baseline.
    baseline = { version: v, people: current };
  } finally {
    inflight--;
  }

  // Actualizar caché (best effort: el servidor ya confirmó)
  await cachePeople(current, 'editor');
  return 'saved';
}

// ─── Realtime ────────────────────────────────────────────────────────────────

type RealtimeCallback = () => void;

/** Intervalo de refresco del observador público (sin realtime: no expone filas de people). */
export const PUBLIC_REFRESH_MS = 60_000;

/**
 * Suscribe a cambios para recargar datos.
 * - public: SIN realtime. Refresco por RPC cada PUBLIC_REFRESH_MS y al volver a la pestaña.
 * - viewer: escucha data_version (solo un número, requiere sesión con rol activo).
 * - admin/owner: escucha cambios directos en people.
 * Devuelve función de desuscripción.
 */
export function subscribeRealtime(role: DataRole | null, onRefresh: RealtimeCallback): () => void {
  if (!supabase || !role) return () => {};

  if (role === 'public') {
    const tick = () => { if (document.visibilityState === 'visible') onRefresh(); };
    const timer = setInterval(tick, PUBLIC_REFRESH_MS);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }

  if (role === 'viewer') {
    const channel = supabase
      .channel('data-version')
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'data_version' }, () => {
        onRefresh();
      })
      .subscribe();

    return () => { supabase!.removeChannel(channel); };
  }

  const channel = supabase
    .channel('people-changes')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'people' }, () => {
      onRefresh();
    })
    .subscribe();

  return () => { supabase!.removeChannel(channel); };
}

// ─── Cache cleanup ───────────────────────────────────────────────────────────

export { clearAllCache, clearPublicCache } from './offlineCache';

// ─── Draft & Settings (siempre IndexedDB, son locales) ──────────────────────

/** Borrador guardado con la versión del servidor sobre la que se empezó. */
export interface StoredDraft { people: Person[]; baseVersion: number | null }

/** Lee el borrador. Formato viejo (arreglo sin versión) ⇒ baseVersion null (se trata como viejo). */
export async function loadDraft(): Promise<StoredDraft | null> {
  const raw = await idbGet<Person[] | StoredDraft | null>('draft');
  if (!raw) return null;
  if (Array.isArray(raw)) return { people: raw, baseVersion: null };
  return Array.isArray(raw.people) ? { people: raw.people, baseVersion: raw.baseVersion ?? null } : null;
}
export const saveDraft = (draft: Person[] | null, baseVersion: number | null) =>
  idbSet('draft', draft ? ({ people: draft, baseVersion } satisfies StoredDraft) : null);
export const loadSettings = <T>() => idbGet<T>('settings');
export const saveSettings = (s: unknown) => idbSet('settings', s);
