/**
 * Almacenamiento local de la Bitácora: interfaz mínima de transacciones sobre «stores» con keyPath.
 * - idbBackend: IndexedDB CRUDO (sin librería), base propia `fb-bitacora` (separada de las del organigrama).
 * - memoryBackend: misma semántica en memoria (tests en Node); atómico por copia.
 * Nunca localStorage para datos.
 */
export const DB_NAME = 'fb-bitacora';
export const DB_VERSION = 1;
export const STORES = ['runs', 'marks', 'entries', 'events', 'media', 'summaries', 'blobs', 'outbox', 'meta'] as const;
export type StoreName = (typeof STORES)[number];
const KEY: Record<StoreName, string> = {
  runs: 'id', marks: 'id', entries: 'id', events: 'id', media: 'id', summaries: 'id', blobs: 'id', outbox: 'id', meta: 'k',
};

export interface Tx {
  get<T = Record<string, unknown>>(s: StoreName, key: string): Promise<T | undefined>;
  getAll<T = Record<string, unknown>>(s: StoreName): Promise<T[]>;
  put(s: StoreName, value: object): Promise<void>;
  delete(s: StoreName, key: string): Promise<void>;
  clear(s: StoreName): Promise<void>;
}

export interface Backend {
  tx<T>(stores: readonly StoreName[], mode: 'readonly' | 'readwrite', fn: (tx: Tx) => Promise<T>): Promise<T>;
  destroy(): Promise<void>;
}

/* ───────── memoria (tests) ───────── */
export function memoryBackend(): Backend & { dump(): Record<string, unknown[]> } {
  let data = new Map<StoreName, Map<string, object>>(STORES.map((s) => [s, new Map()]));
  const clone = <T>(v: T): T => (v instanceof Blob ? v : structuredClone(v));
  return {
    async tx(stores, mode, fn) {
      const work = new Map([...data].map(([k, v]) => [k, new Map([...v].map(([kk, vv]) => [kk, vv]))]));
      const t: Tx = {
        async get(s, k) { const v = work.get(s)!.get(k); return v === undefined ? undefined : clone(v) as never; },
        async getAll(s) { return [...work.get(s)!.values()].map(clone) as never; },
        async put(s, v) {
          if (mode !== 'readwrite') throw new Error('readonly');
          if (!stores.includes(s)) throw new Error(`store ${s} fuera de la transacción`);
          const copy = { ...(v as Record<string, unknown>) };
          for (const [k, x] of Object.entries(copy)) if (!(x instanceof Blob)) copy[k] = structuredClone(x);
          work.get(s)!.set(String((v as Record<string, unknown>)[KEY[s]]), copy);
        },
        async delete(s, k) { work.get(s)!.delete(k); },
        async clear(s) { work.get(s)!.clear(); },
      };
      const out = await fn(t);
      if (mode === 'readwrite') data = work; // commit atómico
      return out;
    },
    async destroy() { data = new Map(STORES.map((s) => [s, new Map()])); },
    dump() { return Object.fromEntries([...data].map(([k, v]) => [k, [...v.values()]])); },
  };
}

/* ───────── IndexedDB crudo ───────── */
const req = <T>(r: IDBRequest<T>) => new Promise<T>((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

function openDb(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB_NAME, DB_VERSION);
    r.onupgradeneeded = () => {
      const db = r.result;
      for (const s of STORES) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s, { keyPath: KEY[s] });
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
    r.onblocked = () => rej(new Error('La base local está bloqueada por otra pestaña.'));
  });
}

export function idbBackend(): Backend {
  let dbp: Promise<IDBDatabase> | null = null;
  const db = () => (dbp ??= openDb());
  return {
    async tx(stores, mode, fn) {
      const d = await db();
      const t = d.transaction(stores as StoreName[], mode);
      const done = new Promise<void>((res, rej) => {
        t.oncomplete = () => res();
        t.onabort = () => rej(t.error ?? new DOMException('Transacción abortada', 'AbortError'));
        t.onerror = () => rej(t.error);
      });
      const api: Tx = {
        get: (s, k) => req(t.objectStore(s).get(k)) as never,
        getAll: (s) => req(t.objectStore(s).getAll()) as never,
        put: async (s, v) => { await req(t.objectStore(s).put(v)); },
        delete: async (s, k) => { await req(t.objectStore(s).delete(k)); },
        clear: async (s) => { await req(t.objectStore(s).clear()); },
      };
      let out: Awaited<ReturnType<typeof fn>>;
      try {
        out = await fn(api);
      } catch (e) {
        try { t.abort(); } catch { /* ya terminada */ }
        await done.catch(() => undefined);
        throw e;
      }
      await done; // QuotaExceededError llega aquí (onabort) y se propaga a quien guardó
      return out;
    },
    async destroy() {
      if (dbp) (await dbp).close();
      dbp = null;
      await new Promise<void>((res, rej) => {
        const r = indexedDB.deleteDatabase(DB_NAME);
        r.onsuccess = () => res();
        r.onerror = () => rej(r.error);
        r.onblocked = () => res();
      });
    },
  };
}
