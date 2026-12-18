/** Modelo local de la Bitácora (IndexedDB `fb-bitacora`). Cada registro = fila del protocolo + estado de sync. */
import type { EntryRow, EventRow, MarkRow, MediaRow, RunRow, SummaryRow, TableName } from '../shared/protocol';

export type SyncState = 'pending' | 'synced' | 'rejected';
export type Local<T> = T & { _sync: SyncState; _err?: string };
export type LocalMedia = Local<MediaRow> & { _uploaded?: boolean; _hasBlob?: boolean };

export interface Dataset {
  runs: Local<RunRow>[];
  marks: Local<MarkRow>[];
  entries: Local<EntryRow>[];
  events: Local<EventRow>[];
  media: LocalMedia[];
  summaries: Local<SummaryRow>[];
}

export const emptyDataset = (): Dataset => ({ runs: [], marks: [], entries: [], events: [], media: [], summaries: [] });

export interface OutboxItem {
  id: string;
  t: TableName;
  enqueuedAt: number;
  seq: number;
  attempts: number;
  nextAt: number;
  state: 'pending' | 'rejected';
  lastError?: string;
}

/** Orden estable: created_at y, en empate, id. */
export const byTime = <T extends { id: string }>(ts: (x: T) => string) => (a: T, b: T) => {
  const d = ts(a).localeCompare(ts(b));
  return d !== 0 ? d : a.id.localeCompare(b.id);
};

/** Día local del dispositivo (YYYY-MM-DD). */
export function dayOf(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${dd}`;
}

/** UUID v4 de cliente. SIEMPRE crypto.randomUUID() directo (nunca el uid() del organigrama, cuyo fallback no es UUID). */
export const newId = (): string => crypto.randomUUID();
