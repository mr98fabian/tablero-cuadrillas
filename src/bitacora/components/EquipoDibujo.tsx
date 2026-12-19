/**
 * Prototipos en PLANTA (vista cenital) de cada equipo del F-301: geometría interior en trazo blueprint,
 * paramétrica en fracciones de w/h (coordenadas locales: 0,0 = esquina superior izquierda del equipo).
 * Fiel a las láminas de diseño (switchgear/ups/baterias/pdu/cdu + RPP). El trazo sigue la piel
 * (.mapa-dib / .mapa-dib-sec / .mapa-dib-txt en mapa.css); el ESTADO nunca va aquí: es el marco del equipo.
 * La franja inferior (~17 u) queda libre para la pastilla del rótulo.
 */
import type { ReactNode } from 'react';
import type { Dibujo } from '../../data/f301';

const LABEL_BAND = 17;

/** Breaker: cuadrado con X. */
const Brk = ({ cx, cy, s }: { cx: number; cy: number; s: number }) => (
  <g>
    <rect className="mapa-dib mapa-dib-fill" x={cx - s} y={cy - s} width={2 * s} height={2 * s} />
    <path className="mapa-dib" d={`M${cx - s} ${cy - s}L${cx + s} ${cy + s}M${cx + s} ${cy - s}L${cx - s} ${cy + s}`} />
  </g>
);

/** Ventilador axial: aro + 3 aspas + cubo. */
const Fan = ({ cx, cy, r }: { cx: number; cy: number; r: number }) => (
  <g>
    <circle className="mapa-dib mapa-dib-fill" cx={cx} cy={cy} r={r} />
    <circle className="mapa-dib-sec" cx={cx} cy={cy} r={r * 0.62} />
    {[0, 120, 240].map((a) => {
      const rad = (a * Math.PI) / 180;
      return <line key={a} className="mapa-dib-sec" x1={cx} y1={cy} x2={cx + (r - 1.5) * Math.cos(rad)} y2={cy + (r - 1.5) * Math.sin(rad)} />;
    })}
    <circle className="mapa-dib-hub" cx={cx} cy={cy} r={Math.max(1, r * 0.16)} />
  </g>
);

/** Bomba: círculo con voluta. */
const Pump = ({ cx, cy, r }: { cx: number; cy: number; r: number }) => {
  const k = r * 0.55;
  return (
    <g>
      <circle className="mapa-dib mapa-dib-fill" cx={cx} cy={cy} r={r} />
      <path className="mapa-dib-sec" d={`M${cx - k} ${cy} a${k} ${k} 0 1 1 ${k} ${k} a${k * 0.6} ${k * 0.6} 0 1 0 ${k * 0.6} ${-k * 0.6}`} />
    </g>
  );
};

/** Stub de tubería/cable: tramo corto con brida. */
const Stub = ({ x, y, l, dir }: { x: number; y: number; l: number; dir: 1 | -1 }) => (
  <g>
    <line className="mapa-dib" x1={x} y1={y} x2={x} y2={y + dir * l} />
    <line className="mapa-dib" x1={x - 2} y1={y + dir * l} x2={x + 2} y2={y + dir * l} />
  </g>
);

const Txt = ({ x, y, children, size }: { x: number; y: number; children: ReactNode; size?: number }) => (
  <text className="mapa-dib-txt" x={x} y={y} style={size ? { fontSize: size } : undefined}>{children}</text>
);

/** Hatch diagonal (45°) recortado a mano dentro de un rectángulo (sin <pattern> con id global). */
function hatch(x: number, y: number, w: number, h: number, step: number) {
  const segs: string[] = [];
  for (let c = step; c < w + h; c += step) {
    // recta x' + y' = c en coords locales, recortada a [0,w]×[0,h]
    const x1 = Math.max(0, c - h), y1 = c - x1;
    const x2 = Math.min(w, c), y2 = c - x2;
    segs.push(`M${x + x1} ${y + y1}L${x + x2} ${y + y2}`);
  }
  return segs.join('');
}

function Switchgear({ w, h }: { w: number; h: number }) {
  const T = h - LABEL_BAND;
  const band = 9;
  const secs: [string, number, number][] = [['MAIN', 0, 0.27], ['TIE', 0.27, 0.19], ['FDR-1', 0.46, 0.27], ['FDR-2', 0.73, 0.27]];
  const ix = 3, iw = w - 6;
  const cy = band + 3 + (T - band - 3) * 0.42;
  return (
    <g>
      <rect className="mapa-dib" x={ix} y={3} width={iw} height={band} />
      {[0, 1, 2].map((i) => <line key={i} className="mapa-dib-sec" x1={ix + 3} y1={5.2 + i * 2.3} x2={ix + iw - 3} y2={5.2 + i * 2.3} />)}
      {secs.map(([name, f, fw], i) => {
        const sx = ix + iw * f, sw = iw * fw, cx = sx + sw / 2;
        const s = Math.min(sw * 0.17, (T - band) * 0.2);
        return (
          <g key={name}>
            {i > 0 && <line className="mapa-dib" x1={sx} y1={3 + band} x2={sx} y2={T + 2} />}
            {name !== 'TIE' && [-4, 0, 4].map((k) => <Stub key={k} x={cx + k} y={3 + band} l={-6} dir={1} />)}
            <Brk cx={cx} cy={cy} s={s} />
            <Txt x={cx} y={T - 1}>{name}</Txt>
          </g>
        );
      })}
    </g>
  );
}

function Ups({ w, h }: { w: number; h: number }) {
  const T = h - LABEL_BAND;
  const mw = w * 0.58;
  const top = 14;
  const rowH = (T - top - 1) / 3;
  const fr = Math.min(w * 0.07, rowH * 0.75);
  return (
    <g>
      <rect className="mapa-dib" x={4} y={3} width={w - 8} height={9} />
      <Txt x={w / 2} y={9.6} size={5.5}>BYPASS</Txt>
      {[0, 1, 2].map((i) => (
        <g key={i}>
          <rect className="mapa-dib" x={4} y={top + i * rowH + 0.8} width={mw} height={rowH - 1.6} />
          <Txt x={4 + mw / 2} y={top + i * rowH + rowH / 2 + 2}>{`M-${i + 1}`}</Txt>
        </g>
      ))}
      <Fan cx={mw + (w - mw) * 0.32} cy={top + (T - top) * 0.28} r={fr} />
      <Fan cx={mw + (w - mw) * 0.32} cy={top + (T - top) * 0.76} r={fr} />
      <Brk cx={w - 11} cy={top + (T - top) / 2} s={4.5} />
      <Stub x={w * 0.08} y={T + 1} l={5} dir={1} />
      <Stub x={w * 0.14} y={T + 1} l={5} dir={1} />
      <Stub x={w * 0.86} y={T + 1} l={5} dir={1} />
      <Stub x={w * 0.92} y={T + 1} l={5} dir={1} />
      <Txt x={w * 0.11} y={h - 3} size={5}>AC IN</Txt>
      <Txt x={w * 0.89} y={h - 3} size={5}>AC OUT</Txt>
    </g>
  );
}

function Baterias({ w, h }: { w: number; h: number }) {
  const T = h - LABEL_BAND + 6; // las jarras pueden bajar hasta el borde de la pastilla
  const area = w - 34;
  const cw = area / 6, rh = (T - 4) / 2;
  const jw = cw * 0.76, jh = rh * 0.8;
  const jars: { x: number; y: number }[] = [];
  for (let r = 0; r < 2; r++) for (let c = 0; c < 6; c++) jars.push({ x: 5 + c * cw, y: 4 + r * rh });
  // Serie en serpiente: fila 1 de izq. a der. (+ a la izq., − a la der.), baja por el extremo derecho y
  // la fila 2 regresa de der. a izq. (polaridad invertida). Los puentes van por los huecos, nunca sobre una jarra.
  const my = (j: { y: number }) => j.y + jh / 2;
  const pts: [number, number][] = [];
  for (let c = 0; c < 6; c++) { const j = jars[c]!; pts.push([j.x + 2, my(j)], [j.x + jw - 2, my(j)]); }
  for (let c = 5; c >= 0; c--) { const j = jars[6 + c]!; pts.push([j.x + jw - 2, my(j)], [j.x + 2, my(j)]); }
  // Solo los puentes entre terminales (pares 1-2, 3-4, …), no el tramo interior de cada jarra.
  const snakeD = pts.slice(1, -1).reduce((d, p, i) => d + (i % 2 === 0 ? `M${p[0]} ${p[1]}` : `L${p[0]} ${p[1]}`), '');
  const term = (x: number, y: number, plus: boolean, k: string) => (
    <g key={k}>
      <circle className="mapa-dib mapa-dib-fill" cx={x} cy={y} r={1.3} />
      <path className="mapa-dib-sec" d={plus ? `M${x - 1.4} ${y - 3.4}h2.8M${x} ${y - 4.8}v2.8` : `M${x - 1.4} ${y - 3.4}h2.8`} />
    </g>
  );
  const bx = w - 16, by = (T - 4) / 2 - 2;
  return (
    <g>
      <rect className="mapa-dib-sec" x={2.5} y={2.5} width={w - 5} height={T - 1} />
      {jars.map((j, i) => {
        const fila2 = i >= 6;
        return (
          <g key={i}>
            <rect className="mapa-dib mapa-dib-fill" x={j.x} y={j.y} width={jw} height={jh} />
            <circle className="mapa-dib-sec" cx={j.x + jw / 2} cy={my(j)} r={Math.min(jw, jh) * 0.18} />
            {term(j.x + 2, my(j), !fila2, `a${i}`)}
            {term(j.x + jw - 2, my(j), fila2, `b${i}`)}
          </g>
        );
      })}
      <path className="mapa-dib-snake" d={snakeD} />
      <line className="mapa-dib-sec" x1={jars[5]!.x + jw - 2} y1={(my(jars[5]!) + my(jars[11]!)) / 2} x2={bx - 5} y2={by + 6} />
      <Brk cx={bx} cy={by + 6} s={5} />
      <Txt x={bx} y={by + 17} size={4.6}>BRKR</Txt>
      <Txt x={bx} y={by + 22.5} size={4.6}>STRING</Txt>
    </g>
  );
}

function Pdu({ w, h }: { w: number; h: number }) {
  const T = h - LABEL_BAND;
  const pw = w * 0.62;
  const panW = (pw - 6) / 2;
  const tx = pw + 1, tw = w - tx - 3;
  const r = Math.min(tw * 0.34, (T - 10) * 0.18);
  const rows = 8;
  const top = 18, rowH = (T - top) / rows;
  return (
    <g>
      {[0, 1].map((p) => {
        const px = 3 + p * (panW + 1.5);
        return (
          <g key={p}>
            <rect className="mapa-dib" x={px} y={3} width={panW} height={6} />
            <line className="mapa-dib-sec" x1={px} y1={6} x2={px + panW} y2={6} />
            <Txt x={px + panW / 2} y={15} size={4.8}>{`PNL ${p === 0 ? 'A' : 'B'}`}</Txt>
            {Array.from({ length: rows }, (_, i) =>
              [0, 1].map((c) => {
                const cx = px + 1 + c * (panW / 2);
                const cy = top + i * rowH;
                return (
                  <g key={`${i}-${c}`}>
                    <rect className="mapa-dib-sec" x={cx} y={cy} width={panW / 2 - 2} height={rowH * 0.62} />
                    <line className="mapa-dib-sec" x1={cx + (panW / 2 - 2) / 2} y1={cy + 0.6} x2={cx + (panW / 2 - 2) / 2} y2={cy + rowH * 0.62 - 0.6} />
                  </g>
                );
              }),
            )}
          </g>
        );
      })}
      <rect className="mapa-dib-sec" x={tx} y={3} width={tw} height={T - 1} />
      <path className="mapa-dib-hatch" d={hatch(tx, 3, tw, T - 1, 4)} />
      <circle className="mapa-dib mapa-dib-fill" cx={tx + tw / 2} cy={T * 0.42} r={r} />
      <circle className="mapa-dib mapa-dib-fill" cx={tx + tw / 2} cy={T * 0.42 + r * 1.35} r={r} />
      <Txt x={tx + tw / 2} y={T - 1} size={4.8}>XFMR</Txt>
    </g>
  );
}

function Cdu({ w, h }: { w: number; h: number }) {
  const T = h - LABEL_BAND;
  const fr = Math.min(w * 0.2, T * 0.12);
  const fy = 12 + fr;
  const hy = fy + fr + 5, hh = T * 0.2, hx = w * 0.14, hw = w * 0.72;
  const by = hy + hh + 15;
  const br = Math.min(w * 0.15, (T - by) * 0.85);
  return (
    <g>
      {[0.15, 0.38, 0.62, 0.85].map((f, i) => (
        <g key={f}>
          <Stub x={w * f} y={10} l={-7} dir={1} />
          {i % 2 === 0 && <path className="mapa-dib" d={`M${w * f - 2} ${4}L${w * f + 2} ${8}M${w * f + 2} ${4}L${w * f - 2} ${8}`} />}
        </g>
      ))}
      <Fan cx={w * 0.28} cy={fy} r={fr} />
      <Fan cx={w * 0.72} cy={fy} r={fr} />
      <rect className="mapa-dib" x={hx} y={hy} width={hw} height={hh} />
      <path className="mapa-dib-sec" d={`M${hx} ${hy}L${hx + hw} ${hy + hh}M${hx + hw} ${hy}L${hx} ${hy + hh}`} />
      <Txt x={w / 2} y={hy + hh + 7} size={5}>HX PLACAS</Txt>
      <Pump cx={w / 2} cy={Math.min(by + br * 0.4, T - br)} r={br} />
    </g>
  );
}

function Rpp({ w, h }: { w: number; h: number }) {
  const T = h - LABEL_BAND;
  const cy = 3 + (T - 3) / 2;
  const R = Math.min(w * 0.06, (T - 6) * 0.44);
  return (
    <g>
      <rect className="mapa-dib-sec" x={4} y={3} width={w - 8} height={T - 1} />
      {[0.12, 0.25, 0.38].map((f) => (
        <g key={f}>
          <circle className="mapa-dib mapa-dib-fill" cx={w * f} cy={cy} r={R} />
          <circle className="mapa-dib-sec" cx={w * f} cy={cy} r={R * 0.6} />
        </g>
      ))}
      {[0, 1].map((r) => [0.52, 0.6, 0.68].map((f) => (
        <circle key={`${r}-${f}`} className="mapa-dib mapa-dib-fill" cx={w * f} cy={cy + (r === 0 ? -1 : 1) * R * 0.55} r={Math.max(2.2, R * 0.32)} />
      )))}
      <rect className="mapa-dib mapa-dib-fill" x={w * 0.78} y={cy - R * 0.9} width={w * 0.16} height={R * 1.8} />
      <rect className="mapa-dib-sec" x={w * 0.86 - 2.5} y={cy - R * 0.5} width={5} height={R} />
    </g>
  );
}

function Bombas({ w, h }: { w: number; h: number }) {
  const T = h - LABEL_BAND;
  const cy = 3 + (T - 3) / 2;
  const r = Math.min(w * 0.1, (T - 6) * 0.36);
  const xs = [w * 0.32, w * 0.68];
  const pipe = (x1: number, x2: number, y: number) => (
    <g>
      <line className="mapa-dib-sec" x1={x1} y1={y - 2} x2={x2} y2={y - 2} />
      <line className="mapa-dib-sec" x1={x1} y1={y + 2} x2={x2} y2={y + 2} />
    </g>
  );
  return (
    <g>
      {pipe(4, xs[0]! - r, cy)}
      {pipe(xs[0]! + r, xs[1]! - r, cy)}
      {pipe(xs[1]! + r, w - 4, cy)}
      {xs.map((x) => (
        <g key={x}>
          <line className="mapa-dib-sec" x1={x - 2} y1={cy - r} x2={x - 2} y2={4} />
          <line className="mapa-dib-sec" x1={x + 2} y1={cy - r} x2={x + 2} y2={4} />
          <Pump cx={x} cy={cy} r={r} />
        </g>
      ))}
      <Txt x={w * 0.13} y={cy - 5} size={5}>SUM.</Txt>
      <Txt x={w * 0.87} y={cy - 5} size={5}>RET.</Txt>
    </g>
  );
}

function Tablero({ w, h }: { w: number; h: number }) {
  const T = h - LABEL_BAND;
  const px = w * 0.3, pw = w * 0.4;
  const rows = 7;
  const top = 13, rowH = (T - top) / rows;
  return (
    <g>
      <rect className="mapa-dib" x={px} y={3} width={pw} height={T - 1} />
      <Brk cx={px + pw / 2} cy={8} s={3.2} />
      {Array.from({ length: rows }, (_, i) => [0, 1].map((c) => {
        const x = px + 3 + c * (pw / 2);
        const y = top + i * rowH;
        return (
          <g key={`${i}-${c}`}>
            <rect className="mapa-dib-sec" x={x} y={y} width={pw / 2 - 6} height={rowH * 0.6} />
            <line className="mapa-dib-sec" x1={x + 3} y1={y + rowH * 0.3} x2={x + pw / 2 - 9} y2={y + rowH * 0.3} />
          </g>
        );
      }))}
      <Txt x={w * 0.15} y={T * 0.55} size={5}>BOMBAS</Txt>
      <Txt x={w * 0.85} y={T * 0.55} size={5}>VENT.</Txt>
      <line className="mapa-dib-sec" x1={w * 0.15 + 12} y1={T * 0.55 - 2} x2={px} y2={T * 0.55 - 2} strokeDasharray="2 1.5" />
      <line className="mapa-dib-sec" x1={px + pw} y1={T * 0.55 - 2} x2={w * 0.85 - 10} y2={T * 0.55 - 2} strokeDasharray="2 1.5" />
    </g>
  );
}

const POR_TIPO: Record<Dibujo, (p: { w: number; h: number }) => ReactNode> = {
  swgr: Switchgear, ups: Ups, bat: Baterias, pdu: Pdu, cdu: Cdu, rpp: Rpp, bombas: Bombas, tablero: Tablero,
};

export function EquipoDibujo({ dibujo, w, h }: { dibujo: Dibujo; w: number; h: number }) {
  const D = POR_TIPO[dibujo];
  return <g className="mapa-dibujo" pointerEvents="none" aria-hidden="true">{D({ w, h })}</g>;
}
