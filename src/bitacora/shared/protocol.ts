/**
 * Protocolo de sync de la Bitácora, COMPARTIDO entre cliente (src/bitacora) y servidor (server/fb).
 * TypeScript puro: sin DOM ni Node. Las reglas reflejan los checks de supabase/foreman.sql
 * para que un dato inválido se rechace antes de llegar a Postgres (y quede visible, no en bucle).
 */

export const TABLES = ['runs', 'marks', 'entries', 'events', 'media', 'summaries'] as const;
export type TableName = (typeof TABLES)[number];

export const ENTRY_TYPES = ['hecho', 'problema', 'idea', 'foto', 'voz'] as const;
export type EntryType = (typeof ENTRY_TYPES)[number];

export const EVENT_TYPES = {
  problema: ['problema_resuelto', 'problema_reabierto'],
  idea: ['idea_vista', 'idea_planeada', 'idea_hecha'],
  corrida: ['corrida_completada', 'corrida_abortada'],
} as const;
export type Entidad = keyof typeof EVENT_TYPES;
export type Evento = (typeof EVENT_TYPES)[Entidad][number];

export const MEDIA_MIME = {
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'audio/mp4': 'm4a',
  'audio/webm': 'webm',
} as const;
export type MediaMime = keyof typeof MEDIA_MIME;
export const MAX_MEDIA_BYTES = 10 * 1024 * 1024;
export const MAX_BATCH_ITEMS = 60;
export const MAX_BODY_BYTES = 512 * 1024;

export interface RunRow {
  id: string; sequence_key: string; equipment_key: string; revision: number; started_at: string;
  lead_name: string | null; finished_at: string | null; device_name: string | null; created_at: string;
}
export interface MarkRow {
  id: string; run_id: string; sequence_key: string; revision: number; orden: number; accion: 'marcar' | 'desmarcar';
  done_at: string; by_name: string | null; nota: string | null; device_name: string | null; created_at: string;
}
export interface EntryRow {
  id: string; created_at: string; tipo: EntryType; texto: string | null; transcripcion: string | null; chips: string[];
  zone_key: string | null; equipment_key: string | null; run_id: string | null; auto: boolean; client_day: string;
  by_name: string | null; device_name: string | null;
}
export interface EventRow {
  id: string; created_at: string; entidad: Entidad; target_id: string; evento: Evento; nota: string | null;
  by_name: string | null; device_name: string | null;
}
export interface MediaRow {
  id: string; entry_id: string; kind: 'foto' | 'audio'; mime: MediaMime; storage_path: string; taken_at: string;
  bytes: number; duration_ms: number | null; device_name: string | null; created_at: string;
}
export interface SummaryRow {
  id: string; day: string; version: number; generated_at: string; by_name: string | null; secciones: unknown;
  texto: string; entry_count: number; device_name: string | null; created_at: string;
}
export interface RowByTable {
  runs: RunRow; marks: MarkRow; entries: EntryRow; events: EventRow; media: MediaRow; summaries: SummaryRow;
}
export type SyncItem = { [K in TableName]: { t: K; row: RowByTable[K] } }[TableName];

export interface SyncResponse {
  accepted: string[];
  deferred: { id: string; code: string }[];
  rejected: { id: string; code: string; reason: string }[];
}

export interface PullPage {
  rows: { t: TableName; seq: number; row: Record<string, unknown> }[];
  cursor: number;
}

export type MediaSignResponse =
  | { status: 'upload'; url: string; path: string }
  | { status: 'exists'; path: string }
  | { status: 'rejected'; code: string; reason: string };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const KEY_RE = /^[a-z0-9-]{1,40}$/;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export const isUuid = (s: unknown): s is string => typeof s === 'string' && UUID_RE.test(s);

/** Ruta DETERMINISTA del binario: fb/<yyyy>/<mm>/<media_id>.<ext> (mes UTC de taken_at). */
export function mediaPath(id: string, mime: MediaMime, takenAt: string): string {
  const d = new Date(takenAt);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  return `fb/${y}/${m}/${id.toLowerCase()}.${MEDIA_MIME[mime]}`;
}

/** Quita parámetros (`audio/webm;codecs=opus` → `audio/webm`) y valida contra la lista del bucket. */
export function baseMime(mime: string): MediaMime | null {
  const b = mime.split(';')[0]!.trim().toLowerCase();
  if (b === 'audio/x-m4a' || b === 'audio/aac') return 'audio/mp4';
  return b in MEDIA_MIME ? (b as MediaMime) : null;
}

const isTs = (s: unknown) => typeof s === 'string' && s.length <= 40 && !Number.isNaN(Date.parse(s));
const optText = (s: unknown, max: number) => s === null || s === undefined || (typeof s === 'string' && s.length <= max);
const optKey = (s: unknown) => s === null || s === undefined || (typeof s === 'string' && KEY_RE.test(s));
const intIn = (n: unknown, lo: number, hi: number) => Number.isInteger(n) && (n as number) >= lo && (n as number) <= hi;
const nonEmpty = (s: unknown) => typeof s === 'string' && s.trim().length > 0;

/** null = válido; si no, el motivo (en español, visible para el foreman en Ajustes). */
export function validateItem(item: unknown): string | null {
  if (!item || typeof item !== 'object') return 'registro vacío';
  const { t, row } = item as { t?: unknown; row?: Record<string, unknown> };
  if (!TABLES.includes(t as TableName)) return 'tabla desconocida';
  if (!row || typeof row !== 'object') return 'sin datos';
  if (!isUuid(row.id)) return 'id no es UUID';
  const common = optText(row.device_name, 80);
  if (!common) return 'device_name demasiado largo';
  switch (t as TableName) {
    case 'runs':
      if (!KEY_RE.test(String(row.sequence_key)) || !KEY_RE.test(String(row.equipment_key))) return 'clave de catálogo inválida';
      if (!intIn(row.revision, 1, 10000)) return 'revisión inválida';
      if (!isTs(row.started_at) || !isTs(row.created_at)) return 'fecha inválida';
      if (!(row.finished_at === null || row.finished_at === undefined || isTs(row.finished_at))) return 'fecha inválida';
      if (!optText(row.lead_name, 80)) return 'nombre demasiado largo';
      return null;
    case 'marks':
      if (!isUuid(row.run_id)) return 'run_id no es UUID';
      if (!KEY_RE.test(String(row.sequence_key))) return 'clave de catálogo inválida';
      if (!intIn(row.revision, 1, 10000) || !intIn(row.orden, 1, 200)) return 'revisión u orden inválidos';
      if (row.accion !== 'marcar' && row.accion !== 'desmarcar') return 'acción inválida';
      if (!isTs(row.done_at) || !isTs(row.created_at)) return 'fecha inválida';
      if (!optText(row.by_name, 80) || !optText(row.nota, 1000)) return 'texto demasiado largo';
      return null;
    case 'entries':
      if (!ENTRY_TYPES.includes(row.tipo as EntryType)) return 'tipo de entrada inválido';
      if (!isTs(row.created_at)) return 'fecha inválida';
      if (typeof row.client_day !== 'string' || !DAY_RE.test(row.client_day)) return 'día inválido';
      if (!optText(row.texto, 4000) || !optText(row.transcripcion, 8000) || !optText(row.by_name, 80)) return 'texto demasiado largo';
      if (['hecho', 'problema', 'idea'].includes(row.tipo as string) && !nonEmpty(row.texto)) return 'falta el texto';
      if (!Array.isArray(row.chips) || row.chips.length > 12 || !row.chips.every((c) => typeof c === 'string' && c.length <= 60)) return 'chips inválidos';
      if (!optKey(row.zone_key) || !optKey(row.equipment_key)) return 'zona o equipo inválido';
      if (!(row.run_id === null || row.run_id === undefined || isUuid(row.run_id))) return 'run_id no es UUID';
      if (typeof row.auto !== 'boolean') return 'auto inválido';
      return null;
    case 'events': {
      const ent = row.entidad as Entidad;
      if (!(ent in EVENT_TYPES)) return 'entidad inválida';
      if (!(EVENT_TYPES[ent] as readonly string[]).includes(row.evento as string)) return 'evento inválido';
      if (!isUuid(row.target_id)) return 'target_id no es UUID';
      if (!isTs(row.created_at)) return 'fecha inválida';
      if (!optText(row.nota, 1000) || !optText(row.by_name, 80)) return 'texto demasiado largo';
      return null;
    }
    case 'media': {
      if (!isUuid(row.entry_id)) return 'entry_id no es UUID';
      if (row.kind !== 'foto' && row.kind !== 'audio') return 'tipo de media inválido';
      if (typeof row.mime !== 'string' || !(row.mime in MEDIA_MIME)) return 'formato no permitido';
      if ((row.kind === 'foto') !== (row.mime as string).startsWith('image/')) return 'formato no corresponde al tipo';
      if (!isTs(row.taken_at) || !isTs(row.created_at)) return 'fecha inválida';
      if (!intIn(row.bytes, 1, MAX_MEDIA_BYTES)) return 'archivo vacío o de más de 10 MB';
      if (!(row.duration_ms === null || row.duration_ms === undefined || intIn(row.duration_ms, 0, 600000))) return 'duración inválida';
      if (row.storage_path !== mediaPath(row.id as string, row.mime as MediaMime, row.taken_at as string)) return 'ruta de media no determinista';
      return null;
    }
    case 'summaries':
      if (typeof row.day !== 'string' || !DAY_RE.test(row.day)) return 'día inválido';
      if (!intIn(row.version, 1, 1000) || !intIn(row.entry_count, 0, 1_000_000)) return 'versión o conteo inválidos';
      if (!isTs(row.generated_at) || !isTs(row.created_at)) return 'fecha inválida';
      if (!row.secciones || typeof row.secciones !== 'object') return 'secciones inválidas';
      if (typeof row.texto !== 'string' || row.texto.length > 60000) return 'texto inválido';
      if (!optText(row.by_name, 80)) return 'nombre demasiado largo';
      return null;
  }
}
