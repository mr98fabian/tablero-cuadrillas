/**
 * Frentes 2D de cada equipo del F-301 (Switchgear, UPS, Baterías, PDU, CDU): catálogo + resolvers,
 * progreso fuera de orden, estado combinado (frente + secuencia), selección de corrida por vía y
 * resumen de turno. Modelado: corrida `frente-<equipo>` + marcas append-only (como los cables del RPP).
 */
import { describe, expect, it } from 'vitest';
import { CABLE_SEQ_KEY, CABLES_NOMBRE, CABLES_POR_EQUIPO, chipCable } from '../../src/data/cables-f301';
import { EQUIPO_POR_KEY, EQUIPOS, RACKS } from '../../src/data/f301';
import { checklistDe, FRENTE_POR_EQUIPO, gruposDe, nombreDe, PLANTILLAS, seqKeyDe } from '../../src/data/frentes-f301';
import { SECUENCIA_POR_KEY } from '../../src/data/secuencias-f301';
import { cableProgress, subtotalesPorGrupo } from '../../src/bitacora/core/cables';
import { buildSummary } from '../../src/bitacora/core/compact';
import { emptyDataset, type Dataset } from '../../src/bitacora/core/model';
import { latestRun, latestRunDe } from '../../src/bitacora/core/sequence';
import { colorDeVias, equipmentStatus } from '../../src/bitacora/core/status';
import type { EntryRow, EventRow, MarkRow, RunRow } from '../../src/bitacora/shared/protocol';

let n = 0;
const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
const TODAY = '2026-12-19';
const at = (hhmm: string, day = TODAY) => `${day}T${hhmm}:00.000Z`;

const run = (equipment_key: string, sequence_key: string, started = at('08:00')): RunRow => ({
  id: id(), sequence_key, equipment_key, revision: 1, started_at: started, lead_name: 'Foreman Demo', finished_at: null, device_name: 'd', created_at: started,
});
const frenteRun = (eq: string, started = at('08:00')) => run(eq, seqKeyDe(eq)!, started);
const seqRun = (eq: string, started = at('08:00')) => run(eq, EQUIPO_POR_KEY[eq]!.secuencia!, started);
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
const marcar = (r: RunRow, ordenes: number[]) => ordenes.map((o, i) => mark(r, o, at(hhmm(i))));
const hasta = (k: number) => Array.from({ length: k }, (_, i) => i + 1);
const nItems = (eq: string) => checklistDe(eq)!.length;
const nPasos = (eq: string) => SECUENCIA_POR_KEY[EQUIPO_POR_KEY[eq]!.secuencia!]!.pasos.length;

const CONTEO: Record<string, number> = { swgr: 8, ups: 8, bat: 14, pdu: 11, cdu: 7 };
const INSTANCIAS: Record<string, string[]> = {
  swgr: ['swgr-a', 'swgr-b'], ups: ['ups-a', 'ups-b'], bat: ['bat-a', 'bat-b'],
  pdu: ['pdu-1', 'pdu-2', 'pdu-3', 'pdu-4'], cdu: ['cdu-1', 'cdu-2', 'cdu-3', 'cdu-4'],
};
const SUBTOTALES: Record<string, [string, number][]> = {
  swgr: [['Acometida y enlace', 4], ['Alimentadores', 4]],
  ups: [['Conexiones', 5], ['Módulos', 3]],
  bat: [['Interconexiones', 11], ['Cierre del string', 3]],
  pdu: [['Alimentación', 3], ['Paneles A/B', 8]],
  cdu: [['Agua', 4], ['Potencia y bombas', 3]],
};

describe('catálogo de frentes por equipo', () => {
  it('conteos por tipo, órdenes 1..N continuos, códigos únicos y grupos con sus subtotales', () => {
    for (const [tipo, total] of Object.entries(CONTEO)) {
      const pl = PLANTILLAS[tipo as keyof typeof PLANTILLAS];
      expect(pl.items, tipo).toHaveLength(total);
      expect(pl.items.map((c) => c.orden)).toEqual(hasta(total));
      expect(new Set(pl.items.map((c) => c.codigo)).size).toBe(total);
      expect(pl.grupos.map((g) => [g.etiqueta, pl.items.filter((c) => c.grupo === g.key).length])).toEqual(SUBTOTALES[tipo]);
      // cada ítem pertenece a un grupo declarado
      expect(pl.items.every((c) => pl.grupos.some((g) => g.key === c.grupo))).toBe(true);
    }
  });
  it('las 14 instancias marcan su tipo, resuelven su checklist, su nombre y una seq key válida y única', () => {
    const conFrente = EQUIPOS.filter((e) => e.frente).map((e) => e.key).sort();
    expect(conFrente).toEqual(Object.values(INSTANCIAS).flat().sort());
    expect(conFrente).toHaveLength(14);
    const keys = new Set<string>();
    for (const [tipo, eqs] of Object.entries(INSTANCIAS)) {
      for (const k of eqs) {
        const eq = EQUIPO_POR_KEY[k]!;
        expect(eq.frente).toBe(tipo);
        expect(eq.cables).toBeUndefined(); // el campo `cables` es solo del RPP
        expect(checklistDe(k)).toHaveLength(CONTEO[tipo]!);
        expect(checklistDe(k)).toBe(FRENTE_POR_EQUIPO[k]!.items);
        const sk = seqKeyDe(k)!;
        expect(sk).toBe(`frente-${k}`);
        expect(sk).toMatch(/^[a-z0-9-]{1,40}$/);
        expect(SECUENCIA_POR_KEY[sk]).toBeUndefined(); // nunca choca con una secuencia MOP
        keys.add(sk);
      }
    }
    expect(keys.size).toBe(14);
    expect(nombreDe('swgr-a')).toBe('Frente del Switchgear');
    expect(nombreDe('ups-b')).toBe('Frente del UPS');
    expect(nombreDe('bat-a')).toBe('Interconexiones de baterías');
    expect(nombreDe('pdu-3')).toBe('Frente del PDU');
    expect(nombreDe('cdu-4')).toBe('Frente del CDU');
  });
  it('el RPP sigue con sus 23 cables, su seq key y su nombre (resolvers sobre cables-f301)', () => {
    expect(checklistDe('rpp-a3')).toBe(CABLES_POR_EQUIPO['rpp-a3']);
    expect(checklistDe('rpp-a3')).toHaveLength(23);
    expect(seqKeyDe('rpp-a3')).toBe(CABLE_SEQ_KEY['rpp-a3']);
    expect(seqKeyDe('rpp-a3')).toBe('cables-rpp-a3');
    expect(nombreDe('rpp-a3')).toBe(CABLES_NOMBRE);
    expect(EQUIPO_POR_KEY['rpp-a3']!.frente).toBeUndefined();
    expect(gruposDe('rpp-a3').map((g) => g.key)).toEqual(['entrada', 'salida']);
  });
  it('racks, bombas y tablero quedan sin frente (fuera de esta ronda)', () => {
    for (const k of ['bombas-cdu', 'tablero-mec']) {
      expect(checklistDe(k)).toBeUndefined();
      expect(seqKeyDe(k)).toBeUndefined();
    }
    for (const r of RACKS) expect(checklistDe(r.key)).toBeUndefined();
  });
});

describe('progreso del frente (marca fuera de orden)', () => {
  for (const eq of ['ups-a', 'bat-b', 'cdu-3']) {
    it(`${eq}: fuera de orden, desmarcar append-only, siguiente sugerido y completa al N/N`, () => {
      const items = checklistDe(eq)!;
      const N = items.length;
      const r = frenteRun(eq);
      // Fuera de orden: el último y el primero.
      const p1 = cableProgress(items, [mark(r, N, at('09:00')), mark(r, 1, at('09:01'))]);
      expect(p1.marcados).toEqual([1, N]);
      expect(p1.siguiente).toBe(2);
      expect(p1.completa).toBe(false);
      // Desmarcar quita solo ese orden; re-marcar lo devuelve.
      const base = marcar(r, [1, 2, 3]);
      const p2 = cableProgress(items, [...base, mark(r, 2, at('09:30'), 'desmarcar')]);
      expect(p2.marcados).toEqual([1, 3]);
      expect(p2.siguiente).toBe(2);
      const p3 = cableProgress(items, [...base, mark(r, 2, at('09:30'), 'desmarcar'), mark(r, 2, at('09:31'), 'marcar', 'Otra Persona')]);
      expect(p3.marcados).toEqual([1, 2, 3]);
      expect(p3.porOrden.get(2)!.by_name).toBe('Otra Persona');
      // Completa al N/N.
      const p4 = cableProgress(items, marcar(r, hasta(N)));
      expect(p4.completa).toBe(true);
      expect(p4.siguiente).toBeNull();
      expect(p4.marcados).toHaveLength(N);
    });
  }
  it('subtotales genéricos por grupo (UPS: conexiones / módulos)', () => {
    const items = checklistDe('ups-a')!;
    const r = frenteRun('ups-a');
    const p = cableProgress(items, marcar(r, [1, 2, 3, 6]));
    expect(subtotalesPorGrupo(items, p, gruposDe('ups-a')).map((g) => [g.corto, g.hechos, g.total])).toEqual([['conexiones', 3, 5], ['módulos', 1, 3]]);
  });
});

describe('selección de corrida por vía', () => {
  it('latestRunDe filtra por sequence_key: la corrida del frente no tapa a la de la secuencia (y viceversa)', () => {
    const s = seqRun('cdu-4', at('08:00'));
    const f = frenteRun('cdu-4', at('10:00')); // el frente es la ÚLTIMA corrida del equipo
    const runs = [s, f];
    expect(latestRun(runs, 'cdu-4')).toBe(f);
    expect(latestRunDe(runs, 'cdu-4', 'energ-cdu')).toBe(s);
    expect(latestRunDe(runs, 'cdu-4', seqKeyDe('cdu-4')!)).toBe(f);
    expect(latestRunDe(runs, 'cdu-3', 'energ-cdu')).toBeUndefined();
  });
  it('las marcas del frente no avanzan la secuencia MOP en el estado (progreso de secuencia intacto)', () => {
    const s = seqRun('cdu-4', at('08:00'));
    const f = frenteRun('cdu-4', at('10:00'));
    const st = equipmentStatus('cdu-4', ds({ runs: [s, f], marks: [mark(s, 1, at('08:10')), ...marcar(f, [1, 2, 3])] }), TODAY);
    expect(st.progreso!.marcados).toEqual([1]);
    expect(st.runEstado).toBe('abierta');
    expect(st.cablesProgreso).toEqual({ marcados: 3, total: 7 });
  });
});

describe('estado derivado combinado (frente + secuencia)', () => {
  const EQ = 'pdu-2';
  const seqCompleta = () => { const r = seqRun(EQ); return { runs: [r], marks: marcar(r, hasta(nPasos(EQ))) }; };
  const frenteCompleto = () => { const r = frenteRun(EQ); return { runs: [r], marks: marcar(r, hasta(nItems(EQ))) }; };
  const color = (p: Partial<Record<keyof Dataset, unknown[]>>, k = EQ) => equipmentStatus(k, ds(p), TODAY).color;

  it('sin vías empezadas → gris', () => {
    expect(color({})).toBe('gris');
  });
  it('solo frente parcial → amarillo, con n/N del frente', () => {
    const r = frenteRun(EQ);
    const d = ds({ runs: [r], marks: marcar(r, [4, 9]) });
    const s = equipmentStatus(EQ, d, TODAY);
    expect(s.color).toBe('amarillo');
    expect(s.cablesProgreso).toEqual({ marcados: 2, total: 11 });
    expect(s.progreso).toBeUndefined();
  });
  it('frente completo + secuencia sin empezar → amarillo', () => {
    const f = frenteCompleto();
    expect(color({ runs: f.runs, marks: f.marks })).toBe('amarillo');
  });
  it('secuencia completa + frente sin empezar → amarillo', () => {
    const s = seqCompleta();
    expect(color({ runs: s.runs, marks: s.marks })).toBe('amarillo');
  });
  it('ambas completas → verde (expone progreso de secuencia y n/N del frente)', () => {
    const s = seqCompleta(), f = frenteCompleto();
    const st = equipmentStatus(EQ, ds({ runs: [...s.runs, ...f.runs], marks: [...s.marks, ...f.marks] }), TODAY);
    expect(st.color).toBe('verde');
    expect(st.cablesProgreso).toEqual({ marcados: 11, total: 11 });
    expect(st.progreso!.completa).toBe(true);
  });
  it('problema abierto → rojo en cualquier combinación; se apaga al resolverlo', () => {
    const s = seqCompleta(), f = frenteCompleto();
    const prob = entry('problema', 'Rama A-2 con aislamiento dañado (ficticio)', EQ, at('11:00'), { chips: [chipCable('A-2')] });
    const combos: Partial<Record<keyof Dataset, unknown[]>>[] = [
      {}, { runs: f.runs, marks: f.marks }, { runs: s.runs, marks: s.marks }, { runs: [...s.runs, ...f.runs], marks: [...s.marks, ...f.marks] },
    ];
    for (const c of combos) expect(color({ ...c, entries: [prob] })).toBe('rojo');
    expect(color({ runs: [...s.runs, ...f.runs], marks: [...s.marks, ...f.marks], entries: [prob], events: [ev('problema', prob.id, 'problema_resuelto', at('11:30'))] })).toBe('verde');
  });
  it('secuencia abortada + frente completo → amarillo (la vía abortada no está completa)', () => {
    const r = seqRun(EQ); const f = frenteCompleto();
    expect(color({ runs: [r, ...f.runs], marks: [mark(r, 1, at('08:30')), ...f.marks], events: [ev('corrida', r.id, 'corrida_abortada', at('08:40'))] })).toBe('amarillo');
  });
  it('batería: frente propio parcial y UPS dueño sin corrida → amarillo (su frente manda en su vía)', () => {
    const r = frenteRun('bat-a');
    const s = equipmentStatus('bat-a', ds({ runs: [r], marks: marcar(r, [1]) }), TODAY);
    expect(s.color).toBe('amarillo');
    expect(s.cablesProgreso).toEqual({ marcados: 1, total: 14 });
  });
  it('batería: verde solo con su frente completo Y la secuencia del UPS dueño completa', () => {
    const f = frenteRun('bat-b');
    const u = seqRun('ups-b');
    const fMarks = marcar(f, hasta(14));
    expect(color({ runs: [f], marks: fMarks }, 'bat-b')).toBe('amarillo');
    expect(color({ runs: [u], marks: marcar(u, hasta(nPasos('ups-b'))) }, 'bat-b')).toBe('amarillo');
    expect(color({ runs: [f, u], marks: [...fMarks, ...marcar(u, hasta(nPasos('ups-b')))] }, 'bat-b')).toBe('verde');
    // El frente de la batería NO cuenta para el UPS (cada equipo es independiente).
    expect(color({ runs: [f], marks: fMarks }, 'ups-b')).toBe('gris');
  });
  it('equipos de UNA vía conservan la regla previa (colorDeVias) — RPP solo checklist y solo-secuencia', () => {
    // Una sola vía: nada → gris; empezada → amarillo; completa → verde (igual que antes).
    expect(colorDeVias([{ empezada: false, completa: false }])).toBe('gris');
    expect(colorDeVias([{ empezada: true, completa: false }])).toBe('amarillo');
    expect(colorDeVias([{ empezada: true, completa: true }])).toBe('verde');
    expect(colorDeVias([])).toBe('gris'); // bombas / tablero: sin vías
    expect(color({}, 'bombas-cdu')).toBe('gris');
    // RPP (solo checklist): mismo comportamiento que en cables.test.ts.
    const r = run('rpp-a3', 'cables-rpp-a3');
    expect(color({}, 'rpp-a3')).toBe('gris');
    expect(color({ runs: [r], marks: marcar(r, [9]) }, 'rpp-a3')).toBe('amarillo');
    expect(color({ runs: [r], marks: marcar(r, hasta(23)) }, 'rpp-a3')).toBe('verde');
  });
});

describe('resumen de turno con frentes', () => {
  const resumen = (p: Partial<Record<keyof Dataset, unknown[]>>) => buildSummary({ day: TODAY, data: ds(p), byName: null, now: at('18:00'), version: 1 });

  it('frente completado: su entrada automática sale en «lo que se hizo» y no queda pendiente', () => {
    const r = frenteRun('swgr-b');
    const auto = entry('hecho', `Secuencia completada: SWGR-B — ${nombreDe('swgr-b')}`, 'swgr-b', at('11:00'), { auto: true, run_id: r.id });
    const s = resumen({ runs: [r], marks: marcar(r, hasta(8)), entries: [auto] });
    const hecho = s.secciones.hecho.map((l) => l.texto);
    expect(hecho).toHaveLength(1);
    expect(hecho[0]).toMatch(/^✅ \d\d:\d\d Cuarto de Switchgear · SWGR-B: Secuencia completada: SWGR-B — Frente del Switchgear$/);
    expect(s.secciones.hecho[0]!.ref).toEqual({ t: 'entries', id: auto.id });
    expect(s.secciones.pendiente).toHaveLength(0);
    expect(s.secciones.siguiente).toHaveLength(0);
  });
  it('frente a medias: línea en pendientes con subtotales por grupo y «Seguir … desde el ítem <código>»', () => {
    const r = frenteRun('ups-a');
    const s = resumen({ runs: [r], marks: marcar(r, [1, 2, 3, 6]) });
    const pend = s.secciones.pendiente.find((l) => l.ref?.id === r.id)!;
    expect(pend.texto).toBe('Cuarto UPS y Baterías · UPS-A — Frente del UPS: conexiones 3/5, módulos 1/3 (a mitad)');
    expect(pend.ref).toEqual({ t: 'runs', id: r.id });
    expect(s.secciones.siguiente.map((l) => l.texto)).toContain('Seguir UPS-A desde el ítem BYP-E');
  });
  it('baterías a medias: interconexiones y cierre del string', () => {
    const r = frenteRun('bat-a');
    const s = resumen({ runs: [r], marks: marcar(r, [...hasta(11), 13]) });
    expect(s.secciones.pendiente.map((l) => l.texto)).toEqual(['Cuarto UPS y Baterías · BAT-A — Interconexiones de baterías: interconexiones 11/11, cierre del string 1/3 (a mitad)']);
    expect(s.secciones.siguiente.map((l) => l.texto)).toEqual(['Seguir BAT-A desde el ítem POS']);
  });
  it('equipo con AMBAS vías a medias → dos líneas de pendiente (una por vía)', () => {
    const sr = seqRun('cdu-2', at('08:00'));
    const fr = frenteRun('cdu-2', at('09:00'));
    const s = resumen({ runs: [sr, fr], marks: [mark(sr, 1, at('08:10')), mark(sr, 2, at('08:20')), ...marcar(fr, [1, 5])] });
    const pend = s.secciones.pendiente;
    expect(pend).toHaveLength(2);
    expect(pend.map((l) => l.ref?.id).sort()).toEqual([sr.id, fr.id].sort());
    expect(pend.find((l) => l.ref?.id === sr.id)!.texto).toMatch(/^Sala de Datos \(Data Hall\) · CDU-2 — .*: paso 2 de \d+ \(a mitad\)$/);
    expect(pend.find((l) => l.ref?.id === fr.id)!.texto).toBe('Sala de Datos (Data Hall) · CDU-2 — Frente del CDU: agua 1/4, potencia y bombas 1/3 (a mitad)');
    const sig = s.secciones.siguiente.map((l) => l.texto);
    expect(sig).toContain('Seguir CDU-2 desde el paso 3 de ' + nPasos('cdu-2'));
    expect(sig).toContain('Seguir CDU-2 desde el ítem RET-P');
  });
  it('secuencia completa y frente a medias → solo la línea del frente (la secuencia no se cruza con el frente)', () => {
    const sr = seqRun('pdu-4', at('08:00'));
    const fr = frenteRun('pdu-4', at('07:00')); // frente empezado ANTES: la última del equipo es la secuencia
    const s = resumen({ runs: [sr, fr], marks: [...marcar(sr, hasta(nPasos('pdu-4'))), ...marcar(fr, [1, 2, 4])] });
    expect(s.secciones.pendiente.map((l) => l.texto)).toEqual(['Galería Eléctrica · PDU-4 — Frente del PDU: alimentación 2/3, paneles A/B 1/8 (a mitad)']);
    expect(s.secciones.siguiente.map((l) => l.texto)).toEqual(['Seguir PDU-4 desde el ítem BRK-P']);
  });
  it('las líneas del RPP no cambian («entrada X/17, salidas Y/6» y «desde el cable …»)', () => {
    const r = run('rpp-a3', 'cables-rpp-a3');
    const s = resumen({ runs: [r], marks: marcar(r, [...hasta(13), 18, 19]) });
    expect(s.secciones.pendiente.map((l) => l.texto)).toEqual(['Sala de Datos (Data Hall) · RPP-A3 — Cables del RPP: entrada 13/17, salidas 2/6 (a mitad)']);
    expect(s.secciones.siguiente.map((l) => l.texto)).toEqual(['Seguir RPP-A3 desde el cable B-3']);
  });
});
