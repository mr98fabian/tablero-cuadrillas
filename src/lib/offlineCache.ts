/**
 * Caché offline: guarda la última copia de people en IndexedDB.
 * Se lee cuando no hay conexión a Supabase.
 * Separa editor (owner/admin, datos completos), viewer (safe) y public (observador sin cuenta).
 */
import type { Person } from './types';

const DB = 'cuadrilla-cache';
const STORE = 'kv';

function open(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => res(req.result);
    req.onerror = () => rej(req.error);
  });
}

async function getVal<T>(key: string): Promise<T | undefined> {
  const db = await open();
  return new Promise((res, rej) => {
    const r = db.transaction(STORE).objectStore(STORE).get(key);
    r.onsuccess = () => res(r.result as T | undefined);
    r.onerror = () => rej(r.error);
  });
}

async function setVal(key: string, value: unknown): Promise<void> {
  const db = await open();
  return new Promise((res, rej) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(value, key);
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
}

async function delVal(key: string): Promise<void> {
  const db = await open();
  return new Promise((res, rej) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).delete(key);
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
}

export type CacheClass = 'editor' | 'viewer' | 'public';

export async function cachePeople(people: Person[], clase: CacheClass): Promise<void> {
  try {
    await setVal(`people:${clase}`, people);
    await setVal(`cached_at:${clase}`, new Date().toISOString());
  } catch { /* sin IDB disponible */ }
}

/** Devuelve caché solo si coincide la clase pedida. */
export async function getCachedPeople(clase: CacheClass): Promise<{ people: Person[]; cachedAt: string } | null> {
  try {
    const people = await getVal<Person[]>(`people:${clase}`);
    const cachedAt = await getVal<string>(`cached_at:${clase}`);
    if (people && cachedAt) return { people, cachedAt };
  } catch { /* sin IDB disponible */ }
  return null;
}

/** Limpia solo la caché del observador público (salir del modo observador). */
export async function clearPublicCache(): Promise<void> {
  try {
    await Promise.all([delVal('people:public'), delVal('cached_at:public')]);
  } catch { /* sin IDB disponible */ }
}

/** Limpia todas las clases de caché + el IDB 'people' legacy. */
export async function clearAllCache(): Promise<void> {
  try {
    await Promise.all([
      delVal('people:editor'),
      delVal('cached_at:editor'),
      delVal('people:viewer'),
      delVal('cached_at:viewer'),
      delVal('people:public'),
      delVal('cached_at:public'),
      delVal('people'),       // legacy key
      delVal('cached_at'),    // legacy key
    ]);
  } catch { /* sin IDB disponible */ }
}
