/**
 * Repositorio local de la Bitácora. «El dispositivo manda»: toda acción se escribe PRIMERO aquí
 * (registro + su entrada de outbox en la MISMA transacción) y la UI responde al instante.
 * Implementa SyncStore para el motor de sync. Sin borrados de registros: solo `wipe()` (C10).
 */
import type { PullPage, TableName } from '../shared/protocol';
import { emptyDataset, type Dataset, type LocalMedia, type OutboxItem } from '../core/model';
import { backoffMs, type SyncStore } from '../core/sync';
import type { Backend, StoreName } from './backend';

const DATA_STORES: TableName[] = ['runs', 'marks', 'entries', 'events', 'media', 'summaries'];

export interface Repo extends SyncStore {
  loadAll(): Promise<Dataset>;
  add(t: Exclude<TableName, 'media'>, row: object): Promise<void>;
  /** Entrada + (opcional) su media + el binario, TODO en una transacción (nunca foto sin entrada ni al revés). */
  addEntry(entry: object, media?: { row: object; blob: Blob }): Promise<void>;
  getMeta<T>(k: string): Promise<T | undefined>;
  setMeta(k: string, v: unknown): Promise<void>;
  outbox(): Promise<OutboxItem[]>;
  pendingCount(): Promise<number>;
  localBlob(mediaId: string): Promise<Blob | null>;
  wipe(): Promise<void>;
}

export function createRepo(b: Backend, rand: () => number = Math.random): Repo {
  async function nextSeq(tx: Parameters<Parameters<Backend['tx']>[2]>[0]): Promise<number> {
    const cur = (await tx.get<{ k: string; v: number }>('meta', 'outboxSeq'))?.v ?? 0;
    await tx.put('meta', { k: 'outboxSeq', v: cur + 1 });
    return cur + 1;
  }
  const outboxItem = (id: string, t: TableName, seq: number): OutboxItem => ({
    id, t, seq, enqueuedAt: Date.now(), attempts: 0, nextAt: 0, state: 'pending',
  });

  const repo: Repo = {
    async loadAll() {
      return b.tx(DATA_STORES, 'readonly', async (tx) => {
        const d = emptyDataset();
        for (const s of DATA_STORES) (d as unknown as Record<string, unknown[]>)[s] = await tx.getAll(s);
        return d;
      });
    },

    async add(t, row) {
      await b.tx([t, 'outbox', 'meta'], 'readwrite', async (tx) => {
        const id = (row as { id: string }).id;
        if (await tx.get(t, id)) return; // mismo UUID = mismo registro (idempotente también en local)
        await tx.put(t, { ...row, _sync: 'pending' });
        await tx.put('outbox', outboxItem(id, t, await nextSeq(tx)));
      });
    },

    async addEntry(entry, media) {
      const stores: StoreName[] = media ? ['entries', 'media', 'blobs', 'outbox', 'meta'] : ['entries', 'outbox', 'meta'];
      await b.tx(stores, 'readwrite', async (tx) => {
        const id = (entry as { id: string }).id;
        if (await tx.get('entries', id)) return;
        await tx.put('entries', { ...entry, _sync: 'pending' });
        await tx.put('outbox', outboxItem(id, 'entries', await nextSeq(tx)));
        if (media) {
          const mid = (media.row as { id: string }).id;
          await tx.put('blobs', { id: mid, blob: media.blob });
          await tx.put('media', { ...media.row, _sync: 'pending', _uploaded: false, _hasBlob: true });
          await tx.put('outbox', outboxItem(mid, 'media', await nextSeq(tx)));
        }
      });
    },

    async getMeta<T>(k: string) {
      return b.tx(['meta'], 'readonly', async (tx) => (await tx.get<{ k: string; v: T }>('meta', k))?.v);
    },
    async setMeta(k, v) {
      await b.tx(['meta'], 'readwrite', (tx) => tx.put('meta', { k, v }));
    },
    async outbox() {
      return b.tx(['outbox'], 'readonly', async (tx) => (await tx.getAll<OutboxItem>('outbox')).sort((a, c) => a.seq - c.seq));
    },
    async pendingCount() {
      return (await repo.outbox()).filter((i) => i.state === 'pending').length;
    },
    async localBlob(id) {
      return b.tx(['blobs'], 'readonly', async (tx) => (await tx.get<{ id: string; blob: Blob }>('blobs', id))?.blob ?? null);
    },
    async wipe() {
      await b.destroy();
    },

    /* ───── SyncStore ───── */
    async due(now, limit) {
      return (await repo.outbox()).filter((i) => i.state === 'pending' && i.nextAt <= now).slice(0, limit);
    },
    async row(t, id) {
      return b.tx([t], 'readonly', async (tx) => (await tx.get(t, id)) ?? null);
    },
    async blob(id) {
      return repo.localBlob(id);
    },
    async setUploaded(id, uploaded) {
      await b.tx(['media'], 'readwrite', async (tx) => {
        const m = await tx.get<LocalMedia>('media', id);
        if (m) await tx.put('media', { ...m, _uploaded: uploaded });
      });
    },
    async synced(ids) {
      if (!ids.length) return;
      await b.tx([...DATA_STORES, 'outbox'], 'readwrite', async (tx) => {
        for (const id of ids) {
          const ob = await tx.get<OutboxItem>('outbox', id);
          const stores = ob ? [ob.t] : DATA_STORES;
          for (const s of stores) {
            const r = await tx.get<Record<string, unknown>>(s, id);
            if (r) { await tx.put(s, { ...r, _sync: 'synced', _err: undefined }); break; }
          }
          if (ob) await tx.delete('outbox', id);
        }
      });
    },
    async rejected(list) {
      if (!list.length) return;
      await b.tx([...DATA_STORES, 'outbox'], 'readwrite', async (tx) => {
        for (const { id, reason } of list) {
          const ob = await tx.get<OutboxItem>('outbox', id);
          if (!ob) continue;
          await tx.put('outbox', { ...ob, state: 'rejected', lastError: reason });
          const r = await tx.get<Record<string, unknown>>(ob.t, id);
          if (r) await tx.put(ob.t, { ...r, _sync: 'rejected', _err: reason });
        }
      });
    },
    async retryLater(ids, now, reason) {
      if (!ids.length) return;
      await b.tx(['outbox'], 'readwrite', async (tx) => {
        for (const id of ids) {
          const ob = await tx.get<OutboxItem>('outbox', id);
          if (!ob || ob.state !== 'pending') continue;
          const attempts = ob.attempts + 1;
          await tx.put('outbox', { ...ob, attempts, nextAt: now + backoffMs(attempts, rand()), lastError: reason });
        }
      });
    },
    async applyPulled(rows: PullPage['rows']) {
      let n = 0;
      await b.tx([...DATA_STORES, 'outbox'], 'readwrite', async (tx) => {
        for (const { t, row } of rows) {
          if (!DATA_STORES.includes(t)) continue;
          const id = String(row.id);
          const cur = await tx.get<Record<string, unknown>>(t, id);
          if (cur && cur._sync === 'synced') continue;
          // Postgres devuelve timestamptz como «…+00:00»: se normaliza a ISO «…Z» para ordenar igual.
          const norm: Record<string, unknown> = {};
          for (const [k, v] of Object.entries(row)) norm[k] = typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v) ? new Date(v).toISOString() : v;
          await tx.put(t, { ...(cur ?? {}), ...norm, _sync: 'synced', ...(t === 'media' ? { _uploaded: true, _hasBlob: !!cur?._hasBlob } : {}) });
          if (await tx.get('outbox', id)) await tx.delete('outbox', id);
          if (!cur) n++;
        }
      });
      return n;
    },
    async cursor() {
      return (await repo.getMeta<number>('pullCursor')) ?? 0;
    },
    async setCursor(n) {
      await repo.setMeta('pullCursor', n);
    },
  };
  return repo;
}
