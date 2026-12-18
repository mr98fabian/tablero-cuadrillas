/**
 * Edificio FICTICIO «F-301» para la Bitácora del Foreman (DISENO.md §3).
 * Nombres, cantidades y distribución INVENTADOS: ningún dato de un sitio, equipo, circuito o persona real.
 * Archivo de datos editable: cambiar textos o coordenadas aquí NO requiere tocar componentes.
 *
 * Geometría: unidades del viewBox del plano (ancho 370, alto 920). El plano se dibuja en VERTICAL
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
  queHace: string;
}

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
  viewBox: { w: 370, h: 920 },
};

/* ══════════════════════════════════════════════════════════════════════════════
   ARQUITECTURA: contorno, paredes y puertas
   ══════════════════════════════════════════════════════════════════════════════ */

export const CONTORNO = { x: 8, y: 8, w: 354, h: 904, rx: 4 };

export const PAREDES: Wall[] = [
  // Separación Switchgear / UPS
  { x1: 8, y1: 100, x2: 155, y2: 100 },
  { x1: 215, y1: 100, x2: 362, y2: 100 },
  // Separación UPS / Galería
  { x1: 8, y1: 280, x2: 362, y2: 280 },
  // Separación Galería / Data Hall
  { x1: 8, y1: 420, x2: 95, y2: 420 },
  { x1: 155, y1: 420, x2: 215, y2: 420 },
  { x1: 275, y1: 420, x2: 362, y2: 420 },
  // Separación Data Hall / Mecánico
  { x1: 8, y1: 780, x2: 135, y2: 780 },
  { x1: 235, y1: 780, x2: 362, y2: 780 },
];

export const PUERTAS: Door[] = [
  // Puerta entre Switchgear y UPS (doble)
  { x: 155, y: 100, w: 60, dir: 'h', arcDir: 'down' },
  // Puertas al pasillo (Galería → Data Hall)
  { x: 95, y: 420, w: 60, dir: 'h', arcDir: 'down' },
  { x: 215, y: 420, w: 60, dir: 'h', arcDir: 'down' },
  // Puertas al Mecánico
  { x: 135, y: 780, w: 100, dir: 'h', arcDir: 'down' },
];

export const ROTULOS: RoomLabel[] = [
  { text: 'SWITCHGEAR', x: 185, y: 30 },
  { text: 'UPS / BATERÍAS', x: 185, y: 130 },
  { text: 'GALERÍA ELÉCTRICA', x: 185, y: 310 },
  { text: 'DATA HALL', x: 185, y: 460 },
  { text: 'MECÁNICO', x: 185, y: 820 },
];

/* ══════════════════════════════════════════════════════════════════════════════
   ZONAS (áreas tocables)
   ══════════════════════════════════════════════════════════════════════════════ */

export const ZONAS: Zone[] = [
  { key: 'swgr', nombre: 'Cuarto de Switchgear', x: 12, y: 12, w: 346, h: 84 },
  { key: 'ups', nombre: 'Cuarto UPS y Baterías', x: 12, y: 104, w: 346, h: 172 },
  { key: 'galeria', nombre: 'Galería Eléctrica', x: 12, y: 284, w: 346, h: 132 },
  { key: 'datahall', nombre: 'Sala de Datos (Data Hall)', x: 12, y: 424, w: 346, h: 352 },
  { key: 'mecanico', nombre: 'Cuarto Mecánico', x: 12, y: 784, w: 346, h: 124 },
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
    x: 18, y: 24, w: 150, h: 64, secuencia: 'energ-swgr',
    queHace: 'Tablero principal de media/baja tensión del lado A (ficticio). Recibe la potencia de utility o del generador y la reparte con sus breakers hacia los UPS.' },
  { key: 'swgr-b', nombre: 'Switchgear B', corto: 'SWGR-B', zone: 'swgr',
    x: 202, y: 24, w: 150, h: 64, secuencia: 'energ-swgr',
    queHace: 'Igual que el A pero del lado B: la otra mitad de la redundancia. Si el A se cae, el B carga la sala.' },

  // UPS y Baterías (cada uno con altura ≥ 56)
  { key: 'ups-a', nombre: 'UPS A', corto: 'UPS-A', zone: 'ups',
    x: 18, y: 112, w: 150, h: 70, secuencia: 'energ-ups',
    queHace: 'Fuente ininterrumpida: convierte AC→DC→AC limpia y, si se va la luz, jala de las baterías unos minutos mientras entra el generador.' },
  { key: 'bat-a', nombre: 'Banco de Baterías A', corto: 'BAT-A', zone: 'ups',
    x: 18, y: 194, w: 150, h: 70, secuencia: null, via: 'ups-a',
    queHace: 'Las baterías que respaldan al UPS-A. Se energizan dentro de la secuencia del UPS-A.' },
  { key: 'ups-b', nombre: 'UPS B', corto: 'UPS-B', zone: 'ups',
    x: 202, y: 112, w: 150, h: 70, secuencia: 'energ-ups',
    queHace: 'UPS del lado B. Misma chamba que el A: limpia la potencia y aguanta con baterías mientras entra el generador.' },
  { key: 'bat-b', nombre: 'Banco de Baterías B', corto: 'BAT-B', zone: 'ups',
    x: 202, y: 194, w: 150, h: 70, secuencia: null, via: 'ups-b',
    queHace: 'Baterías del UPS-B. Su color sigue a la secuencia de UPS-B.' },

  // Galería Eléctrica — PDUs alineados
  { key: 'pdu-1', nombre: 'PDU 1', corto: 'PDU-1', zone: 'galeria',
    x: 18, y: 326, w: 72, h: 80, secuencia: 'energ-pdu',
    queHace: 'Unidad de distribución: baja la potencia del UPS a los circuitos que van a las filas de racks.' },
  { key: 'pdu-2', nombre: 'PDU 2', corto: 'PDU-2', zone: 'galeria',
    x: 102, y: 326, w: 72, h: 80, secuencia: 'energ-pdu',
    queHace: 'PDU del lado B para las mismas filas (alimentación redundante A/B a cada rack).' },
  { key: 'pdu-3', nombre: 'PDU 3', corto: 'PDU-3', zone: 'galeria',
    x: 196, y: 326, w: 72, h: 80, secuencia: 'energ-pdu',
    queHace: 'PDU del lado A para la segunda mitad de la sala.' },
  { key: 'pdu-4', nombre: 'PDU 4', corto: 'PDU-4', zone: 'galeria',
    x: 280, y: 326, w: 72, h: 80, secuencia: 'energ-pdu',
    queHace: 'PDU del lado B para la segunda mitad de la sala.' },

  // Data Hall — CDUs en las paredes laterales
  { key: 'cdu-1', nombre: 'CDU 1', corto: 'CDU-1', zone: 'datahall',
    x: 18, y: 460, w: 56, h: 100, secuencia: 'energ-cdu',
    queHace: 'Coolant Distribution Unit: mueve el líquido de enfriamiento directo al chip.' },
  { key: 'cdu-2', nombre: 'CDU 2', corto: 'CDU-2', zone: 'datahall',
    x: 18, y: 600, w: 56, h: 100, secuencia: 'energ-cdu',
    queHace: 'Segunda unidad de distribución de refrigerante del muro izquierdo.' },
  { key: 'cdu-3', nombre: 'CDU 3', corto: 'CDU-3', zone: 'datahall',
    x: 296, y: 460, w: 56, h: 100, secuencia: 'energ-cdu',
    queHace: 'Unidad de distribución de refrigerante del muro derecho.' },
  { key: 'cdu-4', nombre: 'CDU 4', corto: 'CDU-4', zone: 'datahall',
    x: 296, y: 600, w: 56, h: 100, secuencia: 'energ-cdu',
    queHace: 'Segunda unidad de distribución de refrigerante del muro derecho.' },

  // Mecánico
  { key: 'bombas-cdu', nombre: 'Bombas CDU', corto: 'BOMBAS', zone: 'mecanico',
    x: 18, y: 816, w: 150, h: 80, secuencia: null,
    queHace: 'Bombas del circuito secundario que alimentan a las CDU. Sin secuencia propia en V1.' },
  { key: 'tablero-mec', nombre: 'Tablero mecánico', corto: 'TAB-MEC', zone: 'mecanico',
    x: 202, y: 816, w: 150, h: 80, secuencia: null,
    queHace: 'Tablero que alimenta bombas y ventiladores del cuarto mecánico. Sin secuencia propia en V1.' },
];

/* ══════════════════════════════════════════════════════════════════════════════
   RACKS — 8 filas decorativas en la sala de datos (no tocables)
   ══════════════════════════════════════════════════════════════════════════════ */

export const RACKS = [
  // Filas de racks en el centro del Data Hall
  { key: 'r-01', nombre: 'R-01', x: 92, y: 450, w: 186, h: 28 },
  { key: 'r-02', nombre: 'R-02', x: 92, y: 490, w: 186, h: 28 },
  { key: 'r-03', nombre: 'R-03', x: 92, y: 530, w: 186, h: 28 },
  { key: 'r-04', nombre: 'R-04', x: 92, y: 570, w: 186, h: 28 },
  { key: 'r-05', nombre: 'R-05', x: 92, y: 610, w: 186, h: 28 },
  { key: 'r-06', nombre: 'R-06', x: 92, y: 650, w: 186, h: 28 },
  { key: 'r-07', nombre: 'R-07', x: 92, y: 690, w: 186, h: 28 },
  { key: 'r-08', nombre: 'R-08', x: 92, y: 730, w: 186, h: 28 },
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
