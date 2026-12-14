/**
 * Teléfono: ocultar las opciones (encabezado, barra de herramientas, barra inferior) mientras el
 * usuario desplaza el tablero, y volver a mostrarlas con un botón flotante.
 *
 * Lógica pura (sin DOM/React) para poder probarla: umbral de movimiento y bloqueos.
 */

/** Píxeles de pantalla que hay que arrastrar antes de ocultar: un toque o un temblor no oculta nada. */
export const HIDE_THRESHOLD_PX = 24;

export interface Point { x: number; y: number }

/** Distancia recorrida (en px de pantalla) entre el inicio del gesto y ahora. */
export function moved(from: Point, to: Point): number {
  return Math.hypot(to.x - from.x, to.y - from.y);
}

/** Lo que impide ocultar: algo abierto encima o un arrastre de tarjeta en curso. */
export interface HideBlockers {
  /** Hay hoja abierta (Buscar, Agregar, Mover, Más, …). */
  sheet: boolean;
  /** Diálogo de confirmación abierto. */
  confirm: boolean;
  /** Ficha de persona abierta. */
  panel: boolean;
  /** Arrastrando una tarjeta (mover persona). */
  dragging: boolean;
  /** Lista vacía / pantalla de bienvenida: no hay nada que desplazar. */
  empty: boolean;
}

export function hideBlocked(b: HideBlockers): boolean {
  return b.sheet || b.confirm || b.panel || b.dragging || b.empty;
}

/**
 * ¿Ocultar ahora? Solo si el gesto viene del usuario (no de una animación del programa, p. ej.
 * «Ver todo» o centrar al seleccionar), superó el umbral y nada lo bloquea.
 */
export function shouldHide(opts: { userGesture: boolean; distance: number; blockers: HideBlockers; mobile: boolean }): boolean {
  if (!opts.mobile || !opts.userGesture) return false;
  if (hideBlocked(opts.blockers)) return false;
  return opts.distance >= HIDE_THRESHOLD_PX;
}

/**
 * Lista: ocultar al bajar (no al subir), pasado el umbral y fuera del tope de la lista.
 * `anchor` = scrollTop donde empezó el gesto de bajar.
 */
export function shouldHideOnScroll(anchor: number, scrollTop: number): boolean {
  return scrollTop > HIDE_THRESHOLD_PX * 2 && scrollTop - anchor >= HIDE_THRESHOLD_PX;
}

/**
 * Hoja a pantalla completa con teclado abierto: el área visible real es la del visual viewport
 * (iOS no achica 100dvh con el teclado). Devuelve alto y desplazamiento a usar en CSS.
 */
export function visibleBox(vv: { height: number; offsetTop: number } | null | undefined, fallbackHeight: number): { height: number; top: number } {
  if (!vv || !(vv.height > 0)) return { height: Math.round(fallbackHeight), top: 0 };
  return { height: Math.round(vv.height), top: Math.max(0, Math.round(vv.offsetTop)) };
}
