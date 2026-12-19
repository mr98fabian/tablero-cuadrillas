/**
 * Cámara libre del plano (core/camera): el patrón del organigrama — paneo en cualquier
 * dirección (también en k = 1), zoom por debajo del encuadre inicial, «Ver todo» = fit
 * completo, y el plano nunca se pierde (siempre ≥ KEEP px visibles por eje).
 */
import { describe, expect, it } from 'vitest';
import { EDIFICIO, ZONAS } from '../../src/data/f301';
import {
  baseScale, CAM_KEEP, CAM_MAX_K, CAM_MIN_K, clampView, fitView, initialView, viewScale, zoomAt, zoomToRect,
  type CamSize,
} from '../../src/bitacora/core/camera';

const BOX = EDIFICIO.viewBox; // 370×1028
const SIZE: CamSize = { w: 390, h: 640 }; // teléfono 390×844 menos barras/leyenda
const content = (v: { tx: number; ty: number; k: number }) => {
  const sc = viewScale(v, SIZE, BOX);
  return { w: BOX.w * sc, h: BOX.h * sc, sc };
};

describe('cámara del plano — patrón organigrama', () => {
  it('la vista inicial es el encuadre por ancho y el clamp no la mueve (sin salto al montar)', () => {
    const v0 = initialView();
    expect(v0).toEqual({ tx: 12, ty: 12, k: 1 });
    expect(clampView(v0, SIZE, BOX)).toEqual(v0);
    expect(baseScale(SIZE, BOX)).toBeCloseTo((390 - 24) / 370, 6);
  });

  it('paneo LIBRE horizontal en k = 1: el clamp viejo lo prohibía (minX = PAD)', () => {
    const izq = clampView({ tx: 12 - 150, ty: 12, k: 1 }, SIZE, BOX);
    expect(izq.tx).toBe(-138); // se puede arrastrar a la izquierda desde el arranque
    const der = clampView({ tx: 12 + 150, ty: 12, k: 1 }, SIZE, BOX);
    expect(der.tx).toBe(162); // y a la derecha, aunque el plano no cubra la pantalla
  });

  it('paneo libre vertical y diagonal más allá del encuadre, sin perder el plano', () => {
    const v = clampView({ tx: -200, ty: -300, k: 1 }, SIZE, BOX);
    expect(v.tx).toBe(-200);
    expect(v.ty).toBe(-300);
    const { w, h } = content(v);
    expect(v.tx + w).toBeGreaterThanOrEqual(CAM_KEEP);
    expect(v.ty + h).toBeGreaterThanOrEqual(CAM_KEEP);
  });

  it('el plano nunca se pierde: siempre quedan ≥ KEEP px visibles en cada eje', () => {
    const v = clampView({ tx: -99999, ty: 99999, k: 2 }, SIZE, BOX);
    const { w } = content(v);
    expect(v.tx).toBeCloseTo(CAM_KEEP - w, 6); // pegado al límite izquierdo
    expect(v.ty).toBe(SIZE.h - CAM_KEEP); // pegado al límite inferior
  });

  it('zoom OUT por debajo del encuadre inicial: en MIN_K el edificio entero cabe en pantalla', () => {
    const v = zoomAt(initialView(), SIZE, BOX, SIZE.w / 2, SIZE.h / 2, 0.05);
    expect(v.k).toBe(CAM_MIN_K);
    const { h } = content(v);
    expect(h).toBeLessThan(SIZE.h); // 1028 u de alto visibles sin mover la cámara
  });

  it('zoom IN con tope MAX_K y el punto ancla no se mueve de la pantalla', () => {
    const v0 = initialView();
    const px = SIZE.w / 2, py = SIZE.h / 2;
    const antes = { x: (px - v0.tx) / viewScale(v0, SIZE, BOX), y: (py - v0.ty) / viewScale(v0, SIZE, BOX) };
    const v1 = zoomAt(v0, SIZE, BOX, px, py, 1.5);
    const despues = { x: (px - v1.tx) / viewScale(v1, SIZE, BOX), y: (py - v1.ty) / viewScale(v1, SIZE, BOX) };
    expect(despues.x).toBeCloseTo(antes.x, 6);
    expect(despues.y).toBeCloseTo(antes.y, 6);
    expect(zoomAt(v0, SIZE, BOX, px, py, 100).k).toBe(CAM_MAX_K);
  });

  it('«Ver todo» (fitView): edificio completo dentro de la pantalla, centrado, k < 1', () => {
    const v = fitView(SIZE, BOX);
    const { w, h } = content(v);
    expect(v.k).toBeLessThan(1);
    expect(v.tx).toBeGreaterThanOrEqual(0);
    expect(v.ty).toBeGreaterThanOrEqual(0);
    expect(v.tx + w).toBeLessThanOrEqual(SIZE.w);
    expect(v.ty + h).toBeLessThanOrEqual(SIZE.h);
    expect(v.tx).toBeCloseTo(SIZE.w - (v.tx + w), 6); // centrado horizontal
    expect(v.ty).toBeCloseTo(SIZE.h - (v.ty + h), 6); // centrado vertical
  });

  it('zoomToRect vuela a la zona y la deja entera y centrada (tap en zona sigue vivo)', () => {
    const z = ZONAS.find((x) => x.key === 'datahall')!;
    const v = zoomToRect(SIZE, BOX, z);
    const sc = viewScale(v, SIZE, BOX);
    const cx = (z.x + z.w / 2) * sc + v.tx;
    const cy = (z.y + z.h / 2) * sc + v.ty;
    expect(cx).toBeCloseTo(SIZE.w / 2, 4);
    expect(cy).toBeCloseTo(SIZE.h / 2, 4);
    expect(z.w * sc).toBeLessThanOrEqual(SIZE.w);
    expect(z.h * sc).toBeLessThanOrEqual(SIZE.h);
    // Las zonas ocupan casi todo el ancho del edificio: el vuelo las CENTRA casi sin
    // magnificar (k ≈ 1), que es el comportamiento aprobado en la ronda del mapa.
    expect(v.k).toBeGreaterThan(0.95);
    expect(v.k).toBeLessThan(1.05);
  });
});
