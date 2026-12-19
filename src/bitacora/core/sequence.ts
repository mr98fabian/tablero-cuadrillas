/** Secuencia en modo estricto (patrón MOP): orden forzado, desmarcar solo el último, todo append-only. */
import type { Secuencia } from '../../data/secuencias-f301';
import type { EventRow, MarkRow, RunRow } from '../shared/protocol';
import { byTime } from './model';

export interface Progreso {
  total: number;
  /** Órdenes vigentes, siempre 1..k contiguos. */
  marcados: number[];
  /** Marca vigente de cada orden (quién/cuándo/nota). */
  porOrden: Map<number, MarkRow>;
  siguiente: number | null;
  completa: boolean;
}

export function runProgress(seq: Secuencia, marks: MarkRow[]): Progreso {
  const total = seq.pasos.length;
  const stack: MarkRow[] = [];
  for (const m of [...marks].sort(byTime((x) => x.created_at))) {
    if (m.accion === 'marcar') {
      if (m.orden === stack.length + 1 && m.orden <= total) stack.push(m);
    } else if (stack.length > 0 && m.orden === stack.length) {
      stack.pop();
    }
  }
  const marcados = stack.map((m) => m.orden);
  return {
    total,
    marcados,
    porOrden: new Map(stack.map((m) => [m.orden, m])),
    siguiente: marcados.length < total ? marcados.length + 1 : null,
    completa: marcados.length === total,
  };
}

export const canMark = (p: Progreso, orden: number) => p.siguiente === orden;
export const canUnmark = (p: Progreso, orden: number) => p.marcados.length > 0 && p.marcados[p.marcados.length - 1] === orden;

export type RunEstado = 'abierta' | 'completada' | 'abortada';

export function runState(seq: Secuencia, run: RunRow, marks: MarkRow[], events: EventRow[]): RunEstado {
  const evs = events.filter((e) => e.entidad === 'corrida' && e.target_id === run.id).sort(byTime((x) => x.created_at));
  if (evs.some((e) => e.evento === 'corrida_abortada')) return 'abortada';
  const p = runProgress(seq, marks.filter((m) => m.run_id === run.id));
  return p.completa ? 'completada' : 'abierta';
}

/**
 * Última corrida (por started_at) de un equipo en UNA vía concreta (sequence_key). Un equipo puede tener
 * dos vías (secuencia MOP y frente): cada una toma SOLO sus corridas, para no cruzar progresos.
 */
export function latestRunDe<T extends RunRow>(runs: T[], equipmentKey: string, sequenceKey: string): T | undefined {
  return runs.filter((r) => r.equipment_key === equipmentKey && r.sequence_key === sequenceKey).sort(byTime((x) => x.started_at)).at(-1);
}

/** Última corrida (por started_at) de un equipo, de cualquier vía (equipos de una sola vía, p. ej. el RPP). */
export function latestRun<T extends RunRow>(runs: T[], equipmentKey: string): T | undefined {
  return runs.filter((r) => r.equipment_key === equipmentKey).sort(byTime((x) => x.started_at)).at(-1);
}
