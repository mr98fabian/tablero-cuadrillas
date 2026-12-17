/**
 * Plano 2D del edificio ficticio F-301: SVG inline + pan/zoom propio con pointer events (sin librerías).
 * Zoom inicial = ajustar al ancho: cada equipo mide ≥ 56 px en un teléfono de 390 px (C12).
 * Tocar (sin arrastrar) un equipo abre su panel; tocar una zona abre «registrar en esta zona».
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { EDIFICIO, EQUIPOS, RACKS, ZONAS } from '../../data/f301';
import { equipmentStatus, zoneStatus, type Color } from '../core/status';
import { useFb } from '../store';

export const FILL: Record<Color, string> = { gris: '#5b5f66', amarillo: '#f5a524', verde: '#2fbf71', rojo: '#ff4d4d' };
const INK: Record<Color, string> = { gris: '#f7f2f3', amarillo: '#1a0a10', verde: '#06210f', rojo: '#1a0a10' };
export const COLOR_TXT: Record<Color, string> = { gris: 'Sin empezar', amarillo: 'En proceso', verde: 'Listo', rojo: 'Problema abierto' };
const AZUL = '#3b82f6';
const PAD = 8;

interface View { tx: number; ty: number; k: number }

export function Plano() {
  const data = useFb((s) => s.data);
  const today = useFb((s) => s.today);
  const open = useFb((s) => s.open);
  const wrap = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 390, h: 600 });
  const [v, setV] = useState<View>({ tx: PAD, ty: PAD, k: 1 });
  const baseScale = (size.w - PAD * 2) / EDIFICIO.viewBox.w;
  const s = baseScale * v.k;

  useLayoutEffect(() => {
    const el = wrap.current!;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  const clamp = (n: View): View => {
    const k = Math.min(4, Math.max(1, n.k));
    const sc = baseScale * k;
    const cw = EDIFICIO.viewBox.w * sc;
    const ch = EDIFICIO.viewBox.h * sc;
    const minX = Math.min(PAD, size.w - cw - PAD);
    const minY = Math.min(PAD, size.h - ch - PAD);
    return { k, tx: Math.min(PAD, Math.max(minX, n.tx)), ty: Math.min(PAD, Math.max(minY, n.ty)) };
  };
  useEffect(() => setV((x) => clamp(x)), [size.w, size.h]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── gestos ──
  const ptrs = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ start: View; p0: { x: number; y: number }; d0: number; mid0: { x: number; y: number }; moved: number; target: Element | null; t0: number } | null>(null);

  const local = (e: { clientX: number; clientY: number }) => {
    const r = wrap.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const pair = () => {
    const [a, b] = [...ptrs.current.values()];
    return { d: Math.hypot(a!.x - b!.x, a!.y - b!.y), mid: { x: (a!.x + b!.x) / 2, y: (a!.y + b!.y) / 2 } };
  };

  function onDown(e: React.PointerEvent) {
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
    if (!ptrs.current.has(e.pointerId)) return;
    const p = local(e);
    ptrs.current.set(e.pointerId, p);
    const g = gesture.current;
    if (!g) return;
    if (ptrs.current.size === 1) {
      const dx = p.x - g.p0.x;
      const dy = p.y - g.p0.y;
      g.moved = Math.max(g.moved, Math.hypot(dx, dy));
      if (g.moved > 8) setV(clamp({ ...g.start, tx: g.start.tx + dx, ty: g.start.ty + dy }));
    } else if (ptrs.current.size === 2 && g.d0 > 0) {
      const { d, mid } = pair();
      const k = Math.min(4, Math.max(1, (g.start.k * d) / g.d0));
      const ratio = k / g.start.k;
      setV(clamp({ k, tx: mid.x - (g.mid0.x - g.start.tx) * ratio, ty: mid.y - (g.mid0.y - g.start.ty) * ratio }));
    }
  }
  function onUp(e: React.PointerEvent) {
    const g = gesture.current;
    ptrs.current.delete(e.pointerId);
    if (ptrs.current.size === 0) {
      // No se abre aquí: se abre en el `click` que el navegador despacha DESPUÉS de este toque.
      // Abrir en pointerup provocaba un «ghost click» sobre el botón del panel recién abierto.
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
    if (z) open({ kind: 'zona', key: z });
  }
  function onWheel(e: React.WheelEvent) {
    const p = local(e);
    const k = Math.min(4, Math.max(1, v.k * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
    const ratio = k / v.k;
    setV(clamp({ k, tx: p.x - (p.x - v.tx) * ratio, ty: p.y - (p.y - v.ty) * ratio }));
  }

  const eqSt = useMemo(() => Object.fromEntries(EQUIPOS.map((e) => [e.key, equipmentStatus(e.key, data, today)])), [data, today]);
  const zSt = useMemo(() => Object.fromEntries(ZONAS.map((z) => [z.key, zoneStatus(z.key, data, today)])), [data, today]);

  return (
    <div className="fb-plano" ref={wrap} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onClick={onClick} onWheel={onWheel}>
      <svg width={size.w} height={size.h} role="img" aria-label={`Plano del edificio ficticio ${EDIFICIO.nombre}`}>
        <g transform={`translate(${v.tx} ${v.ty}) scale(${s})`}>
          <rect x={-4} y={-4} width={EDIFICIO.viewBox.w + 8} height={EDIFICIO.viewBox.h + 8} rx={14} fill="#140d10" stroke="#4a2f3a" strokeWidth={2} />
          {ZONAS.map((z) => {
            const st = zSt[z.key]!;
            return (
              <g key={z.key} data-zona={z.key} className="fb-zona" role="button" tabIndex={0} aria-label={`Zona ${z.nombre}: ${COLOR_TXT[st.color]}`}
                onKeyDown={(e) => e.key === 'Enter' && open({ kind: 'zona', key: z.key })}>
                <rect x={z.x + 2} y={z.y + 2} width={z.w - 4} height={z.h - 4} rx={10} fill="#1d1418" stroke={FILL[st.color]} strokeWidth={st.color === 'gris' ? 1 : 2.5} strokeDasharray={st.color === 'gris' ? '4 4' : undefined} />
                <text x={z.x + 12} y={z.y + 19} fontSize={12} fontWeight={700} fill="#c9b8bc">{z.nombre.toUpperCase()}</text>
                {st.novedad && <circle cx={z.x + z.w - 16} cy={z.y + 15} r={5} fill={AZUL} stroke="#fff" strokeWidth={1.5} />}
              </g>
            );
          })}
          {RACKS.map((r) => (
            <g key={r.key} pointerEvents="none">
              <rect x={r.x} y={r.y} width={r.w} height={r.h} rx={4} fill="#2a1f24" stroke="#3a2a31" />
              <text x={r.x + r.w / 2} y={r.y + 15} fontSize={10} textAnchor="middle" fill="#8f7d83">{r.nombre}</text>
            </g>
          ))}
          {EQUIPOS.map((e) => {
            const st = eqSt[e.key]!;
            const sub = st.color === 'rojo' ? '⚠ Problema' : st.runEstado === 'abortada' ? 'Abortada' : st.progreso && st.runEstado === 'abierta' ? `Paso ${st.progreso.marcados.length}/${st.progreso.total}` : st.color === 'verde' ? '✓ Listo' : e.secuencia || e.via ? 'Sin empezar' : '';
            const narrow = e.w < 100;
            return (
              <g key={e.key} data-eq={e.key} data-color={st.color} data-novedad={st.novedad ? '1' : '0'} className="fb-eq" role="button" tabIndex={0}
                aria-label={`${e.corto}: ${COLOR_TXT[st.color]}${st.novedad ? ', con novedades hoy' : ''}`}
                onKeyDown={(ev) => ev.key === 'Enter' && open({ kind: 'equipo', key: e.key })}>
                <rect className="fb-hit" x={e.x} y={e.y} width={e.w} height={e.h} rx={10} fill={FILL[st.color]} stroke="#0f0a0c" strokeWidth={2} />
                <text x={e.x + e.w / 2} y={e.y + (narrow ? e.h / 2 - 4 : e.h / 2 - 2)} fontSize={narrow ? 13 : 17} fontWeight={800} textAnchor="middle" fill={INK[st.color]}>{e.corto}</text>
                {sub && <text x={e.x + e.w / 2} y={e.y + (narrow ? e.h / 2 + 14 : e.h / 2 + 17)} fontSize={narrow ? 10 : 12} fontWeight={600} textAnchor="middle" fill={INK[st.color]}>{sub}</text>}
                {st.novedad && <circle className="fb-novedad" cx={e.x + e.w - 11} cy={e.y + 11} r={7} fill={AZUL} stroke="#fff" strokeWidth={2.5} />}
              </g>
            );
          })}
        </g>
      </svg>
      {v.k > 1.01 && <button className="fb-zoom-reset" onClick={() => setV(clamp({ tx: PAD, ty: v.ty, k: 1 }))}>Ver todo</button>}
    </div>
  );
}

export function Leyenda() {
  return (
    <div className="fb-leyenda" aria-label="Leyenda de colores">
      {(['gris', 'amarillo', 'verde', 'rojo'] as Color[]).map((c) => (
        <span key={c}><i style={{ background: FILL[c] }} />{COLOR_TXT[c]}</span>
      ))}
      <span><i className="fb-dot" style={{ background: AZUL }} />Novedad hoy</span>
    </div>
  );
}
