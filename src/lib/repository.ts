/**
 * Capa repositorio. Los componentes solo conocen estas funciones;
 * para pasar de IndexedDB a una API (p. ej. Railway) basta reescribir este archivo.
 */
import type { Person } from './types';

const DB = 'tablero-cuadrillas';
const STORE = 'kv';

function open(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => res(req.result);
    req.onerror = () => rej(req.error);
  });
}

async function get<T>(key: string): Promise<T | undefined> {
  const db = await open();
  return new Promise((res, rej) => {
    const r = db.transaction(STORE).objectStore(STORE).get(key);
    r.onsuccess = () => res(r.result as T | undefined);
    r.onerror = () => rej(r.error);
  });
}

async function set(key: string, value: unknown): Promise<void> {
  const db = await open();
  return new Promise((res, rej) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(value, key);
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
}

export const loadPeople = () => get<Person[]>('people');
export const savePeople = (people: Person[]) => set('people', people);
export const loadDraft = () => get<Person[] | null>('draft');
export const saveDraft = (draft: Person[] | null) => set('draft', draft);
export const loadSettings = <T>() => get<T>('settings');
export const saveSettings = (s: unknown) => set('settings', s);
