/**
 * Frente interactivo del RPP-A3 (checklist de cables): progreso fuera de orden, color del plano,
 * resumen de turno y catálogo. Modelado: corrida `cables-rpp-a3` + marcas append-only (como V1).
 */
import { describe, expect, it } from 'vitest';
import { CABLE_SEQ_KEY, CABLES_POR_EQUIPO, chipCable } from '../../src/data/cables-f301';
import { EQUIPO_POR_KEY, EQUIPOS, ZONAS } from '../../src/data/f301';
import { cableProgress, problemasPorCable } from '../../src/bitacora/core/cables';
import { buildSummary } from '../../src/bitacora/core/compact';
import { emptyDataset, type Dataset } from '../../src/bitacora/core/model';
import { equipmentStatus, zoneStatus } from '../../src/bitacora/core/status';
import type { EntryRow, EventRow, MarkRow, RunRow } from '../../src/bitacora/shared/protocol';

let n = 0;
const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
const TODAY = '2026-12-19';
const at = (hhmm: string, day = TODAY) => `${day}T${hhmm}:00.000Z`;
const RPP = 'rpp-a3';
const CABLES = CABLES_POR_EQUIPO[RPP]!;
const SEQ = CABLE_SEQ_KEY[RPP]!;

const run = (equipment_key = RPP, sequence_key = SEQ, started = at('08:00')): RunRow => ({
  id: id(), sequence_key, equipment_key, revision: 1, started_at: started, lead_name: 'Foreman Demo', finished_at: null, device_name: 'd', created_at: started,
});
const mark = (r: RunRow, orden: number, t: string, accion: 'marcar' | 'desmarcar' = 'marcar', by = 'Foreman Demo'): MarkRow => ({
  id: id(), run_id: r.id, sequence_key: r.sequence_key, revision: 1, orden, accion, done_at: t, by_name: by, nota: null, device_name: 'd', created_at: t,
});
const entry = (tipo: EntryRow['tipo'], texto: string, eq: string | null, t: string, extra: Partial<EntryRow> = {}): EntryRow => ({
  id: id(), created_at: t, tipo, texto, transcripcion: null, chips: [], zone_key: eq ? EQUIPO_POR_KEY[eq]!.zone : null, equipment_key: eq,
  run_id: null, auto: false, client_day: t.slice(0, 10), by_name: 'Foreman Demo', device_name: 'd', ...extra,
});
const ev = (entidad: EventRow['entidad'], target_id: string, evento: EventRow['evento'], t: string): EventRow => ({
  id: id(), created_at: t, entidad, target_id, evento, nota: null, by_name: 'Foreman Demo', device_name: 'd',
});
const ds = (p: Partial<Record<keyof Dataset, unknown[]>>): Dataset => {
  const d = emptyDataset();
  for (const [k, v] of Object.entries(p)) (d as unknown as Record<string, unknown[]>)[k] = (v as object[]).map((x) => ({ ...x, _sync: 'pending' }));
  return d;
};
const hhmm = (i: number) => `09:${String(i).padStart(2, '0')}`;
const marcarHasta = (r: RunRow, k: number) => Array.from({ length: k }, (_, i) => mark(r, i + 1, at(hhmm(i))));

describe('catálogo de cables del RPP-A3', () => {
  it('23 cables, órdenes 1..23 continuos, códigos únicos y grupos 17/6', () => {
    expect(CABLES).toHaveLength(23);
    expect(CABLES.map((c) => c.orden)).toEqual(Array.from({ length: 23 }, (_, i) => i + 1));
    expect(new Set(CABLES.map((c) => c.codigo)).size).toBe(23);
    expect(CABLES.filter((c) => c.grupo === 'entrada')).toHaveLength(17);
    expect(CABLES.filter((c) => c.grupo === 'salida')).toHaveLength(6);
    expect(CABLES.map((c) => c.codigo).join(' ')).toBe('F-1 F-2 F-3 T-1 T-2 N-1 N-2 N-3 A-1 A-2 A-3 B-1 B-2 B-3 C-1 C-2 C-3 W-1 W-2 W-3 W-4 W-5 W-6');
  });
  it('fases: el número del código es el flex de origen y cada flex aporta un conductor por fase', () => {
    // Corrección de campo 2026-12-19: de cada flex salen marrón+naranja+amarillo (uno por fase),
    // NO 3 del mismo color. A-2 = marrón del flex 2; el tono lo manda la fase, no el flex.
    const fases = CABLES.filter((c) => /^[ABC]-/.test(c.codigo));
    expect(fases).toHaveLength(9);
    const tonoPorFase = { A: 'marron', B: 'naranja', C: 'amarillo' } as const;
    for (const c of fases) {
      const [fase, n] = c.codigo.split('-') as ['A' | 'B' | 'C', string];
      expect(c.tono).toBe(tonoPorFase[fase]);
      expect(c.nombre).toContain(`Flex ${n} · Fase ${fase}`);
    }
    // Cada flex (1..3) aparece exactamente una vez por fase: 3 marrones a A, uno por flex.
    for (const fase of ['A', 'B', 'C'] as const) {
      expect(fases.filter((c) => c.codigo.startsWith(`${fase}-`)).map((c) => c.codigo)).toEqual([`${fase}-1`, `${fase}-2`, `${fase}-3`]);
    }
  });
  it('el RPP-A3 existe en el Data Hall, apunta a su checklist y la key cumple el patrón del servidor', () => {
    const eq = EQUIPO_POR_KEY[RPP]!;
    expect(eq.zone).toBe('datahall');
    expect(eq.cables).toBe(RPP);
    expect(eq.secuencia).toBeNull();
    expect(SEQ).toMatch(/^[a-z0-9-]{1,40}$/);
    expect(EQUIPOS.every((e) => !!e.dibujo)).toBe(true);
    expect(ZONAS.find((z) => z.key === 'datahall')!.h).toBe(416);
  });
});

describe('cableProgress (marca fuera de orden)', () => {
  it('marcar 14 y 1 cuenta ambos; siguiente = primer pendiente del catálogo', () => {
    const r = run();
    const p = cableProgress(CABLES, [mark(r, 14, at('09:00')), mark(r, 1, at('09:01'))]);
    expect(p.marcados).toEqual([1, 14]);
    expect(p.siguiente).toBe(2);
    expect(p.total).toBe(23);
    expect(p.completa).toBe(false);
  });
  it('desmarcar quita solo ese orden; re-marcar lo devuelve', () => {
    const r = run();
    const base = [mark(r, 1, at('09:00')), mark(r, 2, at('09:01')), mark(r, 3, at('09:02'))];
    const p1 = cableProgress(CABLES, [...base, mark(r, 2, at('09:03'), 'desmarcar')]);
    expect(p1.marcados).toEqual([1, 3]);
    expect(p1.siguiente).toBe(2);
    const p2 = cableProgress(CABLES, [...base, mark(r, 2, at('09:03'), 'desmarcar'), mark(r, 2, at('09:04'))]);
    expect(p2.marcados).toEqual([1, 2, 3]);
    expect(p2.siguiente).toBe(4);
  });
  it('ignora órdenes fuera del catálogo y el orden de llegada de las filas', () => {
    const r = run();
    const p = cableProgress(CABLES, [mark(r, 5, at('09:05'), 'desmarcar'), mark(r, 99, at('09:00')), mark(r, 5, at('09:01'))]);
    expect(p.marcados).toEqual([]); // la desmarca (09:05) es posterior a la marca (09:01)
  });
  it('completa a 23/23 y porOrden conserva la marca vigente (quién/cuándo)', () => {
    const r = run();
    const marks = [...marcarHasta(r, 23), mark(r, 7, at('10:00'), 'desmarcar'), mark(r, 7, at('10:05'), 'marcar', 'Otra Persona')];
    const p = cableProgress(CABLES, marks);
    expect(p.completa).toBe(true);
    expect(p.siguiente).toBeNull();
    expect(p.marcados).toHaveLength(23);
    expect(p.porOrden.get(7)!.by_name).toBe('Otra Persona');
    expect(p.porOrden.get(7)!.done_at).toBe(at('10:05'));
  });
});

describe('estado del RPP-A3 en el plano', () => {
  it('gris sin corrida; amarillo con corrida + 1 marca; verde al completar 23', () => {
    expect(equipmentStatus(RPP, ds({}), TODAY).color).toBe('gris');
    const r = run();
    const s1 = equipmentStatus(RPP, ds({ runs: [r], marks: [mark(r, 9, at('09:00'))] }), TODAY);
    expect(s1.color).toBe('amarillo');
    expect(s1.cablesProgreso).toEqual({ marcados: 1, total: 23 });
    const s2 = equipmentStatus(RPP, ds({ runs: [r], marks: marcarHasta(r, 23) }), TODAY);
    expect(s2.color).toBe('verde');
    expect(s2.cablesProgreso).toEqual({ marcados: 23, total: 23 });
    expect(zoneStatus('datahall', ds({ runs: [r], marks: [mark(r, 1, at('09:00'))] }), TODAY).color).toBe('amarillo');
  });
  it('rojo con un problema abierto de un cable y de vuelta a verde al resolverlo', () => {
    const r = run();
    const prob = entry('problema', 'Lug flojo en B-3', RPP, at('10:00'), { chips: [chipCable('B-3')] });
    let d = ds({ runs: [r], marks: marcarHasta(r, 23), entries: [prob] });
    expect(equipmentStatus(RPP, d, TODAY).color).toBe('rojo');
    expect(problemasPorCable(d.entries, d.events, RPP).get('B-3')?.id).toBe(prob.id);
    d = ds({ runs: [r], marks: marcarHasta(r, 23), entries: [prob], events: [ev('problema', prob.id, 'problema_resuelto', at('10:30'))] });
    expect(equipmentStatus(RPP, d, TODAY).color).toBe('verde');
    expect(problemasPorCable(d.entries, d.events, RPP).size).toBe(0);
  });
  it('problemasPorCable: el más reciente gana y solo cuenta el equipo pedido', () => {
    const viejo = entry('problema', 'viejo', RPP, at('08:00'), { chips: [chipCable('A-1')] });
    const nuevo = entry('problema', 'nuevo', RPP, at('09:00'), { chips: [chipCable('A-1'), 'NO TOCAR'] });
    const otro = entry('problema', 'otro equipo', 'pdu-1', at('09:30'), { chips: [chipCable('A-1')] });
    const m = problemasPorCable([nuevo, otro, viejo], [], RPP);
    expect(m.get('A-1')?.texto).toBe('nuevo');
    expect(m.size).toBe(1);
  });
});

describe('resumen de turno con cables', () => {
  it('corrida a mitad: pendiente con «entrada X/17, salidas Y/6» y siguiente con el código del cable', () => {
    const r = run();
    // 1..13 de entrada + W-1, W-2 de salida → entrada 13/17, salidas 2/6, siguiente = 14 (B-3)
    const marks = [...marcarHasta(r, 13), mark(r, 18, at('09:40')), mark(r, 19, at('09:41'))];
    const s = buildSummary({ day: TODAY, data: ds({ runs: [r], marks }), byName: null, now: at('18:00'), version: 1 });
    const pend = s.secciones.pendiente.find((l) => l.ref?.id === r.id)!;
    expect(pend.texto).toContain('RPP-A3 — Cables del RPP: entrada 13/17, salidas 2/6 (a mitad)');
    expect(pend.ref).toEqual({ t: 'runs', id: r.id });
    expect(s.secciones.siguiente.map((l) => l.texto)).toContain('Seguir RPP-A3 desde el cable B-3');
  });
  it('corrida completada: no va a pendiente (la entrada automática ya sale en «lo que se hizo»)', () => {
    const r = run();
    const auto = entry('hecho', 'Secuencia completada: RPP-A3 — Cables del RPP', RPP, at('11:00'), { auto: true, run_id: r.id });
    const s = buildSummary({ day: TODAY, data: ds({ runs: [r], marks: marcarHasta(r, 23), entries: [auto] }), byName: null, now: at('18:00'), version: 1 });
    expect(s.secciones.pendiente).toHaveLength(0);
    expect(s.secciones.siguiente).toHaveLength(0);
    expect(s.secciones.hecho.filter((l) => l.texto.includes('Cables del RPP'))).toHaveLength(1);
  });
});
