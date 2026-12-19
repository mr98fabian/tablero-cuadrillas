/**
 * Cámara del plano cenital — el MISMO patrón de interacción que el organigrama (React Flow):
 * una vista libre {tx, ty, k} sobre un lienzo, no una página que se desplaza.
 *  - Paneo en CUALQUIER dirección con un dedo o el mouse, también en el encuadre inicial.
 *  - Zoom con pinza, rueda y botones +/−, centrado en el punto tocado o en el centro.
 *  - Se puede ALEJAR por debajo del encuadre inicial (k < 1) hasta ver el edificio entero,
 *    como el minZoom del organigrama; «Ver todo» es el fit completo (ambos ejes), animado.
 * La cámara NO obliga a que el plano cubra la pantalla (eso era lo que lo hacía sentirse
 * «solo para arriba y para abajo»: al ajustar por ancho, el clamp viejo prohibía el paneo
 * horizontal en k = 1). La única atadura es no perder el plano: siempre quedan ≥ KEEP px
 * del contenido dentro de la pantalla en cada eje, y «Ver todo» siempre lo trae de vuelta.
 *
 * La vista inicial sigue siendo el encuadre por ANCHO (k = 1): es el que mantiene las áreas
 * tocables de los equipos ≥ 56 px (C12) en un edificio alto y angosto (370×1028).
 */

export interface CamView { tx: number; ty: number; k: number }
export interface CamSize { w: number; h: number }
export interface CamBox { w: number; h: number }

export const CAM_PAD = 12;
/** Px del plano que siempre quedan visibles en cada eje: el plano nunca se pierde. */
export const CAM_KEEP = 64;
/** Alejar máximo: 0.35× el encuadre por ancho — el edificio entero (1028 u) cabe en pantalla. */
export const CAM_MIN_K = 0.35;
/** Acercar máximo (el mismo tope que ya tenía el pinch). */
export const CAM_MAX_K = 4;

const clampN = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

/** Escala del encuadre por ancho (k = 1). */
export const baseScale = (size: CamSize, box: CamBox) => (size.w - CAM_PAD * 2) / box.w;

/** Escala absoluta (px por unidad del plano) de una vista. */
export const viewScale = (v: CamView, size: CamSize, box: CamBox) => baseScale(size, box) * v.k;

/** Vista inicial: encuadre por ancho, pegada arriba (C12: equipos ≥ 56 px). */
export const initialView = (): CamView => ({ tx: CAM_PAD, ty: CAM_PAD, k: 1 });

/**
 * Atadura de la cámara libre: k dentro de [MIN, MAX] y el plano siempre alcanzable
 * (≥ KEEP px visibles por eje). Fuera de eso, tx/ty son libres en cualquier dirección.
 */
export function clampView(n: CamView, size: CamSize, box: CamBox): CamView {
  const k = clampN(n.k, CAM_MIN_K, CAM_MAX_K);
  const sc = baseScale(size, box) * k;
  const cw = box.w * sc;
  const ch = box.h * sc;
  return {
    k,
    tx: clampN(n.tx, CAM_KEEP - cw, size.w - CAM_KEEP),
    ty: clampN(n.ty, CAM_KEEP - ch, size.h - CAM_KEEP),
  };
}

/** «Ver todo»: el edificio COMPLETO dentro de la pantalla (ambos ejes), centrado. */
export function fitView(size: CamSize, box: CamBox): CamView {
  const s = Math.min((size.w - CAM_PAD * 2) / box.w, (size.h - CAM_PAD * 2) / box.h);
  const k = s / baseScale(size, box);
  return clampView({ k, tx: (size.w - box.w * s) / 2, ty: (size.h - box.h * s) / 2 }, size, box);
}

/** Zoom por factor alrededor de un punto de pantalla (pinza, rueda o botón al centro). */
export function zoomAt(v: CamView, size: CamSize, box: CamBox, px: number, py: number, factor: number): CamView {
  const k = clampN(v.k * factor, CAM_MIN_K, CAM_MAX_K);
  const ratio = k / v.k;
  return clampView({ k, tx: px - (px - v.tx) * ratio, ty: py - (py - v.ty) * ratio }, size, box);
}

/** Vuela a centrar un rectángulo del plano (zona) llenando la pantalla sin pasarse de MAX. */
export function zoomToRect(size: CamSize, box: CamBox, r: { x: number; y: number; w: number; h: number }): CamView {
  const base = baseScale(size, box);
  const k = Math.min(CAM_MAX_K, (size.w - CAM_PAD * 4) / (r.w * base), (size.h - CAM_PAD * 4) / (r.h * base));
  const sc = base * k;
  const cx = r.x + r.w / 2;
  const cy = r.y + r.h / 2;
  return clampView({ k, tx: size.w / 2 - cx * sc, ty: size.h / 2 - cy * sc }, size, box);
}
