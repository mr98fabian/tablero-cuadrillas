/**
 * Checklist de cables (frente del RPP): funciones puras. A diferencia de la secuencia MOP estricta
 * (sequence.ts), aquí el trabajo real marca FUERA DE ORDEN; el «siguiente» solo es una sugerencia
 * (primer pendiente en el orden del catálogo). Append-only: desmarcar = otra marca 'desmarcar'.
 */
import type { CableDef } from '../../data/cables-f301';
import type { EntryRow, EventRow, MarkRow } from '../shared/protocol';
import { byTime } from './model';
import { problemOpen } from './status';

export interface CableProgreso {
  total: number;
  /** Órdenes vigentes, ordenados de menor a mayor (pueden tener huecos). */
  marcados: number[];
  /** Marca vigente de cada orden (quién/cuándo). */
  porOrden: Map<number, MarkRow>;
  /** Primer pendiente en el orden del catálogo (null si ya están todos). */
  siguiente: number | null;
  completa: boolean;
}

/** Genérico sobre cualquier ítem con `orden` (cables del RPP o ítems de los frentes de equipo). */
export function cableProgress(cables: readonly { orden: number }[], marks: MarkRow[]): CableProgreso {
  const validos = new Set(cables.map((c) => c.orden));
  const vigentes = new Map<number, MarkRow>();
  for (const m of [...marks].sort(byTime((x) => x.created_at))) {
    if (!validos.has(m.orden)) continue;
    if (m.accion === 'marcar') vigentes.set(m.orden, m);
    else vigentes.delete(m.orden);
  }
  const marcados = [...vigentes.keys()].sort((a, b) => a - b);
  const siguiente = cables.find((c) => !vigentes.has(c.orden))?.orden ?? null;
  return { total: cables.length, marcados, porOrden: vigentes, siguiente, completa: cables.length > 0 && siguiente === null };
}

/** Subtotales por grupo (entrada / salida). */
export function cableSubtotales(cables: CableDef[], p: CableProgreso) {
  const de = (g: CableDef['grupo']) => {
    const cs = cables.filter((c) => c.grupo === g);
    return { hechos: cs.filter((c) => p.porOrden.has(c.orden)).length, total: cs.length };
  };
  return { entrada: de('entrada'), salida: de('salida') };
}

/** Subtotales GENÉRICOS por grupo, en el orden de `grupos` (frentes de equipo y RPP). */
export function subtotalesPorGrupo(
  items: readonly { orden: number; grupo: string }[],
  p: CableProgreso,
  grupos: readonly { key: string; etiqueta: string; corto: string }[],
) {
  return grupos.map((g) => {
    const cs = items.filter((c) => c.grupo === g.key);
    return { ...g, hechos: cs.filter((c) => p.porOrden.has(c.orden)).length, total: cs.length };
  });
}

/** Problema ABIERTO más reciente de cada cable (por chip «Cable <codigo>») de un equipo. */
export function problemasPorCable(entries: EntryRow[], events: EventRow[], equipmentKey: string): Map<string, EntryRow> {
  const out = new Map<string, EntryRow>();
  const abiertos = entries
    .filter((e) => e.tipo === 'problema' && e.equipment_key === equipmentKey && problemOpen(e, events))
    .sort(byTime((x) => x.created_at));
  for (const e of abiertos) {
    for (const ch of e.chips) {
      if (ch.startsWith('Cable ')) out.set(ch.slice('Cable '.length), e); // el más reciente sobrescribe
    }
  }
  return out;
}
