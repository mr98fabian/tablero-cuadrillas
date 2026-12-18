/**
 * Motor de sync de la Bitácora (outbox). Puro respecto a red y almacenamiento: ambos entran inyectados.
 * Reglas (MISION paso 7 / investigación §2b, §2d):
 *  - Antes de drenar: ping real (red + cookie). 401 → NO se drena: la cola se pausa (C10).
 *  - Lotes serializados (single-flight) a /api/fb/sync; el servidor hace on conflict (id) do nothing.
 *  - Binario primero (URL firmada a ruta determinista; «ya existe» = éxito), luego entrada+media juntas.
 *  - Rechazados por el servidor → quedan visibles como rechazados (no bucle). Red/5xx → backoff exponencial.
 *  - Nunca se marca «sincronizado» sin el ack del servidor.
 */
import { MAX_BATCH_ITEMS, type MediaSignResponse, type PullPage, type SyncItem, type SyncResponse, type TableName } from '../shared/protocol';
import type { LocalMedia, OutboxItem } from './model';

export type NetFail = 'offline' | 'server' | 'unauthorized';
export class NetError extends Error {
  constructor(readonly kind: NetFail, message: string) {
    super(message);
  }
}

export interface SyncNet {
  ping(): Promise<'ok' | 'unauthorized' | 'offline'>;
  mediaSign(m: { media_id: string; kind: string; mime: string; bytes: number; taken_at: string }): Promise<MediaSignResponse>;
  /** PUT del binario a la URL firmada. 'exists' = Storage dice que ya estaba (reintento). */
  upload(url: string, blob: Blob, mime: string): Promise<'ok' | 'exists' | 'rejected'>;
  sync(items: SyncItem[]): Promise<SyncResponse>;
  pull(since: number, limit: number): Promise<PullPage>;
}

export interface SyncStore {
  due(now: number, limit: number): Promise<OutboxItem[]>;
  row(t: TableName, id: string): Promise<Record<string, unknown> | null>;
  blob(mediaId: string): Promise<Blob | null>;
  setUploaded(mediaId: string, uploaded: boolean): Promise<void>;
  synced(ids: string[]): Promise<void>;
  rejected(list: { id: string; reason: string }[]): Promise<void>;
  retryLater(ids: string[], now: number, reason: string): Promise<void>;
  applyPulled(rows: PullPage['rows']): Promise<number>;
  cursor(): Promise<number>;
  setCursor(n: number): Promise<void>;
}

export interface DrainResult {
  status: 'ok' | 'offline' | 'revoked' | 'retry';
  accepted: number;
  rejected: number;
  deferred: number;
  uploaded: number;
  pulled: number;
  error?: string;
}

/** Backoff exponencial con jitter: 2 s, 4 s, 8 s … tope 5 min. */
export function backoffMs(attempts: number, rand: number = Math.random()): number {
  const base = Math.min(2000 * 2 ** Math.max(0, attempts - 1), 300_000);
  return Math.round(base * (0.5 + rand * 0.5));
}

/** Quita los campos locales (_sync, _err, _uploaded, _hasBlob) antes de mandar al servidor. */
export function wireRow(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) if (!k.startsWith('_')) out[k] = v;
  return out;
}

async function ensureUploaded(store: SyncStore, net: SyncNet, m: LocalMedia): Promise<'ok' | { rejected: string }> {
  if (m._uploaded) return 'ok';
  const meta = { media_id: m.id, kind: m.kind, mime: m.mime, bytes: m.bytes, taken_at: m.taken_at };
  const s = await net.mediaSign(meta);
  if (s.status === 'rejected') return { rejected: s.reason };
  if (s.status === 'upload') {
    const blob = await store.blob(m.id);
    if (!blob) return { rejected: 'El archivo ya no está en el teléfono' };
    const up = await net.upload(s.url, blob, m.mime);
    if (up === 'rejected') return { rejected: 'Storage rechazó el archivo' };
    if (up === 'exists') {
      // «Ya existe» solo es éxito si el tamaño coincide: se vuelve a preguntar.
      const again = await net.mediaSign(meta);
      if (again.status !== 'exists') return { rejected: again.status === 'rejected' ? again.reason : 'Conflicto de archivo' };
    }
  }
  await store.setUploaded(m.id, true);
  return 'ok';
}

export async function drain(store: SyncStore, net: SyncNet, opts: { now: () => number; batch?: number; pull?: boolean } ): Promise<DrainResult> {
  const res: DrainResult = { status: 'ok', accepted: 0, rejected: 0, deferred: 0, uploaded: 0, pulled: 0 };
  const ping = await net.ping();
  if (ping === 'offline') return { ...res, status: 'offline' };
  if (ping === 'unauthorized') return { ...res, status: 'revoked' };
  const batchSize = Math.min(opts.batch ?? 40, MAX_BATCH_ITEMS - 10);

  const fail = async (e: unknown, ids: string[]): Promise<DrainResult> => {
    if (e instanceof NetError && e.kind === 'unauthorized') return { ...res, status: 'revoked' };
    await store.retryLater(ids, opts.now(), (e as Error).message);
    return { ...res, status: e instanceof NetError && e.kind === 'offline' ? 'offline' : 'retry', error: (e as Error).message };
  };

  for (let round = 0; round < 100; round++) {
    const due = await store.due(opts.now(), batchSize * 3);
    if (due.length === 0) break;

    // Lote: los primeros `batchSize`, más la media de las entradas incluidas (nunca se separan).
    const pick = due.slice(0, batchSize);
    const entryIds = new Set(pick.filter((i) => i.t === 'entries').map((i) => i.id));
    for (const i of due.slice(batchSize)) {
      if (i.t !== 'media') continue;
      const r = await store.row('media', i.id);
      if (r && entryIds.has(String(r.entry_id))) pick.push(i);
    }
    // Media cuya entrada está pendiente pero fuera del lote: espera a la siguiente ronda.
    const items: SyncItem[] = [];
    const rejectedNow: { id: string; reason: string }[] = [];
    const dueIds = new Set(due.map((i) => i.id));
    for (const it of pick) {
      const row = await store.row(it.t, it.id);
      if (!row) { rejectedNow.push({ id: it.id, reason: 'Registro local perdido' }); continue; }
      if (it.t === 'media') {
        if (dueIds.has(String(row.entry_id)) && !entryIds.has(String(row.entry_id))) continue;
        try {
          const up = await ensureUploaded(store, net, row as unknown as LocalMedia);
          if (up !== 'ok') { rejectedNow.push({ id: it.id, reason: up.rejected }); continue; }
          if (!(row as unknown as LocalMedia)._uploaded) res.uploaded++;
        } catch (e) {
          return fail(e, [it.id]);
        }
      }
      items.push({ t: it.t, row: wireRow(row) } as unknown as SyncItem);
    }
    if (rejectedNow.length) {
      await store.rejected(rejectedNow);
      res.rejected += rejectedNow.length;
    }
    if (items.length === 0) continue;

    let r: SyncResponse;
    try {
      r = await net.sync(items);
    } catch (e) {
      return fail(e, items.map((i) => i.row.id));
    }
    await store.synced(r.accepted);
    res.accepted += r.accepted.length;
    if (r.rejected.length) {
      await store.rejected(r.rejected.map((x) => ({ id: x.id, reason: x.reason })));
      res.rejected += r.rejected.length;
    }
    if (r.deferred.length) {
      for (const d of r.deferred) if (d.code === 'media_missing') {
        const m = items.find((i) => i.t === 'media' && i.row.id === d.id);
        if (m) await store.setUploaded(d.id, false); // el servidor no ve el binario: se vuelve a subir
      }
      await store.retryLater(r.deferred.map((d) => d.id), opts.now(), r.deferred.map((d) => d.code).join(','));
      res.deferred += r.deferred.length;
    }
    if (r.accepted.length === 0 && r.rejected.length === 0) break; // sin progreso: no girar en vacío
  }

  if (opts.pull !== false) {
    try {
      let cursor = await store.cursor();
      for (let i = 0; i < 50; i++) {
        const page = await net.pull(cursor, 500);
        if (page.rows.length) res.pulled += await store.applyPulled(page.rows);
        if (page.cursor > cursor) {
          cursor = page.cursor;
          await store.setCursor(cursor);
        }
        if (page.rows.length < 500) break;
      }
    } catch (e) {
      if (e instanceof NetError && e.kind === 'unauthorized') return { ...res, status: 'revoked' };
      return { ...res, status: 'retry', error: (e as Error).message };
    }
  }
  return res;
}

/** Single-flight: nunca dos drenados a la vez (lección del incidente 2026-12-13: sync serializado). */
export function singleFlight<T>(fn: () => Promise<T>): () => Promise<T> {
  let running: Promise<T> | null = null;
  return () => {
    if (!running) running = fn().finally(() => { running = null; });
    return running;
  };
}
