/**
 * Dominio puro de la Bitácora: (b) orden forzado de secuencia, colores derivados del plano,
 * (c) compactación sin perder entradas, buscador offline y catálogo (≥56 px al zoom inicial).
 */
import { describe, expect, it } from 'vitest';
import { EQUIPOS, EDIFICIO, ZONAS, RACKS, EQUIPO_POR_KEY } from '../../src/data/f301';
import { checklistDe, seqKeyDe } from '../../src/data/frentes-f301';
import { SECUENCIAS, SECUENCIA_POR_KEY } from '../../src/data/secuencias-f301';
import { buildSummary } from '../../src/bitacora/core/compact';
import { emptyDataset, type Dataset } from '../../src/bitacora/core/model';
import { searchEntries } from '../../src/bitacora/core/search';
import { canMark, canUnmark, runProgress, runState } from '../../src/bitacora/core/sequence';
import { equipmentStatus, ideaEstado, problemOpen, zoneStatus } from '../../src/bitacora/core/status';
import type { EntryRow, EventRow, MarkRow, RunRow } from '../../src/bitacora/shared/protocol';

let n = 0;
const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
const TODAY = '2026-12-17';
const at = (hhmm: string, day = TODAY) => `${day}T${hhmm}:00.000Z`;

const run = (equipment_key: string, sequence_key: string, started = at('08:00')): RunRow => ({
  id: id(), sequence_key, equipment_key, revision: 1, started_at: started, lead_name: 'Foreman Demo', finished_at: null, device_name: 'd', created_at: started,
});
const mark = (r: RunRow, orden: number, t: string, accion: 'marcar' | 'desmarcar' = 'marcar'): MarkRow => ({
  id: id(), run_id: r.id, sequence_key: r.sequence_key, revision: 1, orden, accion, done_at: t, by_name: 'Foreman Demo', nota: null, device_name: 'd', created_at: t,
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
const fullMarks = (r: RunRow, count: number) => Array.from({ length: count }, (_, i) => mark(r, i + 1, at(`09:${String(i).padStart(2, '0')}`)));
/** Frente 2D del equipo completo (corrida `frente-<equipo>`): con dos vías, el verde exige ambas completas. */
const frenteCompleto = (eq: string) => {
  const r = run(eq, seqKeyDe(eq)!);
  return { run: r, marks: fullMarks(r, checklistDe(eq)!.length) };
};

describe('catálogo ficticio F-301', () => {
  it('4 secuencias con H0, al menos un HOLD, orden 1..N continuo y texto de aborto', () => {
    expect(SECUENCIAS.map((s) => s.key).sort()).toEqual(['energ-cdu', 'energ-pdu', 'energ-swgr', 'energ-ups']);
    for (const s of SECUENCIAS) {
      expect(s.pasos.map((p) => p.orden)).toEqual(s.pasos.map((_, i) => i + 1));
      expect(s.pasos.some((p) => p.fase === 'H0')).toBe(true);
      expect(s.pasos.some((p) => p.hold)).toBe(true);
      expect(s.pasos.at(-1)!.fase).toBe('cierre');
      expect(s.abortar.condiciones.length).toBeGreaterThan(0);
      expect(s.abortar.regreso.length).toBeGreaterThan(0);
    }
  });
  it('cada equipo con secuencia apunta a una existente; los «via» apuntan a un equipo con secuencia', () => {
    for (const e of EQUIPOS) {
      if (e.secuencia) expect(SECUENCIA_POR_KEY[e.secuencia]).toBeDefined();
      if (e.via) expect(EQUIPO_POR_KEY[e.via]?.secuencia).toBeTruthy();
      expect(e.queHace.length).toBeGreaterThan(40);
    }
  });
  it('≥56 px al zoom inicial en 390 px de ancho: todo equipo y zona tocable mide ≥56 unidades (escala ≥1)', () => {
    const scale = (390 - 16) / EDIFICIO.viewBox.w; // ancho de pantalla menos márgenes / ancho del plano
    expect(scale).toBeGreaterThanOrEqual(1);
    for (const e of EQUIPOS) {
      expect(e.w * scale, e.key).toBeGreaterThanOrEqual(56);
      expect(e.h * scale, e.key).toBeGreaterThanOrEqual(56);
      const z = ZONAS.find((x) => x.key === e.zone)!;
      expect(e.x >= z.x && e.y >= z.y && e.x + e.w <= z.x + z.w && e.y + e.h <= z.y + z.h, `${e.key} dentro de ${z.key}`).toBe(true);
    }
    for (const z of ZONAS) expect(z.h * scale).toBeGreaterThanOrEqual(56);
    expect(RACKS).toHaveLength(8);
  });
});

describe('(b) secuencia en modo estricto', () => {
  const seq = SECUENCIA_POR_KEY['energ-swgr']!;
  it('no se puede marcar el paso 3 si el 2 no está marcado; solo el siguiente es marcable', () => {
    const r = run('swgr-a', seq.key);
    const p0 = runProgress(seq, []);
    expect(p0.siguiente).toBe(1);
    expect(canMark(p0, 1)).toBe(true);
    expect(canMark(p0, 2)).toBe(false);
    const p1 = runProgress(seq, [mark(r, 1, at('08:01'))]);
    expect(canMark(p1, 3)).toBe(false);
    expect(canMark(p1, 2)).toBe(true);
    const p2 = runProgress(seq, [mark(r, 1, at('08:01')), mark(r, 2, at('08:02'))]);
    expect(canMark(p2, 3)).toBe(true);
  });
  it('marcas fuera de orden en los datos (p. ej. otro dispositivo) se ignoran, no saltan pasos', () => {
    const r = run('swgr-a', seq.key);
    const p = runProgress(seq, [mark(r, 1, at('08:01')), mark(r, 3, at('08:02'))]);
    expect(p.marcados).toEqual([1]);
    expect(p.siguiente).toBe(2);
  });
  it('desmarcar SOLO el último (append-only: el desmarque es otra marca) y luego volver a marcar', () => {
    const r = run('swgr-a', seq.key);
    const ms = [mark(r, 1, at('08:01')), mark(r, 2, at('08:02'))];
    const p = runProgress(seq, ms);
    expect(canUnmark(p, 1)).toBe(false);
    expect(canUnmark(p, 2)).toBe(true);
    const p2 = runProgress(seq, [...ms, mark(r, 2, at('08:03'), 'desmarcar')]);
    expect(p2.marcados).toEqual([1]);
    expect(p2.siguiente).toBe(2);
    const p3 = runProgress(seq, [...ms, mark(r, 2, at('08:03'), 'desmarcar'), mark(r, 2, at('08:04'))]);
    expect(p3.marcados).toEqual([1, 2]);
    expect(ms).toHaveLength(2); // no muta la entrada
  });
  it('estado de corrida: abierta → completada al marcar el último; abortada por evento', () => {
    const r = run('swgr-a', seq.key);
    expect(runState(seq, r, [], [])).toBe('abierta');
    expect(runState(seq, r, fullMarks(r, seq.pasos.length), [])).toBe('completada');
    const r2 = run('swgr-b', seq.key);
    expect(runState(seq, r2, [mark(r2, 1, at('08:01'))], [ev('corrida', r2.id, 'corrida_abortada', at('08:05'))])).toBe('abortada');
  });
});

describe('colores del plano (derivados de los datos)', () => {
  it('gris sin tocar, amarillo en proceso, verde listo, rojo con problema abierto; el rojo se apaga con «problema resuelto»', () => {
    const sw = SECUENCIA_POR_KEY['energ-swgr']!;
    const ups = SECUENCIA_POR_KEY['energ-ups']!;
    const rA = run('swgr-a', sw.key);
    const rB = run('ups-a', ups.key);
    const fA = frenteCompleto('swgr-a'); // swgr-a tiene frente + secuencia: verde = ambas vías completas
    const prob = entry('problema', 'Breaker de salida con olor raro (ficticio)', 'pdu-2', at('10:00'));
    let d = ds({ runs: [rA, rB, fA.run], marks: [...fullMarks(rA, sw.pasos.length), ...fA.marks, mark(rB, 1, at('09:30'))], entries: [prob] });
    expect(equipmentStatus('swgr-a', d, TODAY).color).toBe('verde');
    expect(equipmentStatus('ups-a', d, TODAY).color).toBe('amarillo');
    expect(equipmentStatus('bat-a', d, TODAY).color).toBe('amarillo'); // sigue a UPS-A
    expect(equipmentStatus('pdu-2', d, TODAY).color).toBe('rojo');
    expect(equipmentStatus('cdu-1', d, TODAY).color).toBe('gris');
    expect(zoneStatus('galeria', d, TODAY).color).toBe('rojo'); // peor estado de sus equipos
    expect(zoneStatus('swgr', d, TODAY).color).toBe('verde');
    d = ds({ ...d, entries: [prob], events: [ev('problema', prob.id, 'problema_resuelto', at('11:00'))], runs: [rA, rB, fA.run], marks: d.marks });
    expect(problemOpen(prob, d.events)).toBe(false);
    expect(equipmentStatus('pdu-2', d, TODAY).color).toBe('gris'); // vuelve a su color normal
    d = ds({ ...d, events: [...d.events, ev('problema', prob.id, 'problema_reabierto', at('12:00'))] });
    expect(equipmentStatus('pdu-2', d, TODAY).color).toBe('rojo');
  });
  it('el azul es un INDICADOR de novedad del día, independiente del color (puede ir sobre verde o rojo)', () => {
    const sw = SECUENCIA_POR_KEY['energ-swgr']!;
    const rA = run('swgr-a', sw.key);
    const hecho = entry('hecho', 'Termografía OK (ficticio)', 'swgr-a', at('12:00'));
    const viejo = entry('hecho', 'Ayer', 'cdu-1', at('12:00', '2026-12-16'));
    const fA = frenteCompleto('swgr-a');
    const d = ds({ runs: [rA, fA.run], marks: [...fullMarks(rA, sw.pasos.length), ...fA.marks], entries: [hecho, viejo] });
    const s = equipmentStatus('swgr-a', d, TODAY);
    expect(s.color).toBe('verde');
    expect(s.novedad).toBe(true);
    expect(equipmentStatus('cdu-1', d, TODAY).novedad).toBe(false); // lo de ayer no es novedad
    // Tras cerrar turno (resumen de hoy posterior), deja de ser novedad.
    const d2 = ds({ ...d, runs: [rA], marks: d.marks, entries: [hecho, viejo], summaries: [{ id: id(), day: TODAY, version: 1, generated_at: at('13:00'), by_name: null, secciones: {}, texto: '', entry_count: 1, device_name: null, created_at: at('13:00') }] });
    expect(equipmentStatus('swgr-a', d2, TODAY).novedad).toBe(false);
  });
  it('estado de idea por eventos (último gana)', () => {
    const idea = entry('idea', 'Poner etiquetas grandes', null, at('10:00'));
    expect(ideaEstado(idea, [])).toBe('nueva');
    expect(ideaEstado(idea, [ev('idea', idea.id, 'idea_planeada', at('11:00')), ev('idea', idea.id, 'idea_vista', at('10:30'))])).toBe('planeada');
  });
});

describe('(c) compactación del turno', () => {
  it('con ≥10 entradas mixtas, el resumen contiene el 100% de hechos, problemas e ideas (entrada por entrada) y no toca el crudo', () => {
    const ups = SECUENCIA_POR_KEY['energ-ups']!;
    const r = run('ups-b', ups.key);
    const es: EntryRow[] = [
      entry('hecho', 'Peinado de cable en PDU-1', 'pdu-1', at('08:10')),
      entry('hecho', 'Limpieza de cuarto UPS', null, at('08:20'), { zone_key: 'ups' }),
      entry('problema', 'Falta tornillería en CDU-2', 'cdu-2', at('09:00'), { chips: ['Falta material'] }),
      entry('problema', 'Puerta de galería no cierra', null, at('09:30'), { zone_key: 'galeria', chips: ['NO TOCAR'] }),
      entry('idea', 'Kit de tornillería por CDU', 'cdu-2', at('09:40')),
      entry('idea', 'Checklist impreso en cada puerta', null, at('10:00')),
      entry('foto', 'Foto del SWGR-A', 'swgr-a', at('10:30')),
      entry('voz', '', 'ups-b', at('11:00')),
      entry('hecho', 'Secuencia completada: SWGR-A', 'swgr-a', at('11:30'), { auto: true }),
      entry('hecho', 'Medición de baterías', 'bat-b', at('12:00')),
      entry('problema', 'Fuga mínima en conexión rápida', 'cdu-4', at('12:30')),
      entry('hecho', 'Ayer: no debe salir', 'pdu-3', at('12:00', '2026-12-16')),
    ];
    const resuelto = ev('problema', es[2]!.id, 'problema_resuelto', at('13:00'));
    const d = ds({ entries: es, runs: [r], marks: [mark(r, 1, at('11:05')), mark(r, 2, at('11:06'))], events: [resuelto] });
    const before = JSON.stringify(d);
    const s = buildSummary({ day: TODAY, data: d, byName: 'Foreman Demo', now: at('18:00'), version: 1 });
    expect(JSON.stringify(d)).toBe(before); // nada se borra ni se muta

    const hoy = es.filter((e) => e.client_day === TODAY);
    expect(s.entry_count).toBe(hoy.length);
    const refs = new Set(Object.values(s.secciones).flat().map((l) => l.ref?.id).filter(Boolean));
    for (const e of hoy) expect(refs.has(e.id), `${e.tipo}: ${e.texto}`).toBe(true); // 100%, una por una
    expect(refs.has(es[11]!.id)).toBe(false);

    // Problemas: abiertos primero; el resuelto marcado como tal.
    const probs = s.secciones.problemas;
    expect(probs.map((l) => l.ref!.id)).toEqual([es[3]!.id, es[10]!.id, es[2]!.id]);
    expect(probs[2]!.texto).toMatch(/RESUELTO/);
    // Pendiente: la corrida de UPS-B a mitad, con su paso.
    expect(s.secciones.pendiente.some((l) => l.ref?.id === r.id && /paso 2 de 12/i.test(l.texto))).toBe(true);
    // Siguiente turno: NO TOCAR primero, luego problemas abiertos y pendientes.
    expect(s.secciones.siguiente[0]!.texto).toMatch(/NO TOCAR/);
    expect(s.secciones.siguiente.some((l) => l.ref?.id === es[10]!.id)).toBe(true);
    // Texto copiable con las 5 secciones y el aviso de ficticio.
    for (const h of ['LO QUE SE HIZO', 'PENDIENTE', 'PROBLEMITAS', 'IDEAS', 'SIGUIENTE TURNO']) expect(s.texto).toContain(h);
    expect(s.texto).toMatch(/ficticio/i);
  });
  it('determinista: mismos datos → mismo resumen', () => {
    const es = [entry('hecho', 'A', 'pdu-1', at('08:00')), entry('idea', 'B', null, at('08:05'))];
    const a = buildSummary({ day: TODAY, data: ds({ entries: es }), byName: 'X', now: at('18:00'), version: 1 });
    const b = buildSummary({ day: TODAY, data: ds({ entries: [...es].reverse() }), byName: 'X', now: at('18:00'), version: 1 });
    expect(a).toEqual(b);
  });
});

describe('buscador offline', () => {
  const es = [
    entry('hecho', 'Termografía del tablero sin puntos calientes', 'swgr-a', at('08:00')),
    entry('problema', 'Válvula con fuga', 'cdu-3', at('09:00')),
    entry('idea', 'Etiquetas más grandes para las válvulas', null, at('09:30'), { zone_key: 'datahall' }),
    entry('problema', 'Fuga vieja', 'cdu-1', at('09:00', '2026-12-10')),
  ];
  it('texto libre sin acentos ni mayúsculas, con filtros de tipo, zona, equipo, fechas, solo problemas/ideas', () => {
    expect(searchEntries(es, { q: 'VALVULA' }).map((e) => e.id)).toEqual([es[2]!.id, es[1]!.id]);
    expect(searchEntries(es, { q: 'fuga', soloProblemas: true }).map((e) => e.id)).toEqual([es[1]!.id, es[3]!.id]);
    expect(searchEntries(es, { soloIdeas: true }).map((e) => e.id)).toEqual([es[2]!.id]);
    expect(searchEntries(es, { zone: 'datahall' }).length).toBe(3);
    expect(searchEntries(es, { equipment: 'cdu-3' }).map((e) => e.id)).toEqual([es[1]!.id]);
    expect(searchEntries(es, { from: TODAY, to: TODAY }).length).toBe(3);
    expect(searchEntries(es, { tipo: 'hecho' }).length).toBe(1);
    expect(searchEntries(es, { q: 'cdu-1' }).map((e) => e.id)).toEqual([es[3]!.id]); // busca también por equipo
  });
});
