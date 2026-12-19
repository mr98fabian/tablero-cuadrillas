/**
 * FRENTES 2D de cada equipo del F-301 (Switchgear, UPS, Baterías, PDU, CDU): checklist de elementos
 * marcables uno a uno, con el MISMO modelo que los cables del RPP (src/data/cables-f301.ts):
 * corrida en `fb_sequence_runs` (sequence_key = `frente-<equipo>`) + marcas append-only en
 * `fb_step_marks` (orden = nº de ítem). Catálogo SOLO en código. Edificio y equipos FICTICIOS:
 * el trabajo real sigue el MOP oficial del sitio.
 *
 * Aquí viven también los RESOLVERS ÚNICOS (checklistDe / seqKeyDe / nombreDe / gruposDe) que el resto
 * del código usa para CUALQUIER checklist, la del RPP incluida (esa se lee de cables-f301.ts, solo lectura).
 *
 * Conteos «a confirmar por Fabian»: 2 feeders por lineup, 3 módulos por UPS, 12 jarras por string,
 * 3 ramas marcables por panel del PDU, 2 bombas por CDU.
 */
import { CABLE_SEQ_KEY, CABLES_NOMBRE, CABLES_POR_EQUIPO, CABLES_REVISION } from './cables-f301';
import { EQUIPO_POR_KEY, EQUIPOS, type TipoFrente } from './f301';

export type { TipoFrente };

/** Ítem marcable de un frente (los CableDef del RPP también cumplen esta forma). */
export interface ItemFrente {
  orden: number;
  codigo: string;
  nombre: string;
  /** Key del grupo (subtotales). */
  grupo: string;
  /** Tono físico del elemento (color real en el dibujo; ver TONO_FRENTE). */
  tono: string;
}

export interface GrupoFrente {
  key: string;
  /** Rótulo visible en la lista del frente. */
  etiqueta: string;
  /** Rótulo corto en minúsculas para el resumen de turno («conexiones 3/5»). */
  corto: string;
}

export interface PlantillaFrente {
  tipo: TipoFrente;
  /** Nombre de la «secuencia» del frente (entrada automática y resumen de turno). */
  nombre: string;
  grupos: GrupoFrente[];
  items: ItemFrente[];
}

/** Revisión de las corridas de frente: la misma que la de los cables. */
export const FRENTES_REVISION = CABLES_REVISION;

/** Tonos físicos (iguales en las 3 pieles). Las fases salen de COLOR_CONDUCTOR (cables-f301, solo lectura). */
export const TONO_FRENTE = {
  aguaSumPrim: '#2F7FE0',
  aguaRetPrim: '#E0503F',
  aguaSumSec: '#22C3D6',
  aguaRetSec: '#EC6FB0',
  dcPositivo: '#E53935',
  dcNegativo: '#22262C',
  puente: '#AEB6BF',
} as const;

const it = (orden: number, codigo: string, nombre: string, grupo: string, tono: string): ItemFrente => ({ orden, codigo, nombre, grupo, tono });

/* ── Switchgear: lineup FDR-1 · MAIN · TIE · FDR-2; 2 marcables por cubículo ── */
const SWGR: PlantillaFrente = {
  tipo: 'swgr',
  nombre: 'Frente del Switchgear',
  grupos: [
    { key: 'acometida', etiqueta: 'Acometida y enlace', corto: 'acometida y enlace' },
    { key: 'alimentadores', etiqueta: 'Alimentadores', corto: 'alimentadores' },
  ],
  items: [
    it(1, 'AL-MAIN', 'Acometida al MAIN (3 fases)', 'acometida', 'fase'),
    it(2, 'BR-MAIN', 'Breaker MAIN listo', 'acometida', 'breaker'),
    it(3, 'AL-TIE', 'Enlace TIE conectado', 'acometida', 'fase'),
    it(4, 'BR-TIE', 'Breaker TIE listo', 'acometida', 'breaker'),
    it(5, 'AL-F1', 'Alimentador FDR-1 conectado', 'alimentadores', 'fase'),
    it(6, 'BR-F1', 'Breaker FDR-1 listo', 'alimentadores', 'breaker'),
    it(7, 'AL-F2', 'Alimentador FDR-2 conectado', 'alimentadores', 'fase'),
    it(8, 'BR-F2', 'Breaker FDR-2 listo', 'alimentadores', 'breaker'),
  ],
};

/* ── UPS: conexiones (tierra, entrada, salida, 2 bypass) + 3 módulos de potencia ── */
const UPS: PlantillaFrente = {
  tipo: 'ups',
  nombre: 'Frente del UPS',
  grupos: [
    { key: 'conexiones', etiqueta: 'Conexiones', corto: 'conexiones' },
    { key: 'modulos', etiqueta: 'Módulos', corto: 'módulos' },
  ],
  items: [
    it(1, 'GND', 'Tierra del gabinete (verde a barra)', 'conexiones', 'verde'),
    it(2, 'IN', 'Alimentación de entrada (3 fases)', 'conexiones', 'fase'),
    it(3, 'OUT', 'Salida a carga (3 fases)', 'conexiones', 'fase'),
    it(4, 'BYP-E', 'Bypass estático listo', 'conexiones', 'breaker'),
    it(5, 'BYP-M', 'Bypass de mantenimiento listo', 'conexiones', 'breaker'),
    it(6, 'M-1', 'Módulo M-1 instalado y conectado', 'modulos', 'modulo'),
    it(7, 'M-2', 'Módulo M-2 instalado y conectado', 'modulos', 'modulo'),
    it(8, 'M-3', 'Módulo M-3 instalado y conectado', 'modulos', 'modulo'),
  ],
};

/* ── Baterías: 12 jarras en snake → 11 interconexiones + cierre del string (+, −, breaker) ── */
export const JARRAS_POR_STRING = 12;
const BAT: PlantillaFrente = {
  tipo: 'bat',
  nombre: 'Interconexiones de baterías',
  grupos: [
    { key: 'interconexiones', etiqueta: 'Interconexiones', corto: 'interconexiones' },
    { key: 'cierre', etiqueta: 'Cierre del string', corto: 'cierre del string' },
  ],
  items: [
    ...Array.from({ length: JARRAS_POR_STRING - 1 }, (_, i) =>
      it(i + 1, `I-${i + 1}`, `Interconexión jarra ${i + 1} → jarra ${i + 2}`, 'interconexiones', 'puente')),
    it(12, 'POS', 'Terminal positivo del string (+)', 'cierre', 'dcPositivo'),
    it(13, 'NEG', 'Terminal negativo del string (−)', 'cierre', 'dcNegativo'),
    it(14, 'BRK', 'Breaker del string listo', 'cierre', 'breaker'),
  ],
};

/* ── PDU: alimentación (entrada, transformador, principal) + paneles A/B (main + 3 ramas cada uno) ── */
const PDU: PlantillaFrente = {
  tipo: 'pdu',
  nombre: 'Frente del PDU',
  grupos: [
    { key: 'alimentacion', etiqueta: 'Alimentación', corto: 'alimentación' },
    { key: 'paneles', etiqueta: 'Paneles A/B', corto: 'paneles A/B' },
  ],
  items: [
    it(1, 'IN', 'Alimentación de entrada (3 fases)', 'alimentacion', 'fase'),
    it(2, 'XFMR', 'Transformador conectado', 'alimentacion', 'fase'),
    it(3, 'BRK-P', 'Breaker principal listo', 'alimentacion', 'breaker'),
    it(4, 'MAIN-A', 'Main del panel A listo', 'paneles', 'breaker'),
    it(5, 'A-1', 'Rama A-1 del panel A', 'paneles', 'breaker'),
    it(6, 'A-2', 'Rama A-2 del panel A', 'paneles', 'breaker'),
    it(7, 'A-3', 'Rama A-3 del panel A', 'paneles', 'breaker'),
    it(8, 'MAIN-B', 'Main del panel B listo', 'paneles', 'breaker'),
    it(9, 'B-1', 'Rama B-1 del panel B', 'paneles', 'breaker'),
    it(10, 'B-2', 'Rama B-2 del panel B', 'paneles', 'breaker'),
    it(11, 'B-3', 'Rama B-3 del panel B', 'paneles', 'breaker'),
  ],
};

/* ── CDU: 4 tuberías (primario lado planta, secundario lado racks) + alimentación eléctrica y 2 bombas ── */
const CDU: PlantillaFrente = {
  tipo: 'cdu',
  nombre: 'Frente del CDU',
  grupos: [
    { key: 'agua', etiqueta: 'Agua', corto: 'agua' },
    { key: 'potencia', etiqueta: 'Potencia y bombas', corto: 'potencia y bombas' },
  ],
  items: [
    it(1, 'SUM-P', 'Suministro primario (lado planta)', 'agua', 'aguaSumPrim'),
    it(2, 'RET-P', 'Retorno primario (lado planta)', 'agua', 'aguaRetPrim'),
    it(3, 'SUM-S', 'Suministro secundario (lado racks)', 'agua', 'aguaSumSec'),
    it(4, 'RET-S', 'Retorno secundario (lado racks)', 'agua', 'aguaRetSec'),
    it(5, 'ALIM', 'Alimentación eléctrica (3 fases)', 'potencia', 'fase'),
    it(6, 'P-1', 'Bomba 1 conectada', 'potencia', 'bomba'),
    it(7, 'P-2', 'Bomba 2 conectada', 'potencia', 'bomba'),
  ],
};

/** Plantilla por tipo de equipo. */
export const PLANTILLAS: Record<TipoFrente, PlantillaFrente> = { swgr: SWGR, ups: UPS, bat: BAT, pdu: PDU, cdu: CDU };

/** Equipo → sequence_key de su frente (cumple ^[a-z0-9-]{1,40}$ del servidor). */
export const frenteSeqKey = (equipmentKey: string) => `frente-${equipmentKey}`;

/** Instancias: cada equipo con `frente` tiene su PROPIA corrida y progreso (misma plantilla de su tipo). */
export const FRENTE_POR_EQUIPO: Record<string, PlantillaFrente> = Object.fromEntries(
  EQUIPOS.filter((e) => e.frente).map((e) => [e.key, PLANTILLAS[e.frente!]]),
);

/* ══════════════════════════════════════════════════════════════════════════════
   RESOLVERS ÚNICOS (RPP + frentes nuevos)
   ══════════════════════════════════════════════════════════════════════════════ */

const GRUPOS_RPP: GrupoFrente[] = [
  { key: 'entrada', etiqueta: 'Entrada principal', corto: 'entrada' },
  { key: 'salida', etiqueta: 'Salidas whip', corto: 'salidas' },
];

/** Ítems marcables del equipo (RPP → sus cables; frentes → su plantilla), o undefined si no tiene checklist. */
export function checklistDe(equipmentKey: string): ItemFrente[] | undefined {
  const eq = EQUIPO_POR_KEY[equipmentKey];
  if (!eq) return undefined;
  if (eq.cables) return CABLES_POR_EQUIPO[eq.cables];
  return FRENTE_POR_EQUIPO[equipmentKey]?.items;
}

/** sequence_key de la corrida de checklist del equipo. */
export function seqKeyDe(equipmentKey: string): string | undefined {
  const eq = EQUIPO_POR_KEY[equipmentKey];
  if (!eq) return undefined;
  if (eq.cables) return CABLE_SEQ_KEY[equipmentKey];
  return FRENTE_POR_EQUIPO[equipmentKey] ? frenteSeqKey(equipmentKey) : undefined;
}

/** Nombre de la checklist (entrada automática «Secuencia completada: … — <nombre>» y resumen de turno). */
export function nombreDe(equipmentKey: string): string {
  const eq = EQUIPO_POR_KEY[equipmentKey];
  if (eq?.cables) return CABLES_NOMBRE;
  return FRENTE_POR_EQUIPO[equipmentKey]?.nombre ?? 'Checklist';
}

/** Grupos (en orden) con su etiqueta visible y su rótulo corto del resumen. */
export function gruposDe(equipmentKey: string): GrupoFrente[] {
  const eq = EQUIPO_POR_KEY[equipmentKey];
  if (eq?.cables) return GRUPOS_RPP;
  return FRENTE_POR_EQUIPO[equipmentKey]?.grupos ?? [];
}

/** Cómo se nombra un ítem en «Seguir X desde el <unidad> <código>». */
export function unidadDe(equipmentKey: string): string {
  return EQUIPO_POR_KEY[equipmentKey]?.cables ? 'cable' : 'ítem';
}
