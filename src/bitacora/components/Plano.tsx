/**
 * Mapa cenital interactivo del F-301: SVG con arquitectura blueprint, equipos dibujados en planta.
 * Cámara LIBRE como la del organigrama (core/camera): paneo en cualquier dirección con un dedo,
 * pinza/rueda/botones +/− para acercar y alejar (también por debajo del encuadre inicial),
 * «Ver todo» = fit completo animado, zoom animado al tocar zona, indicadores de norte/escala.
 * Conflicto toque-vs-arrastre: toque sin mover (≤ 8 px) abre el equipo o vuela a la zona;
 * en cuanto el dedo se mueve más de 8 px, el gesto es de la cámara y ya no abre nada.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { CONTORNO, EDIFICIO, EQUIPOS, PAREDES, PUERTAS, RACKS, ROTULOS, ZONAS } from '../../data/f301';
import { baseScale, CAM_MAX_K, CAM_MIN_K, clampView, fitView, initialView, zoomAt, zoomToRect, type CamView } from '../core/camera';
import { equipmentStatus, zoneStatus, type Color } from '../core/status';
import { useFb } from '../store';
import { EquipoDibujo } from './EquipoDibujo';
import '../mapa.css';

export const FILL: Record<Color, string> = { gris: '#5b5f66', amarillo: '#f5a524', verde: '#2fbf71', rojo: '#ff4d4d' };
export const COLOR_TXT: Record<Color, string> = { gris: 'Sin empezar', amarillo: 'En proceso', verde: 'Listo', rojo: 'Problema abierto' };
const AZUL = '#3b82f6';
const EXTRUSION = 4;
/** Ancho aproximado de un texto en unidades del plano (fuente de la app ≈ 0.6 em por carácter). */
const textW = (t: string, size: number) => t.length * size * 0.62;
/** Busway elevado A/B sobre el bloque de racks (lámina fila-racks). */
const BUSWAY = { x1: 92, x2: 278, ys: [469, 473] };
const RACK_CELDAS = 6;

export function Plano() {
  const data = useFb((s) => s.data);
  const today = useFb((s) => s.today);
  const open = useFb((s) => s.open);
  const wrap = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 390, h: 600 });
  const [v, setV] = useState<CamView>(initialView);
  const [animating, setAnimating] = useState(false);
  const [panning, setPanning] = useState(false);
  const s = baseScale(size, EDIFICIO.viewBox) * v.k;

  useLayoutEffect(() => {
    const el = wrap.current!;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  const clamp = (n: CamView): CamView => clampView(n, size, EDIFICIO.viewBox);

  useEffect(() => setV((x) => clamp(x)), [size.w, size.h]); // eslint-disable-line react-hooks/exhaustive-deps

  const animateTo = (target: CamView) => {
    setAnimating(true);
    const start = { ...v };
    const startTime = performance.now();
    const duration = 300;
    const animate = (now: number) => {
      const t = Math.min(1, (now - startTime) / duration);
      const ease = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      setV({
        tx: start.tx + (target.tx - start.tx) * ease,
        ty: start.ty + (target.ty - start.ty) * ease,
        k: start.k + (target.k - start.k) * ease,
      });
      if (t < 1) requestAnimationFrame(animate);
      else setAnimating(false);
    };
    requestAnimationFrame(animate);
  };

  const zoomToZone = (z: { x: number; y: number; w: number; h: number }) => animateTo(zoomToRect(size, EDIFICIO.viewBox, z));

  /** «Ver todo» como el fit del organigrama: el edificio completo en pantalla, animado. */
  const resetView = () => animateTo(fitView(size, EDIFICIO.viewBox));

  /** Botones +/−: zoom animado alrededor del centro de la pantalla. */
  const zoomStep = (factor: number) => animateTo(zoomAt(v, size, EDIFICIO.viewBox, size.w / 2, size.h / 2, factor));

  // ── gestos ──
  const ptrs = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ start: CamView; p0: { x: number; y: number }; d0: number; mid0: { x: number; y: number }; moved: number; target: Element | null; t0: number } | null>(null);

  const local = (e: { clientX: number; clientY: number }) => {
    const r = wrap.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const pair = () => {
    const [a, b] = [...ptrs.current.values()];
    return { d: Math.hypot(a!.x - b!.x, a!.y - b!.y), mid: { x: (a!.x + b!.x) / 2, y: (a!.y + b!.y) / 2 } };
  };

  function onDown(e: React.PointerEvent) {
    if (animating) return;
    const p = local(e);
    ptrs.current.set(e.pointerId, p);
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    const g = gesture.current;
    if (ptrs.current.size === 1) {
      gesture.current = { start: v, p0: p, d0: 0, mid0: p, moved: 0, target: (e.target as Element).closest('[data-eq],[data-zona]'), t0: performance.now() };
    } else if (ptrs.current.size === 2 && g) {
      const { d, mid } = pair();
      gesture.current = { ...g, start: v, d0: d, mid0: mid, moved: g.moved + 100, target: null };
    }
  }

  function onMove(e: React.PointerEvent) {
    if (!ptrs.current.has(e.pointerId) || animating) return;
    const p = local(e);
    ptrs.current.set(e.pointerId, p);
    const g = gesture.current;
    if (!g) return;
    if (ptrs.current.size === 1) {
      const dx = p.x - g.p0.x;
      const dy = p.y - g.p0.y;
      g.moved = Math.max(g.moved, Math.hypot(dx, dy));
      if (g.moved > 8) {
        setPanning(true);
        setV(clamp({ ...g.start, tx: g.start.tx + dx, ty: g.start.ty + dy }));
      }
    } else if (ptrs.current.size === 2 && g.d0 > 0) {
      const { d, mid } = pair();
      const k = Math.min(CAM_MAX_K, Math.max(CAM_MIN_K, (g.start.k * d) / g.d0));
      const ratio = k / g.start.k;
      setV(clamp({ k, tx: mid.x - (g.mid0.x - g.start.tx) * ratio, ty: mid.y - (g.mid0.y - g.start.ty) * ratio }));
    }
  }

  function onUp(e: React.PointerEvent) {
    const g = gesture.current;
    ptrs.current.delete(e.pointerId);
    if (ptrs.current.size === 0) {
      setPanning(false);
      lastTap.current = g && g.moved <= 8 && g.target && performance.now() - g.t0 < 800 ? { el: g.target, at: performance.now() } : null;
      gesture.current = null;
    } else if (ptrs.current.size === 1 && g) {
      const [p] = [...ptrs.current.values()];
      gesture.current = { ...g, start: v, p0: p!, d0: 0 };
    }
  }

  const lastTap = useRef<{ el: Element; at: number } | null>(null);

  function onClick() {
    const t = lastTap.current;
    lastTap.current = null;
    if (t && performance.now() - t.at < 1000) tap(t.el);
  }

  function tap(el: Element) {
    const eq = el.getAttribute('data-eq');
    if (eq) return open({ kind: 'equipo', key: eq });
    const z = el.getAttribute('data-zona');
    if (z) {
      const zone = ZONAS.find((zn) => zn.key === z);
      if (zone) zoomToZone(zone);
    }
  }

  function onWheel(e: React.WheelEvent) {
    if (animating) return;
    const p = local(e);
    setV(zoomAt(v, size, EDIFICIO.viewBox, p.x, p.y, e.deltaY < 0 ? 1.15 : 1 / 1.15));
  }

  const eqSt = useMemo(() => Object.fromEntries(EQUIPOS.map((e) => [e.key, equipmentStatus(e.key, data, today)])), [data, today]);
  const zSt = useMemo(() => Object.fromEntries(ZONAS.map((z) => [z.key, zoneStatus(z.key, data, today)])), [data, today]);

  const gridLines = useMemo(() => {
    const lines: { x1: number; y1: number; x2: number; y2: number }[] = [];
    const step = 40;
    for (let x = CONTORNO.x; x <= CONTORNO.x + CONTORNO.w; x += step) {
      lines.push({ x1: x, y1: CONTORNO.y, x2: x, y2: CONTORNO.y + CONTORNO.h });
    }
    for (let y = CONTORNO.y; y <= CONTORNO.y + CONTORNO.h; y += step) {
      lines.push({ x1: CONTORNO.x, y1: y, x2: CONTORNO.x + CONTORNO.w, y2: y });
    }
    return lines;
  }, []);

  return (
    <div className={`fb-mapa-wrap${panning ? ' fb-panning' : ''}`} ref={wrap} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onClick={onClick} onWheel={onWheel}>
      <svg width={size.w} height={size.h} role="img" aria-label={`Plano del edificio ficticio ${EDIFICIO.nombre}`}>
        <defs>
          <filter id="eqShadow" x="-50%" y="-50%" width="200%" height="200%">
            <feDropShadow dx="2" dy="3" stdDeviation="2" floodOpacity="0.4" />
          </filter>
        </defs>
        <g transform={`translate(${v.tx} ${v.ty}) scale(${s})`}>
          {/* Fondo */}
          <rect x={CONTORNO.x - 6} y={CONTORNO.y - 6} width={CONTORNO.w + 12} height={CONTORNO.h + 12} rx={8} fill="var(--mapa-bg, #0D2B52)" />

          {/* Retícula */}
          <g className="mapa-grid">
            {gridLines.map((l, i) => (
              <line key={i} x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} />
            ))}
          </g>

          {/* Contorno exterior */}
          <rect className="mapa-contour" x={CONTORNO.x} y={CONTORNO.y} width={CONTORNO.w} height={CONTORNO.h} rx={CONTORNO.rx} />

          {/* Paredes interiores */}
          {PAREDES.map((p, i) => (
            <line key={i} className="mapa-wall" x1={p.x1} y1={p.y1} x2={p.x2} y2={p.y2} />
          ))}

          {/* Puertas con arco */}
          {PUERTAS.map((d, i) => {
            const isH = d.dir === 'h';
            const len = d.w;
            const arcR = len * 0.4;
            const arcPath = isH
              ? d.arcDir === 'down' // de izquierda a derecha con y hacia abajo: sweep 0 abomba hacia abajo
                ? `M ${d.x} ${d.y} A ${arcR} ${arcR} 0 0 0 ${d.x + len} ${d.y}`
                : `M ${d.x} ${d.y} A ${arcR} ${arcR} 0 0 1 ${d.x + len} ${d.y}`
              : d.arcDir === 'right'
                ? `M ${d.x} ${d.y} A ${arcR} ${arcR} 0 0 1 ${d.x} ${d.y + len}`
                : `M ${d.x} ${d.y} A ${arcR} ${arcR} 0 0 0 ${d.x} ${d.y + len}`;
            return (
              <g key={i}>
                <line className="mapa-door" x1={d.x} y1={d.y} x2={isH ? d.x + len : d.x} y2={isH ? d.y : d.y + len} />
                <path className="mapa-door-arc" d={arcPath} />
              </g>
            );
          })}

          {/* Norte y escala */}
          <g transform={`translate(${CONTORNO.x + CONTORNO.w - 30}, ${CONTORNO.y + 25})`}>
            <polygon className="mapa-north-arrow" points="0,-12 4,4 -4,4" />
            <text className="mapa-north" y={-16}>N</text>
          </g>
          <g transform={`translate(${CONTORNO.x + 20}, ${CONTORNO.y + CONTORNO.h - 15})`}>
            <line className="mapa-scale-line" x1={0} y1={0} x2={50} y2={0} />
            <line className="mapa-scale-line" x1={0} y1={-3} x2={0} y2={3} />
            <line className="mapa-scale-line" x1={50} y1={-3} x2={50} y2={3} />
            <text className="mapa-scale-text" x={25} y={-6}>~10 m</text>
          </g>

          {/* Zonas tocables */}
          {ZONAS.map((z) => {
            const st = zSt[z.key]!;
            return (
              <g key={z.key} data-zona={z.key} role="button" tabIndex={0} aria-label={`Zona ${z.nombre}: ${COLOR_TXT[st.color]}`}
                onKeyDown={(e) => e.key === 'Enter' && zoomToZone(z)}>
                <rect className="mapa-zone" x={z.x} y={z.y} width={z.w} height={z.h} rx={3}
                  style={st.color !== 'gris' ? { stroke: FILL[st.color], strokeWidth: 2 } : undefined} />
                {st.novedad && <circle className="mapa-zone-novedad" cx={z.x + z.w - 12} cy={z.y + 12} r={5} />}
              </g>
            );
          })}

          {/* Racks decorativos: 6 gabinetes por fila con frente perforado (pasillo frío) + busway A/B elevado */}
          <g pointerEvents="none">
            {BUSWAY.ys.map((y) => (
              <line key={y} className="mapa-busway" x1={BUSWAY.x1} y1={y} x2={BUSWAY.x2} y2={y} />
            ))}
            {Array.from({ length: RACK_CELDAS }, (_, i) => {
              const cw = (BUSWAY.x2 - BUSWAY.x1) / RACK_CELDAS;
              const cx = BUSWAY.x1 + cw * i + cw / 2;
              return BUSWAY.ys.map((y) => <rect key={`${i}-${y}`} className="mapa-tapoff" x={cx - 2} y={y - 1.2} width={4} height={2.4} />);
            })}
            <text className="mapa-busway-txt" x={282} y={470.4}>BUSWAY A</text>
            <text className="mapa-busway-txt" x={282} y={475.4}>BUSWAY B</text>
          </g>
          {RACKS.map((r) => {
            const cw = r.w / RACK_CELDAS;
            return (
              <g key={r.key} pointerEvents="none">
                {Array.from({ length: RACK_CELDAS }, (_, i) => {
                  const x = r.x + i * cw + 0.6;
                  const w = cw - 1.2;
                  return (
                    <g key={i}>
                      <rect className="mapa-rack" x={x} y={r.y} width={w} height={r.h} rx={1} />
                      <rect className="mapa-rack-perf" x={x + 1.5} y={r.y + r.h - 6.5} width={w - 3} height={5} />
                      {Array.from({ length: Math.floor((w - 4) / 3.2) }, (_, k) => (
                        <circle key={k} className="mapa-rack-dot" cx={x + 3.2 + k * 3.2} cy={r.y + r.h - 4} r={0.65} />
                      ))}
                    </g>
                  );
                })}
                <text className="mapa-rack-label" x={r.x + r.w / 2} y={r.y + (r.h - 6.5) / 2}>{r.nombre}</text>
              </g>
            );
          })}

          {/* Rótulos de cuarto: van en la banda de título libre de cada zona (f301.ts), encima de zonas y
              racks y sin capturar toques (el toque sigue llegando a la zona). */}
          <g pointerEvents="none">
            {ROTULOS.map((r, i) => (
              <text key={i} className="mapa-room-label" x={r.x} y={r.y}>{r.text}</text>
            ))}
          </g>

          {/* Equipos 2.5D con su dibujo en planta. El ESTADO es el marco/halo, nunca un relleno que tape el dibujo. */}
          {EQUIPOS.map((e) => {
            const st = eqSt[e.key]!;
            const stroke = FILL[st.color];
            const cp = st.cablesProgreso;
            const sub = cp
              ? st.color === 'rojo' ? '⚠' : st.color === 'verde' ? '✓' : st.color === 'amarillo' ? `${cp.marcados}/${cp.total}` : ''
              : st.color === 'rojo' ? '⚠' : st.runEstado === 'abortada' ? 'ABT' : st.progreso && st.runEstado === 'abierta' ? `${st.progreso.marcados.length}/${st.progreso.total}` : st.color === 'verde' ? '✓' : '';
            const FS = 7.5, SFS = 6.5, PH = 13;
            const lw = textW(e.corto, FS) + 8;
            const sw = sub ? textW(sub, SFS) + 6 : 0;
            const gap = sub ? 2 : 0;
            const px = e.x + (e.w - lw - gap - sw) / 2;
            const py = e.y + e.h - PH - 2;
            return (
              <g key={e.key} data-eq={e.key} data-color={st.color} data-novedad={st.novedad ? '1' : '0'} className="mapa-eq fb-eq" role="button" tabIndex={0}
                aria-label={`${e.corto}: ${COLOR_TXT[st.color]}${sub && sub !== '✓' && sub !== '⚠' ? ` (${sub})` : ''}${st.novedad ? ', con novedades hoy' : ''}`}
                onKeyDown={(ev) => ev.key === 'Enter' && open({ kind: 'equipo', key: e.key })}>
                {/* Sombra proyectada */}
                <rect className="mapa-eq-shadow" x={e.x + EXTRUSION} y={e.y + EXTRUSION} width={e.w} height={e.h} rx={4} />
                {/* Extrusión lateral (efecto 2.5D) */}
                <polygon className="mapa-eq-extrusion" points={`${e.x + e.w},${e.y} ${e.x + e.w + EXTRUSION},${e.y + EXTRUSION} ${e.x + e.w + EXTRUSION},${e.y + e.h + EXTRUSION} ${e.x + e.w},${e.y + e.h}`} />
                <polygon className="mapa-eq-extrusion" points={`${e.x},${e.y + e.h} ${e.x + EXTRUSION},${e.y + e.h + EXTRUSION} ${e.x + e.w + EXTRUSION},${e.y + e.h + EXTRUSION} ${e.x + e.w},${e.y + e.h}`} />
                {/* Fondo de la tapa (piel) */}
                <rect className="mapa-eq-top" x={e.x} y={e.y} width={e.w} height={e.h} rx={4} />
                {/* Halo + marco de estado */}
                <rect className="mapa-eq-halo" x={e.x} y={e.y} width={e.w} height={e.h} rx={6} style={{ stroke }} />
                <rect className="mapa-eq-marco" x={e.x} y={e.y} width={e.w} height={e.h} rx={5} style={{ stroke }} />
                {/* Dibujo interior en planta */}
                <g transform={`translate(${e.x} ${e.y})`}>
                  <EquipoDibujo dibujo={e.dibujo} w={e.w} h={e.h} />
                </g>
                {/* Rótulo: pastilla inferior + avance junto a ella */}
                <rect className="mapa-eq-pill" x={px} y={py} width={lw} height={PH} rx={3} />
                <text className="mapa-eq-name" x={px + lw / 2} y={py + PH / 2 + 0.5} fontSize={FS}>{e.corto}</text>
                {sub && (
                  <g className="mapa-eq-subg">
                    <rect className="mapa-eq-pill" x={px + lw + gap} y={py + 1} width={sw} height={PH - 2} rx={3} style={{ stroke }} />
                    <text className="mapa-eq-sub" x={px + lw + gap + sw / 2} y={py + PH / 2 + 0.5} fontSize={SFS}>{sub}</text>
                  </g>
                )}
                {/* Indicador de novedad */}
                {st.novedad && <circle className="mapa-eq-novedad fb-novedad" cx={e.x + e.w - 8} cy={e.y + 8} r={5} />}
                {/* Área tocable completa (el e2e mide rect.fb-hit) */}
                <rect className="fb-hit" x={e.x} y={e.y} width={e.w} height={e.h} rx={4} fill="transparent" />
              </g>
            );
          })}
        </g>
      </svg>
      {/* Controles de cámara como los del organigrama (zoomIn/zoomOut/fit): siempre visibles,
          al alcance del pulgar. El pointerdown no burbujea al lienzo: tocar un botón no panea. */}
      <div className="fb-mapa-ctl" onPointerDown={(e) => e.stopPropagation()}>
        <button className="fb-mapa-zoom" onClick={() => zoomStep(1 / 1.4)} aria-label="Alejar el plano">−</button>
        <button className="fb-mapa-zoom" onClick={() => zoomStep(1.4)} aria-label="Acercar el plano">+</button>
        <button className="fb-mapa-ver-todo" onClick={resetView}>Ver todo</button>
      </div>
    </div>
  );
}

export function Leyenda() {
  return (
    <div className="fb-mapa-leyenda" aria-label="Leyenda de colores">
      {(['gris', 'amarillo', 'verde', 'rojo'] as Color[]).map((c) => (
        <span key={c}><i className="fb-leyenda-marco" style={{ borderColor: FILL[c] }} />{COLOR_TXT[c]}</span>
      ))}
      <span><i className="fb-dot" style={{ background: `var(--mapa-novedad, ${AZUL})` }} />Novedad hoy</span>
      <span className="fb-leyenda-nota">El estado es el marco del equipo</span>
    </div>
  );
}
