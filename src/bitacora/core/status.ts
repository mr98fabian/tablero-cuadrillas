/**
 * Color de estado del plano, DERIVADO de los datos (nunca pintado a mano). DISENO §3 + investigación C8:
 *  rojo = problema abierto (se apaga con el evento «problema_resuelto») > amarillo = secuencia en proceso
 *  > verde = secuencia completada > gris = sin actividad. El azul es un INDICADOR aparte (novedad del día).
 *  Equipos con DOS vías (frente + secuencia): verde solo si TODAS están completas (ver colorDeVias).
 */
import { EQUIPO_POR_KEY, EQUIPOS, type ZoneKey } from '../../data/f301';
import { checklistDe, seqKeyDe } from '../../data/frentes-f301';
import { SECUENCIA_POR_KEY } from '../../data/secuencias-f301';
import type { EntryRow, EventRow } from '../shared/protocol';
import { cableProgress } from './cables';
import { byTime, type Dataset } from './model';
import { latestRunDe, runProgress, runState, type Progreso, type RunEstado } from './sequence';

export type Color = 'gris' | 'amarillo' | 'verde' | 'rojo';
const RANK: Record<Color, number> = { gris: 0, verde: 1, amarillo: 2, rojo: 3 };
export const worst = (cs: Color[]): Color => cs.reduce<Color>((a, c) => (RANK[c] > RANK[a] ? c : a), 'gris');

function lastEvent(events: EventRow[], target: string, prefix: string): EventRow | undefined {
  return events.filter((e) => e.target_id === target && e.evento.startsWith(prefix)).sort(byTime((x) => x.created_at)).at(-1);
}

export function problemOpen(entry: EntryRow, events: EventRow[]): boolean {
  if (entry.tipo !== 'problema') return false;
  return lastEvent(events, entry.id, 'problema_')?.evento !== 'problema_resuelto';
}

export type IdeaEstado = 'nueva' | 'vista' | 'planeada' | 'hecha';
export function ideaEstado(entry: EntryRow, events: EventRow[]): IdeaEstado {
  const e = lastEvent(events, entry.id, 'idea_');
  return e ? (e.evento.replace('idea_', '') as IdeaEstado) : 'nueva';
}

function lastSummaryAt(d: Dataset, today: string): string | null {
  const s = d.summaries.filter((x) => x.day === today).sort(byTime((x) => x.generated_at)).at(-1);
  return s?.generated_at ?? null;
}

const isNew = (e: EntryRow, today: string, cut: string | null) => e.client_day === today && (!cut || e.created_at > cut);

export interface EquipoEstado {
  color: Color;
  novedad: boolean;
  problemasAbiertos: number;
  runId?: string;
  runEstado?: RunEstado;
  progreso?: Progreso;
  /** Equipos con checklist (cables del RPP o frente del equipo) con corrida: ítems vigentes / total. */
  cablesProgreso?: { marcados: number; total: number };
}

/** Estado de UNA vía de trabajo del equipo (checklist o secuencia). */
export interface ViaEstado { empezada: boolean; completa: boolean }

/**
 * Color base (sin problemas) combinando las vías EXISTENTES del equipo:
 * ninguna empezada → gris; todas completas → verde; si no → amarillo.
 * Con una sola vía equivale exactamente a la regla previa (completa → verde, empezada → amarillo, nada → gris).
 */
export function colorDeVias(vias: ViaEstado[]): Color {
  if (!vias.some((v) => v.empezada)) return 'gris';
  return vias.every((v) => v.completa) ? 'verde' : 'amarillo';
}

export function equipmentStatus(key: string, d: Dataset, today: string): EquipoEstado {
  const eq = EQUIPO_POR_KEY[key];
  const seqOwner = eq?.via ?? key;
  const seqKey = EQUIPO_POR_KEY[seqOwner]?.secuencia;
  const abiertos = d.entries.filter((e) => e.equipment_key === key && problemOpen(e, d.events)).length;
  const cut = lastSummaryAt(d, today);
  const novedad = d.entries.some((e) => e.equipment_key === key && isNew(e, today, cut));

  const vias: ViaEstado[] = [];
  let out: Partial<EquipoEstado> = {};
  // Vía checklist (cables del RPP o frente del equipo): marca fuera de orden; completa → lista.
  const items = checklistDe(key);
  const ckKey = seqKeyDe(key);
  if (items && ckKey) {
    const run = latestRunDe(d.runs, key, ckKey);
    if (run) {
      const p = cableProgress(items, d.marks.filter((m) => m.run_id === run.id));
      vias.push({ empezada: true, completa: p.completa });
      out = { runId: run.id, cablesProgreso: { marcados: p.marcados.length, total: p.total } };
    } else {
      vias.push({ empezada: false, completa: false });
    }
  }
  // Vía secuencia MOP (las baterías siguen la corrida de su UPS dueño, `via`).
  if (seqKey) {
    const seq = SECUENCIA_POR_KEY[seqKey]!;
    const run = latestRunDe(d.runs, seqOwner, seqKey);
    if (run) {
      const marks = d.marks.filter((m) => m.run_id === run.id);
      const est = runState(seq, run, marks, d.events);
      vias.push({ empezada: true, completa: est === 'completada' });
      out = { ...out, runId: run.id, runEstado: est, progreso: runProgress(seq, marks) };
    } else {
      vias.push({ empezada: false, completa: false });
    }
  }
  const base = colorDeVias(vias);
  return { color: abiertos > 0 ? 'rojo' : base, novedad, problemasAbiertos: abiertos, ...out };
}

export function zoneStatus(zone: ZoneKey | string, d: Dataset, today: string): { color: Color; novedad: boolean } {
  const eqs = EQUIPOS.filter((e) => e.zone === zone);
  const sts = eqs.map((e) => equipmentStatus(e.key, d, today));
  const zoneProblems = d.entries.some((e) => e.zone_key === zone && !e.equipment_key && problemOpen(e, d.events));
  const cut = lastSummaryAt(d, today);
  const novedad = sts.some((s) => s.novedad) || d.entries.some((e) => e.zone_key === zone && !e.equipment_key && isNew(e, today, cut));
  return { color: zoneProblems ? 'rojo' : worst(sts.map((s) => s.color)), novedad };
}
