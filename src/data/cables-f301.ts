/**
 * Checklist de CABLES por equipo (frente interactivo del RPP, nivel 2 del plano).
 * Catálogo SOLO en código, igual que las secuencias: el progreso se guarda como corrida
 * (`fb_sequence_runs`, sequence_key = CABLE_SEQ_KEY[equipo]) + marcas append-only (`fb_step_marks`,
 * orden = nº de cable). Edificio y equipo FICTICIOS: el trabajo real sigue el MOP oficial del sitio.
 *
 * Orden sugerido (NOTA-FRENTE-RPP §2): abrazaderas → tierras → neutro → fases por fase completa → whips.
 *
 * Alimentación REAL del RPP (corrección de campo de Fabian, 2026-12-19): de cada flex de
 * entrada salen 3 conductores de colores DISTINTOS (1 marrón + 1 naranja + 1 amarillo) y cada
 * color se separa hacia su borne de fase. El número del código de fase ES el flex de origen:
 * A-2 = el marrón que viene del flex 2, B-1 = el naranja del flex 1, etc. La identidad de cada
 * cable (orden + código) NO cambió con la corrección — solo su nombre y su dibujo — así que las
 * marcas append-only ya guardadas siguen cuadrando cable a cable.
 */

export interface CableDef {
  orden: number;
  codigo: string;
  nombre: string;
  grupo: 'entrada' | 'salida';
  tono: 'marron' | 'naranja' | 'amarillo' | 'verde' | 'neutro' | 'flex' | 'whip';
}

/** Equipo → sequence_key de su corrida de cables (cumple el patrón ^[a-z0-9-]{1,40}$ del servidor). */
export const CABLE_SEQ_KEY: Record<string, string> = { 'rpp-a3': 'cables-rpp-a3' };
export const CABLES_REVISION = 1;
/** Nombre de la «secuencia» de cables (para la entrada automática y el resumen de turno). */
export const CABLES_NOMBRE = 'Cables del RPP';

const c = (orden: number, codigo: string, nombre: string, tono: CableDef['tono']): CableDef => ({
  orden, codigo, nombre, tono, grupo: orden <= 17 ? 'entrada' : 'salida',
});

const RPP_A3: CableDef[] = [
  c(1, 'F-1', 'Abrazadera flex 1', 'flex'),
  c(2, 'F-2', 'Abrazadera flex 2', 'flex'),
  c(3, 'F-3', 'Abrazadera flex 3', 'flex'),
  c(4, 'T-1', 'Tierra 1 (verde)', 'verde'),
  c(5, 'T-2', 'Tierra 2 (verde)', 'verde'),
  c(6, 'N-1', 'Neutro 1 · por atrás', 'neutro'),
  c(7, 'N-2', 'Neutro 2 · por atrás', 'neutro'),
  c(8, 'N-3', 'Neutro 3 · por atrás', 'neutro'),
  c(9, 'A-1', 'Flex 1 · Fase A · 500 kcmil', 'marron'),
  c(10, 'A-2', 'Flex 2 · Fase A · 500 kcmil', 'marron'),
  c(11, 'A-3', 'Flex 3 · Fase A · 500 kcmil', 'marron'),
  c(12, 'B-1', 'Flex 1 · Fase B · 500 kcmil', 'naranja'),
  c(13, 'B-2', 'Flex 2 · Fase B · 500 kcmil', 'naranja'),
  c(14, 'B-3', 'Flex 3 · Fase B · 500 kcmil', 'naranja'),
  c(15, 'C-1', 'Flex 1 · Fase C · 500 kcmil', 'amarillo'),
  c(16, 'C-2', 'Flex 2 · Fase C · 500 kcmil', 'amarillo'),
  c(17, 'C-3', 'Flex 3 · Fase C · 500 kcmil', 'amarillo'),
  c(18, 'W-1', 'Whip a rack (breaker + flex)', 'whip'),
  c(19, 'W-2', 'Whip a rack (breaker + flex)', 'whip'),
  c(20, 'W-3', 'Whip a rack (breaker + flex)', 'whip'),
  c(21, 'W-4', 'Whip a rack (breaker + flex)', 'whip'),
  c(22, 'W-5', 'Whip a rack (breaker + flex)', 'whip'),
  c(23, 'W-6', 'Whip a rack (breaker + flex)', 'whip'),
];

export const CABLES_POR_EQUIPO: Record<string, CableDef[]> = { 'rpp-a3': RPP_A3 };

/** Colores físicos de conductor: iguales en las 3 pieles (código 480 V: A marrón, B naranja, C amarillo). */
export const COLOR_CONDUCTOR = {
  marron: '#B07D4F',
  naranja: '#F2762E',
  amarillo: '#F2C230',
  verde: '#35C759',
  neutro: '#C9CDD2',
} as const;

/** Chip con el que un problema de bitácora se liga a un cable concreto. */
export const chipCable = (codigo: string) => `Cable ${codigo}`;
