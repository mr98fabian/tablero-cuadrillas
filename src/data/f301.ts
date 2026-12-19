/**
 * Edificio FICTICIO «F-301» para la Bitácora del Foreman (DISENO.md §3).
 * Nombres, cantidades y distribución INVENTADOS: ningún dato de un sitio, equipo, circuito o persona real.
 * Archivo de datos editable: cambiar textos o coordenadas aquí NO requiere tocar componentes.
 *
 * Geometría: unidades del viewBox del plano (ancho 370, alto 1028). El plano se dibuja en VERTICAL
 * para que, a 390 px de ancho y zoom inicial, cada equipo tocable mida ≥ 56 px (C12).
 */

export type ZoneKey = 'swgr' | 'ups' | 'galeria' | 'datahall' | 'mecanico';

export interface Zone {
  key: ZoneKey;
  nombre: string;
  x: number; y: number; w: number; h: number;
}

export interface Equipment {
  key: string;
  nombre: string;
  corto: string;
  zone: ZoneKey;
  x: number; y: number; w: number; h: number;
  secuencia: string | null;
  via?: string;
  /** Dibujo en planta (prototipo cenital): geometría interior en src/bitacora/components/EquipoDibujo.tsx. */
  dibujo: Dibujo;
  /** Key en CABLES_POR_EQUIPO (src/data/cables-f301.ts): el equipo se trabaja como checklist de cables. */
  cables?: string;
  /** Tipo de frente 2D propio (src/data/frentes-f301.ts → FrenteEquipo.tsx). NO usar junto con `cables`. */
  frente?: TipoFrente;
  queHace: string;
}

/** Tipos de equipo con frente 2D propio (checklist de elementos marcables). */
export type TipoFrente = 'swgr' | 'ups' | 'bat' | 'pdu' | 'cdu';

export type Dibujo = 'swgr' | 'ups' | 'bat' | 'pdu' | 'cdu' | 'rpp' | 'bombas' | 'tablero';

export interface Wall {
  x1: number; y1: number;
  x2: number; y2: number;
}

export interface Door {
  x: number; y: number;
  w: number;
  dir: 'h' | 'v';
  arcDir: 'up' | 'down' | 'left' | 'right';
}

export interface RoomLabel {
  text: string;
  x: number; y: number;
}

export const EDIFICIO = {
  nombre: 'F-301',
  descripcion: 'Data center ficticio de una planta — plano de práctica',
  viewBox: { w: 370, h: 1028 },
};

/* ══════════════════════════════════════════════════════════════════════════════
   ARQUITECTURA: contorno, paredes y puertas
   ══════════════════════════════════════════════════════════════════════════════ */

export const CONTORNO = { x: 8, y: 8, w: 354, h: 1012, rx: 4 };

/*
 * Cada zona reserva una BANDA DE TÍTULO libre (~20 u) arriba: el rótulo nunca queda bajo un equipo
 * ni bajo un rack. Las puertas se colocan/abren de modo que su arco no cruce ningún rótulo.
 */
export const PAREDES: Wall[] = [
  // Separación Switchgear / UPS
  { x1: 8, y1: 112, x2: 155, y2: 112 },
  { x1: 215, y1: 112, x2: 362, y2: 112 },
  // Separación UPS / Galería
  { x1: 8, y1: 304, x2: 362, y2: 304 },
  // Separación Galería / Data Hall
  { x1: 8, y1: 444, x2: 95, y2: 444 },
  { x1: 155, y1: 444, x2: 215, y2: 444 },
  { x1: 275, y1: 444, x2: 362, y2: 444 },
  // Separación Data Hall / Mecánico
  { x1: 8, y1: 868, x2: 272, y2: 868 },
  { x1: 348, y1: 868, x2: 362, y2: 868 },
];

export const PUERTAS: Door[] = [
  // Puerta entre Switchgear y UPS (doble) — abre hacia Switchgear, entre SWGR-A y SWGR-B
  { x: 155, y: 112, w: 60, dir: 'h', arcDir: 'up' },
  // Puertas al pasillo (Galería ↔ Data Hall) — abren hacia Galería, entre los PDU (lejos de «DATA HALL»)
  { x: 95, y: 444, w: 60, dir: 'h', arcDir: 'up' },
  { x: 215, y: 444, w: 60, dir: 'h', arcDir: 'up' },
  // Puerta al Mecánico (lado derecho, fuera del eje del rótulo)
  { x: 272, y: 868, w: 76, dir: 'h', arcDir: 'down' },
];

/** Línea base del rótulo = borde superior de la zona + 16 (banda libre hasta +24). */
export const ROTULOS: RoomLabel[] = [
  { text: 'SWITCHGEAR', x: 185, y: 28 },
  { text: 'UPS / BATERÍAS', x: 185, y: 132 },
  { text: 'GALERÍA ELÉCTRICA', x: 185, y: 324 },
  { text: 'DATA HALL', x: 185, y: 466 },
  { text: 'MECÁNICO', x: 185, y: 888 },
];

/* ══════════════════════════════════════════════════════════════════════════════
   ZONAS (áreas tocables)
   ══════════════════════════════════════════════════════════════════════════════ */

export const ZONAS: Zone[] = [
  { key: 'swgr', nombre: 'Cuarto de Switchgear', x: 12, y: 12, w: 346, h: 96 },
  { key: 'ups', nombre: 'Cuarto UPS y Baterías', x: 12, y: 116, w: 346, h: 184 },
  { key: 'galeria', nombre: 'Galería Eléctrica', x: 12, y: 308, w: 346, h: 132 },
  { key: 'datahall', nombre: 'Sala de Datos (Data Hall)', x: 12, y: 448, w: 346, h: 416 },
  { key: 'mecanico', nombre: 'Cuarto Mecánico', x: 12, y: 872, w: 346, h: 140 },
];

/* ══════════════════════════════════════════════════════════════════════════════
   EQUIPOS con posiciones arquitectónicas
   Layout:
   - Switchgear: SWGR-A y SWGR-B lado a lado
   - UPS: UPS-A y UPS-B arriba, baterías BAT-A y BAT-B debajo (gabinetes contra pared)
   - Galería: PDU 1-4 alineados horizontalmente
   - Data Hall: CDU 1-4 en las paredes laterales, racks en filas centrales
   - Mecánico: Bombas y tablero

   Todos los equipos tienen min 56 unidades de ancho y alto para cumplir C12.
   ══════════════════════════════════════════════════════════════════════════════ */

export const EQUIPOS: Equipment[] = [
  // Switchgear
  { key: 'swgr-a', nombre: 'Switchgear A', corto: 'SWGR-A', zone: 'swgr',
    x: 18, y: 36, w: 150, h: 64, secuencia: 'energ-swgr', dibujo: 'swgr', frente: 'swgr',
    queHace: 'Tablero principal de media/baja tensión del lado A (ficticio). Recibe la potencia de utility o del generador y la reparte con sus breakers hacia los UPS.' },
  { key: 'swgr-b', nombre: 'Switchgear B', corto: 'SWGR-B', zone: 'swgr',
    x: 202, y: 36, w: 150, h: 64, secuencia: 'energ-swgr', dibujo: 'swgr', frente: 'swgr',
    queHace: 'Igual que el A pero del lado B: la otra mitad de la redundancia. Si el A se cae, el B carga la sala.' },

  // UPS y Baterías (cada uno con altura ≥ 56)
  { key: 'ups-a', nombre: 'UPS A', corto: 'UPS-A', zone: 'ups',
    x: 18, y: 140, w: 150, h: 70, secuencia: 'energ-ups', dibujo: 'ups', frente: 'ups',
    queHace: 'Fuente ininterrumpida: convierte AC→DC→AC limpia y, si se va la luz, jala de las baterías unos minutos mientras entra el generador.' },
  { key: 'bat-a', nombre: 'Banco de Baterías A', corto: 'BAT-A', zone: 'ups',
    x: 18, y: 222, w: 150, h: 70, secuencia: null, via: 'ups-a', dibujo: 'bat', frente: 'bat',
    queHace: 'Las baterías que respaldan al UPS-A. Se energizan dentro de la secuencia del UPS-A.' },
  { key: 'ups-b', nombre: 'UPS B', corto: 'UPS-B', zone: 'ups',
    x: 202, y: 140, w: 150, h: 70, secuencia: 'energ-ups', dibujo: 'ups', frente: 'ups',
    queHace: 'UPS del lado B. Misma chamba que el A: limpia la potencia y aguanta con baterías mientras entra el generador.' },
  { key: 'bat-b', nombre: 'Banco de Baterías B', corto: 'BAT-B', zone: 'ups',
    x: 202, y: 222, w: 150, h: 70, secuencia: null, via: 'ups-b', dibujo: 'bat', frente: 'bat',
    queHace: 'Baterías del UPS-B. Su color sigue a la secuencia de UPS-B.' },

  // Galería Eléctrica — PDUs alineados
  { key: 'pdu-1', nombre: 'PDU 1', corto: 'PDU-1', zone: 'galeria',
    x: 18, y: 350, w: 72, h: 80, secuencia: 'energ-pdu', dibujo: 'pdu', frente: 'pdu',
    queHace: 'Unidad de distribución: baja la potencia del UPS a los circuitos que van a las filas de racks.' },
  { key: 'pdu-2', nombre: 'PDU 2', corto: 'PDU-2', zone: 'galeria',
    x: 102, y: 350, w: 72, h: 80, secuencia: 'energ-pdu', dibujo: 'pdu', frente: 'pdu',
    queHace: 'PDU del lado B para las mismas filas (alimentación redundante A/B a cada rack).' },
  { key: 'pdu-3', nombre: 'PDU 3', corto: 'PDU-3', zone: 'galeria',
    x: 196, y: 350, w: 72, h: 80, secuencia: 'energ-pdu', dibujo: 'pdu', frente: 'pdu',
    queHace: 'PDU del lado A para la segunda mitad de la sala.' },
  { key: 'pdu-4', nombre: 'PDU 4', corto: 'PDU-4', zone: 'galeria',
    x: 280, y: 350, w: 72, h: 80, secuencia: 'energ-pdu', dibujo: 'pdu', frente: 'pdu',
    queHace: 'PDU del lado B para la segunda mitad de la sala.' },

  // Data Hall — CDUs en las paredes laterales
  { key: 'cdu-1', nombre: 'CDU 1', corto: 'CDU-1', zone: 'datahall',
    x: 18, y: 484, w: 56, h: 100, secuencia: 'energ-cdu', dibujo: 'cdu', frente: 'cdu',
    queHace: 'Coolant Distribution Unit: mueve el líquido de enfriamiento directo al chip.' },
  { key: 'cdu-2', nombre: 'CDU 2', corto: 'CDU-2', zone: 'datahall',
    x: 18, y: 624, w: 56, h: 100, secuencia: 'energ-cdu', dibujo: 'cdu', frente: 'cdu',
    queHace: 'Segunda unidad de distribución de refrigerante del muro izquierdo.' },
  { key: 'cdu-3', nombre: 'CDU 3', corto: 'CDU-3', zone: 'datahall',
    x: 296, y: 484, w: 56, h: 100, secuencia: 'energ-cdu', dibujo: 'cdu', frente: 'cdu',
    queHace: 'Unidad de distribución de refrigerante del muro derecho.' },
  { key: 'cdu-4', nombre: 'CDU 4', corto: 'CDU-4', zone: 'datahall',
    x: 296, y: 624, w: 56, h: 100, secuencia: 'energ-cdu', dibujo: 'cdu', frente: 'cdu',
    queHace: 'Segunda unidad de distribución de refrigerante del muro derecho.' },

  // Data Hall — RPP bajo las filas de racks (frente interactivo de cables, nivel 2)
  { key: 'rpp-a3', nombre: 'RPP A3', corto: 'RPP-A3', zone: 'datahall',
    x: 110, y: 796, w: 150, h: 56, secuencia: null, cables: 'rpp-a3', dibujo: 'rpp',
    queHace: 'Remote Power Panel (genérico, ficticio): recibe la potencia que viene del PDU/UPS y la reparte en circuitos (whips) hacia las filas de racks. En su frente se conectan los 23 cables de la lista: abrazaderas, tierras, neutros, fases y whips.' },

  // Mecánico
  { key: 'bombas-cdu', nombre: 'Bombas CDU', corto: 'BOMBAS', zone: 'mecanico',
    x: 18, y: 908, w: 150, h: 80, secuencia: null, dibujo: 'bombas',
    queHace: 'Bombas del circuito secundario que alimentan a las CDU. Sin secuencia propia en V1.' },
  { key: 'tablero-mec', nombre: 'Tablero mecánico', corto: 'TAB-MEC', zone: 'mecanico',
    x: 202, y: 908, w: 150, h: 80, secuencia: null, dibujo: 'tablero',
    queHace: 'Tablero que alimenta bombas y ventiladores del cuarto mecánico. Sin secuencia propia en V1.' },
];

/* ══════════════════════════════════════════════════════════════════════════════
   RACKS — 8 filas decorativas en la sala de datos (no tocables)
   ══════════════════════════════════════════════════════════════════════════════ */

export const RACKS = [
  // Filas de racks en el centro del Data Hall
  { key: 'r-01', nombre: 'R-01', x: 92, y: 476, w: 186, h: 28 },
  { key: 'r-02', nombre: 'R-02', x: 92, y: 516, w: 186, h: 28 },
  { key: 'r-03', nombre: 'R-03', x: 92, y: 556, w: 186, h: 28 },
  { key: 'r-04', nombre: 'R-04', x: 92, y: 596, w: 186, h: 28 },
  { key: 'r-05', nombre: 'R-05', x: 92, y: 636, w: 186, h: 28 },
  { key: 'r-06', nombre: 'R-06', x: 92, y: 676, w: 186, h: 28 },
  { key: 'r-07', nombre: 'R-07', x: 92, y: 716, w: 186, h: 28 },
  { key: 'r-08', nombre: 'R-08', x: 92, y: 756, w: 186, h: 28 },
];

/* ══════════════════════════════════════════════════════════════════════════════
   HELPERS
   ══════════════════════════════════════════════════════════════════════════════ */

export const ZONA_POR_KEY = Object.fromEntries(ZONAS.map((z) => [z.key, z])) as Record<ZoneKey, Zone>;
export const EQUIPO_POR_KEY = Object.fromEntries(EQUIPOS.map((e) => [e.key, e])) as Record<string, Equipment>;

export function etiquetaLugar(zoneKey: string | null | undefined, equipmentKey: string | null | undefined): string {
  const eq = equipmentKey ? EQUIPO_POR_KEY[equipmentKey] : undefined;
  const z = (eq?.zone ?? zoneKey) as ZoneKey | undefined;
  const zn = z ? ZONA_POR_KEY[z]?.nombre : undefined;
  if (eq && zn) return `${zn} · ${eq.corto}`;
  return zn ?? eq?.corto ?? 'Sin zona';
}
