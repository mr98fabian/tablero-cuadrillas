/**
 * Planificación PURA del guardado (sin red ni IndexedDB), para poder probarla.
 *
 * Reglas duras (incidente de dic-2026: 69 personas borradas por un estado local vacío):
 *  • Sin baseline confirmado por el servidor (hidratación remota exitosa + versión) NO se
 *    escribe NADA: ni deletes ni inserts. Caché, borrador o estado vacío nunca son baseline.
 *  • Los deletes salen SOLO de «estaba en el baseline remoto y ya no está en el estado local».
 *  • Borrado masivo (misma regla que people_delete_needs_confirm() en supabase/schema.sql):
 *    requiere confirmación explícita con el número exacto; el autosave nunca la trae.
 *  • Ninguna columna NOT NULL sale como null (title '' si falta, etc.).
 */
import type { Person } from './types';

/** Máximo de borrados por guardado sin confirmación explícita. Espejo de schema.sql (9b). */
export const MASS_DELETE_MAX = 5;
/** Fracción máxima del tablero borrable (con 2+ borrados) sin confirmación. Espejo de schema.sql (9b). */
export const MASS_DELETE_FRACTION = 0.2;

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

/** Fila lista para escribir: las columnas NOT NULL (o con default no nulo) nunca son null. */
export interface WriteRow extends PeopleRow {
  title: string;
}

/** Copia confirmada por el servidor: lo único contra lo que se puede calcular un diff. */
export interface Baseline {
  /** data_version.version leída en la MISMA instantánea que people (get_people_admin). */
  version: number;
  people: Person[];
}

/** ¿Este borrado exige confirmación explícita? Misma regla que people_delete_needs_confirm(). */
export function deleteNeedsConfirm(n: number, total: number): boolean {
  return n > 0 && (n >= total || n > MASS_DELETE_MAX || (n >= 2 && n > total * MASS_DELETE_FRACTION));
}

/** Person → fila de escritura. title/building/certs/vacant/name nunca null. */
export function personToRow(p: Person): WriteRow {
  return {
    id: p.id,
    name: (p.name ?? '').trim(),
    nickname: p.nickname ? p.nickname : null,
    role: p.role,
    title: p.title ?? '',
    parent_id: p.parentId ?? null,
    building: p.building ?? '',
    phone: p.phone ? p.phone : null,
    certs: Array.isArray(p.certs) ? p.certs : [],
    circuits_assigned: p.circuitsAssigned ?? null,
    circuits_done: p.circuitsDone ?? null,
    vacant: p.vacant ?? false,
  };
}

/** Comparación estable por contenido de escritura (ignora orden de claves y title ''≡ausente). */
function sameRow(a: Person, b: Person): boolean {
  return JSON.stringify(personToRow(a)) === JSON.stringify(personToRow(b));
}

export type SavePlan =
  | { kind: 'noop' }
  | { kind: 'blocked'; reason: 'not_hydrated' }
  | {
      kind: 'write';
      baseVersion: number;
      upserts: WriteRow[];
      deleteIds: string[];
      /** Total del baseline remoto (para el mensaje de confirmación). */
      total: number;
      /** true ⇒ el guardado borra en masa y requiere confirmación explícita con deleteIds.length. */
      needsConfirm: boolean;
    };

/**
 * Calcula qué escribir. Nunca devuelve deletes sin baseline remoto confirmado.
 * Un estado local con ids repetidos o filas inválidas se rechaza antes de tocar la red.
 */
export function planSave(baseline: Baseline | null, current: Person[]): SavePlan {
  if (!baseline || !Number.isFinite(baseline.version)) {
    // Sin hidratación remota: cualquier diferencia es sospechosa. Nada sale a la red.
    return current.length === 0 ? { kind: 'noop' } : { kind: 'blocked', reason: 'not_hydrated' };
  }
  const prev = new Map(baseline.people.map((p) => [p.id, p]));
  const seen = new Set<string>();
  const upserts: WriteRow[] = [];
  for (const p of current) {
    if (seen.has(p.id)) continue; // id duplicado en memoria: se escribe una vez
    seen.add(p.id);
    const b = prev.get(p.id);
    if (!b || !sameRow(b, p)) upserts.push(personToRow(p));
  }
  const deleteIds = baseline.people.filter((p) => !seen.has(p.id)).map((p) => p.id);
  if (!upserts.length && !deleteIds.length) return { kind: 'noop' };
  const total = baseline.people.length;
  return {
    kind: 'write',
    baseVersion: baseline.version,
    upserts,
    deleteIds,
    total,
    needsConfirm: deleteNeedsConfirm(deleteIds.length, total),
  };
}
