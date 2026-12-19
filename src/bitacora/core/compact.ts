/**
 * Cierre de turno: compactación DETERMINISTA por plantillas (DISENO §4.4). Funciona offline,
 * no inventa nada y no borra nada: cada línea enlaza a su registro crudo (ref). Función pura.
 */
import { etiquetaLugar, EQUIPO_POR_KEY, ZONAS } from '../../data/f301';
import { checklistDe, gruposDe, nombreDe, seqKeyDe, unidadDe } from '../../data/frentes-f301';
import { SECUENCIA_POR_KEY } from '../../data/secuencias-f301';
import type { EntryRow } from '../shared/protocol';
import { cableProgress, subtotalesPorGrupo } from './cables';
import { byTime, type Dataset } from './model';
import { latestRunDe, runProgress, runState } from './sequence';
import { ideaEstado, problemOpen } from './status';

export interface Linea {
  texto: string;
  ref?: { t: 'entries' | 'runs'; id: string };
}
export interface Secciones {
  hecho: Linea[];
  pendiente: Linea[];
  problemas: Linea[];
  ideas: Linea[];
  siguiente: Linea[];
}
export interface Resumen {
  day: string;
  version: number;
  generated_at: string;
  by_name: string | null;
  secciones: Secciones;
  texto: string;
  entry_count: number;
}

export const TITULOS: Record<keyof Secciones, string> = {
  hecho: '1) LO QUE SE HIZO',
  pendiente: '2) PENDIENTE / A MITAD',
  problemas: '3) PROBLEMITAS',
  ideas: '4) IDEAS Y POSIBLES SOLUCIONES',
  siguiente: '5) PARA EL SIGUIENTE TURNO',
};

export const NO_TOCAR = 'NO TOCAR';
export const AVISO_FICTICIO = 'Edificio y datos ficticios — herramienta de práctica y registro. El trabajo real sigue el MOP oficial del sitio.';

export function hora(iso: string): string {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

const ZONE_ORDER = new Map(ZONAS.map((z, i) => [z.key as string, i]));
const zoneOf = (e: EntryRow) => (e.equipment_key ? EQUIPO_POR_KEY[e.equipment_key]?.zone : e.zone_key) ?? null;

function cuerpo(e: EntryRow, d: Dataset): string {
  const txt = (e.texto ?? '').trim();
  if (e.tipo === 'foto') return `📷 Foto${txt ? `: ${txt}` : ''}`;
  if (e.tipo === 'voz') {
    const m = d.media.find((x) => x.entry_id === e.id && x.kind === 'audio');
    const dur = m?.duration_ms ? ` (${Math.floor(m.duration_ms / 60000)}:${String(Math.round((m.duration_ms % 60000) / 1000)).padStart(2, '0')})` : '';
    return `🎤 Nota de voz${dur}${txt ? `: ${txt}` : ''}`;
  }
  return txt + (e.chips.length ? ` [${e.chips.join(', ')}]` : '');
}

const linea = (e: EntryRow, d: Dataset, prefijo = ''): Linea => ({
  texto: `${prefijo}${hora(e.created_at)} ${etiquetaLugar(e.zone_key, e.equipment_key)}: ${cuerpo(e, d)}`,
  ref: { t: 'entries', id: e.id },
});

export function buildSummary(input: { day: string; data: Dataset; byName: string | null; now: string; version: number }): Resumen {
  const { day, data: d } = input;
  const all = [...d.entries].sort(byTime((x) => x.created_at));
  const hoy = all.filter((e) => e.client_day === day);

  // 1) Lo que se hizo: hechos (incl. secuencias completadas), fotos y voz, agrupados por zona.
  const hecho = hoy
    .filter((e) => e.tipo === 'hecho' || e.tipo === 'foto' || e.tipo === 'voz')
    .sort((a, b) => (ZONE_ORDER.get(zoneOf(a) ?? '') ?? 99) - (ZONE_ORDER.get(zoneOf(b) ?? '') ?? 99) || byTime<EntryRow>((x) => x.created_at)(a, b))
    .map((e) => linea(e, d, e.auto ? '✅ ' : ''));

  // 2) Pendiente: POR VÍA (equipo + sequence_key), la última corrida que quedó abierta o se abortó.
  //    Un equipo con secuencia y frente a medias aporta DOS líneas (orden: por equipo y luego por key).
  const pendientes: { texto: string; runId: string; seguir: string }[] = [];
  const vias = [...new Set(d.runs.map((r) => `${r.equipment_key}\u0000${r.sequence_key}`))].sort();
  for (const v of vias) {
    const [k, sk] = v.split('\u0000') as [string, string];
    const run = latestRunDe(d.runs, k, sk)!;
    const seq = SECUENCIA_POR_KEY[run.sequence_key];
    const marks = d.marks.filter((m) => m.run_id === run.id);
    if (!seq) {
      // Checklist (cables del RPP o frente del equipo): marca fuera de orden; las completadas ya salen en «1)».
      const items = seqKeyDe(k) === run.sequence_key ? checklistDe(k) : undefined;
      if (!items) continue;
      const p = cableProgress(items, marks);
      if (p.completa) continue;
      const subs = subtotalesPorGrupo(items, p, gruposDe(k)).map((g) => `${g.corto} ${g.hechos}/${g.total}`).join(', ');
      const cod = items.find((c) => c.orden === p.siguiente)?.codigo ?? String(p.siguiente);
      pendientes.push({
        texto: `${etiquetaLugar(null, k)} — ${nombreDe(k)}: ${subs} (a mitad)`,
        runId: run.id,
        seguir: `Seguir ${EQUIPO_POR_KEY[k]?.corto ?? k} desde el ${unidadDe(k)} ${cod}`,
      });
      continue;
    }
    const est = runState(seq, run, marks, d.events);
    if (est === 'completada') continue;
    const p = runProgress(seq, marks);
    const eq = EQUIPO_POR_KEY[k]?.corto ?? k;
    const lugar = etiquetaLugar(null, k);
    pendientes.push({
      texto: est === 'abortada'
        ? `${lugar} — ${seq.nombre}: ABORTADA con ${p.marcados.length} de ${p.total} pasos`
        : `${lugar} — ${seq.nombre}: paso ${p.marcados.length} de ${p.total} (a mitad)`,
      runId: run.id,
      seguir: est === 'abortada'
        ? `Revisar por qué se abortó ${eq} antes de reintentar`
        : `Seguir ${eq} desde el paso ${p.siguiente} de ${p.total}`,
    });
  }
  const pendiente: Linea[] = pendientes.map((p) => ({ texto: p.texto, ref: { t: 'runs', id: p.runId } }));

  // 3) Problemitas del día: abiertos primero.
  const probsHoy = hoy.filter((e) => e.tipo === 'problema');
  const abiertosHoy = probsHoy.filter((e) => problemOpen(e, d.events));
  const resueltosHoy = probsHoy.filter((e) => !problemOpen(e, d.events));
  const problemas = [
    ...abiertosHoy.map((e) => linea(e, d, '[ABIERTO] ')),
    ...resueltosHoy.map((e) => linea(e, d, '[RESUELTO] ')),
  ];

  // 4) Ideas del día (con su estado) + liga a un problema abierto del mismo equipo, si lo hay.
  const ideas = hoy.filter((e) => e.tipo === 'idea').map((e) => {
    const l = linea(e, d, '💡 ');
    const est = ideaEstado(e, d.events);
    const prob = e.equipment_key ? abiertosHoy.find((p) => p.equipment_key === e.equipment_key) : undefined;
    return { ...l, texto: `${l.texto} (${est})${prob ? ` → posible solución para: ${(prob.texto ?? '').trim()}` : ''}` };
  });

  // 5) Para el siguiente turno: NO TOCAR → problemas abiertos (de cualquier día) → pendientes.
  const abiertos = all.filter((e) => problemOpen(e, d.events));
  const noTocar = abiertos.filter((e) => e.chips.includes(NO_TOCAR));
  const resto = abiertos.filter((e) => !e.chips.includes(NO_TOCAR));
  const siguiente: Linea[] = [
    ...noTocar.map((e) => ({ texto: `⛔ ${NO_TOCAR} — ${etiquetaLugar(e.zone_key, e.equipment_key)}: ${(e.texto ?? '').trim()}`, ref: { t: 'entries' as const, id: e.id } })),
    ...resto.map((e) => ({ texto: `Resolver (${e.client_day === day ? 'hoy' : e.client_day}) — ${etiquetaLugar(e.zone_key, e.equipment_key)}: ${(e.texto ?? '').trim()}`, ref: { t: 'entries' as const, id: e.id } })),
    ...pendientes.map((p) => ({ texto: p.seguir, ref: { t: 'runs' as const, id: p.runId } })),
  ];

  const secciones: Secciones = { hecho, pendiente, problemas, ideas, siguiente };
  const lines = [
    'BITÁCORA DEL FOREMAN — Edificio F-301 (ficticio, de práctica)',
    `Día ${day} · Cierre de turno v${input.version}${input.byName ? ` por ${input.byName}` : ''} · ${hora(input.now)}`,
    `Entradas del día: ${hoy.length}`,
  ];
  for (const k of Object.keys(TITULOS) as (keyof Secciones)[]) {
    lines.push('', TITULOS[k]);
    if (secciones[k].length === 0) lines.push('- (nada registrado)');
    for (const l of secciones[k]) lines.push(`- ${l.texto}`);
  }
  lines.push('', `Aviso: ${AVISO_FICTICIO}`);

  return {
    day,
    version: input.version,
    generated_at: input.now,
    by_name: input.byName,
    secciones,
    texto: lines.join('\n'),
    entry_count: hoy.length,
  };
}
