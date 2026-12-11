/**
 * Caché offline: guarda la última copia de people en IndexedDB.
 * Se lee cuando no hay conexión a Supabase.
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

export async function cachePeople(people: Person[]): Promise<void> {
  try {
    await setVal('people', people);
    await setVal('cached_at', new Date().toISOString());
  } catch { /* sin IDB disponible */ }
}

export async function getCachedPeople(): Promise<{ people: Person[]; cachedAt: string } | null> {
  try {
    const people = await getVal<Person[]>('people');
    const cachedAt = await getVal<string>('cached_at');
    if (people && cachedAt) return { people, cachedAt };
  } catch { /* sin IDB disponible */ }
  return null;
}
