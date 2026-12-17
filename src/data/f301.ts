/**
 * Edificio FICTICIO «F-301» para la Bitácora del Foreman (DISENO.md §3).
 * Nombres, cantidades y distribución INVENTADOS: ningún dato de un sitio, equipo, circuito o persona real.
 * Archivo de datos editable: cambiar textos o coordenadas aquí NO requiere tocar componentes.
 *
 * Geometría: unidades del viewBox del plano (ancho 360). El plano se dibuja en VERTICAL para que, a
 * 390 px de ancho y zoom inicial, cada equipo tocable mida ≥ 56 px (C12). Ver tests/fb/catalogo.test.ts.
 */

export type ZoneKey = 'swgr' | 'ups' | 'galeria' | 'pasillo' | 'datahall' | 'mecanico';

export interface Zone {
  key: ZoneKey;
  nombre: string;
  /** Rectángulo de la zona en el plano. */
  x: number; y: number; w: number; h: number;
}

export interface Equipment {
  key: string;
  nombre: string;
  corto: string;
  zone: ZoneKey;
  x: number; y: number; w: number; h: number;
  /** Secuencia propia (sequence_key) o null. */
  secuencia: string | null;
  /** Si su estado sigue la corrida de otro equipo (p. ej. el banco de baterías va dentro de la secuencia de su UPS). */
  via?: string;
  /** «Qué hace este equipo» — 2–3 líneas, spanglish de obra, genérico. */
  queHace: string;
}

export const EDIFICIO = {
  nombre: 'F-301',
  descripcion: 'Data center ficticio de una planta — plano de práctica',
  viewBox: { w: 360, h: 990 },
};

export const ZONAS: Zone[] = [
  { key: 'swgr', nombre: 'Cuarto de Switchgear', x: 0, y: 0, w: 360, h: 104 },
  { key: 'ups', nombre: 'Cuarto UPS y Baterías', x: 0, y: 112, w: 360, h: 180 },
  { key: 'galeria', nombre: 'Galería Eléctrica', x: 0, y: 300, w: 360, h: 180 },
  { key: 'pasillo', nombre: 'Pasillos / Áreas comunes', x: 0, y: 488, w: 360, h: 64 },
  { key: 'datahall', nombre: 'Sala de Datos (Data Hall)', x: 0, y: 560, w: 360, h: 300 },
  { key: 'mecanico', nombre: 'Cuarto Mecánico', x: 0, y: 868, w: 360, h: 122 },
];

export const EQUIPOS: Equipment[] = [
  { key: 'swgr-a', nombre: 'Switchgear A', corto: 'SWGR-A', zone: 'swgr', x: 12, y: 30, w: 160, h: 64, secuencia: 'energ-swgr',
    queHace: 'Tablero principal de media/baja tensión del lado A (ficticio). Recibe la potencia de utility o del generador y la reparte con sus breakers hacia los UPS. Es el primer eslabón de la cadena.' },
  { key: 'swgr-b', nombre: 'Switchgear B', corto: 'SWGR-B', zone: 'swgr', x: 188, y: 30, w: 160, h: 64, secuencia: 'energ-swgr',
    queHace: 'Igual que el A pero del lado B: la otra mitad de la redundancia. Si el A se cae, el B carga la sala (en este edificio de práctica).' },
  { key: 'ups-a', nombre: 'UPS A', corto: 'UPS-A', zone: 'ups', x: 12, y: 140, w: 160, h: 64, secuencia: 'energ-ups',
    queHace: 'Fuente ininterrumpida: convierte AC→DC→AC limpia y, si se va la luz, jala de las baterías unos minutos mientras entra el generador. Tiene bypass para mantenimiento.' },
  { key: 'ups-b', nombre: 'UPS B', corto: 'UPS-B', zone: 'ups', x: 188, y: 140, w: 160, h: 64, secuencia: 'energ-ups',
    queHace: 'UPS del lado B. Misma chamba que el A: limpia la potencia y aguanta con baterías mientras entra el generador; se alimenta desde SWGR-B.' },
  { key: 'bat-a', nombre: 'Banco de Baterías A', corto: 'BAT-A', zone: 'ups', x: 12, y: 218, w: 160, h: 64, secuencia: null, via: 'ups-a',
    queHace: 'Las baterías que respaldan al UPS-A. Se energizan dentro de la secuencia del UPS-A (paso del breaker de baterías), por eso su color sigue al de UPS-A.' },
  { key: 'bat-b', nombre: 'Banco de Baterías B', corto: 'BAT-B', zone: 'ups', x: 188, y: 218, w: 160, h: 64, secuencia: null, via: 'ups-b',
    queHace: 'Baterías del UPS-B. Su color sigue a la secuencia de UPS-B.' },
  { key: 'pdu-1', nombre: 'PDU 1', corto: 'PDU-1', zone: 'galeria', x: 12, y: 328, w: 160, h: 64, secuencia: 'energ-pdu',
    queHace: 'Unidad de distribución: baja la potencia del UPS a los circuitos que van a las filas de racks. Tiene su breaker principal y breakers de salida.' },
  { key: 'pdu-2', nombre: 'PDU 2', corto: 'PDU-2', zone: 'galeria', x: 188, y: 328, w: 160, h: 64, secuencia: 'energ-pdu',
    queHace: 'PDU del lado B para las mismas filas (alimentación redundante A/B a cada rack).' },
  { key: 'pdu-3', nombre: 'PDU 3', corto: 'PDU-3', zone: 'galeria', x: 12, y: 406, w: 160, h: 64, secuencia: 'energ-pdu',
    queHace: 'PDU del lado A para la segunda mitad de la sala: reparte la potencia del UPS-A a esas filas con sus breakers de salida.' },
  { key: 'pdu-4', nombre: 'PDU 4', corto: 'PDU-4', zone: 'galeria', x: 188, y: 406, w: 160, h: 64, secuencia: 'energ-pdu',
    queHace: 'PDU del lado B para la segunda mitad de la sala: la pata B de la alimentación redundante de esas filas.' },
  { key: 'cdu-1', nombre: 'CDU 1', corto: 'CDU-1', zone: 'datahall', x: 12, y: 590, w: 64, h: 110, secuencia: 'energ-cdu',
    queHace: 'Coolant Distribution Unit: mueve el líquido de enfriamiento directo al chip en circuito cerrado e intercambia calor con el agua del edificio. Lleva bombas, válvulas y sensores.' },
  { key: 'cdu-2', nombre: 'CDU 2', corto: 'CDU-2', zone: 'datahall', x: 12, y: 732, w: 64, h: 110, secuencia: 'energ-cdu',
    queHace: 'Segunda CDU del muro izquierdo. Igual que la CDU-1: bombea el líquido de enfriamiento a las filas de su lado y saca el calor.' },
  { key: 'cdu-3', nombre: 'CDU 3', corto: 'CDU-3', zone: 'datahall', x: 284, y: 590, w: 64, h: 110, secuencia: 'energ-cdu',
    queHace: 'CDU del muro derecho: mueve el líquido de enfriamiento directo al chip para las filas de ese lado de la sala.' },
  { key: 'cdu-4', nombre: 'CDU 4', corto: 'CDU-4', zone: 'datahall', x: 284, y: 732, w: 64, h: 110, secuencia: 'energ-cdu',
    queHace: 'Segunda CDU del muro derecho. Misma función que la CDU-3, para la otra mitad de las filas de ese lado.' },
  { key: 'bombas-cdu', nombre: 'Bombas CDU', corto: 'BOMBAS', zone: 'mecanico', x: 12, y: 900, w: 160, h: 72, secuencia: null,
    queHace: 'Bombas del circuito secundario que alimentan a las CDU. Sin secuencia propia en V1: aquí se registran entradas.' },
  { key: 'tablero-mec', nombre: 'Tablero mecánico', corto: 'TAB-MEC', zone: 'mecanico', x: 188, y: 900, w: 160, h: 72, secuencia: null,
    queHace: 'Tablero que alimenta bombas y ventiladores del cuarto mecánico. Sin secuencia propia en V1.' },
];

/** Filas de racks decorativas (no tocables) en la sala de datos. */
export const RACKS = Array.from({ length: 8 }, (_, i) => ({
  key: `r-${String(i + 1).padStart(2, '0')}`,
  nombre: `R-${String(i + 1).padStart(2, '0')}`,
  x: 92, y: 592 + i * 31, w: 176, h: 22,
}));

export const ZONA_POR_KEY = Object.fromEntries(ZONAS.map((z) => [z.key, z])) as Record<ZoneKey, Zone>;
export const EQUIPO_POR_KEY = Object.fromEntries(EQUIPOS.map((e) => [e.key, e])) as Record<string, Equipment>;

export function etiquetaLugar(zoneKey: string | null | undefined, equipmentKey: string | null | undefined): string {
  const eq = equipmentKey ? EQUIPO_POR_KEY[equipmentKey] : undefined;
  const z = (eq?.zone ?? zoneKey) as ZoneKey | undefined;
  const zn = z ? ZONA_POR_KEY[z]?.nombre : undefined;
  if (eq && zn) return `${zn} · ${eq.corto}`;
  return zn ?? eq?.corto ?? 'Sin zona';
}
