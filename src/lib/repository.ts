/**
 * Capa repositorio. Usa Supabase como fuente de verdad cuando está disponible;
 * IndexedDB como caché offline y para settings/draft (datos locales).
 */
import { supabase, type AppRole } from './supabase';
import { cachePeople, getCachedPeople, clearAllCache, type CacheClass } from './offlineCache';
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

function roleToCacheClass(role: AppRole | null | undefined): CacheClass {
  return role === 'viewer' ? 'viewer' : 'editor';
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

export async function loadPeople(role?: AppRole | null): Promise<LoadResult | undefined> {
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

    if (role === 'viewer') {
      // Viewer usa la función segura (sin teléfonos ni badges)
      const { data, error } = await supabase.rpc('get_people_safe');
      if (error) throw error;
      // get_people_safe devuelve jsonb — to_jsonb(p) produce snake_case
      people = (data as PeopleRow[]).map(rowToPerson);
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
      return { people: cached.people, cachedAt: cached.cachedAt };
    }
    return undefined;
  }
}

// ─── Save (sync diffs a Supabase) ───────────────────────────────────────────

let lastSynced: Person[] = [];

export function setLastSynced(people: Person[]) {
  lastSynced = people;
}

export async function savePeople(current: Person[]): Promise<void> {
  if (!supabase || !isOnline) {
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

/**
 * Suscribe a cambios en la tabla people (admin/owner) o data_version (viewer).
 * Llama `onRefresh` cuando hay cambios para que el store recargue.
 * Devuelve función de desuscripción.
 */
export function subscribeRealtime(role: AppRole | null, onRefresh: RealtimeCallback): () => void {
  if (!supabase || !role) return () => {};

  if (role === 'viewer') {
    // Viewer: escucha cambios en data_version
    const channel = supabase
      .channel('data-version')
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'data_version' }, () => {
        onRefresh();
      })
      .subscribe();

    return () => { supabase!.removeChannel(channel); };
  }

  // Admin/owner: escucha cambios directos en people
  const channel = supabase
    .channel('people-changes')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'people' }, () => {
      onRefresh();
    })
    .subscribe();

  return () => { supabase!.removeChannel(channel); };
}

// ─── Cache cleanup ───────────────────────────────────────────────────────────

export { clearAllCache } from './offlineCache';

// ─── Draft & Settings (siempre IndexedDB, son locales) ──────────────────────

export const loadDraft = () => idbGet<Person[] | null>('draft');
export const saveDraft = (draft: Person[] | null) => idbSet('draft', draft);
export const loadSettings = <T>() => idbGet<T>('settings');
export const saveSettings = (s: unknown) => idbSet('settings', s);
