/**
 * Capa repositorio. Usa Supabase como fuente de verdad cuando está disponible;
 * IndexedDB como caché offline y para settings/draft (datos locales).
 */
import { supabase, type DataRole } from './supabase';
import { cachePeople, getCachedPeople } from './offlineCache';
import { isBadge } from './alerts';
import { canEditRole, isSafeRole, roleToCacheClass } from './permissions';
import type { Person } from './types';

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

export interface PeopleRow {
  id: string;
  name: string;
  nickname: string | null;
  role: string;
  title: string | null;
  parent_id: string | null;
  building: string;
  phone: string | null;
  certs: Array<{ type: string; expires: string | null }>;
  circuits_assigned: number | null;
  circuits_done: number | null;
  vacant: boolean;
}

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

function personToRow(p: Person): PeopleRow {
  return {
    id: p.id,
    name: p.name,
    nickname: p.nickname ?? null,
    role: p.role,
    title: p.title ?? null,
    parent_id: p.parentId,
    building: p.building,
    phone: p.phone ?? null,
    certs: p.certs,
    circuits_assigned: p.circuitsAssigned ?? null,
    circuits_done: p.circuitsDone ?? null,
    vacant: p.vacant ?? false,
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

export interface LoadResult { people: Person[]; cachedAt: string | null; }

export async function loadPeople(role?: DataRole | null): Promise<LoadResult | undefined> {
  if (!supabase) {
    // Sin Supabase: modo legacy IndexedDB
    const people = await idbGet<Person[]>('people');
    return people ? { people, cachedAt: null } : undefined;
  }

  // Sin rol activo: no devolver caché ni datos
  if (!role) return undefined;

  const clase = roleToCacheClass(role);

  try {
    let people: Person[];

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
      // Admin/owner: lectura directa de la tabla
      const { data, error } = await supabase.from('people').select('*');
      if (error) throw error;
      people = (data as PeopleRow[]).map(rowToPerson);
    }

    isOnline = true;
    cachedAt = null;
    // Cachear para offline (separado por clase)
    await cachePeople(people, clase);
    // Devolver hora del cache recién escrito
    return { people, cachedAt: new Date().toISOString() };
  } catch {
    // Sin conexión: leer caché de la misma clase
    isOnline = false;
    const cached = await getCachedPeople(clase);
    if (cached) {
      cachedAt = cached.cachedAt;
      const list = isSafeRole(role) ? sanitizeSafePeople(cached.people) : cached.people;
      return { people: list, cachedAt: cached.cachedAt };
    }
    return undefined;
  }
}

// ─── Save (sync diffs a Supabase) ───────────────────────────────────────────

let lastSynced: Person[] = [];

export function setLastSynced(people: Person[]) {
  lastSynced = people;
}

export async function savePeople(current: Person[], role?: DataRole | null): Promise<void> {
  // Solo el admin escribe; cualquier otro rol (owner, viewer, public) nunca llega a la red
  if (!supabase || !isOnline || !canEditRole(role, true)) {
    // Offline: NO escribimos a IDB 'people' (loadPeople con Supabase nunca lo lee)
    return;
  }

  const prevMap = new Map(lastSynced.map((p) => [p.id, p]));
  const currMap = new Map(current.map((p) => [p.id, p]));

  const toInsert: PeopleRow[] = [];
  const toUpdate: PeopleRow[] = [];
  const toDeleteIds: string[] = [];

  for (const p of current) {
    const prev = prevMap.get(p.id);
    if (!prev) {
      toInsert.push(personToRow(p));
    } else if (JSON.stringify(prev) !== JSON.stringify(p)) {
      toUpdate.push(personToRow(p));
    }
  }

  for (const p of lastSynced) {
    if (!currMap.has(p.id)) toDeleteIds.push(p.id);
  }

  if (!toInsert.length && !toUpdate.length && !toDeleteIds.length) return;

  const ops: PromiseLike<unknown>[] = [];
  if (toInsert.length) ops.push(supabase.from('people').insert(toInsert).then(({ error }) => { if (error) throw error; }));
  if (toUpdate.length) ops.push(supabase.from('people').upsert(toUpdate).then(({ error }) => { if (error) throw error; }));
  if (toDeleteIds.length) ops.push(supabase.from('people').delete().in('id', toDeleteIds).then(({ error }) => { if (error) throw error; }));

  await Promise.all(ops);
  lastSynced = current;

  // Actualizar caché
  await cachePeople(current, 'editor');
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

export const loadDraft = () => idbGet<Person[] | null>('draft');
export const saveDraft = (draft: Person[] | null) => idbSet('draft', draft);
export const loadSettings = <T>() => idbGet<T>('settings');
export const saveSettings = (s: unknown) => idbSet('settings', s);
