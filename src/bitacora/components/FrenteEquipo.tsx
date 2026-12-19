/**
 * VISTA DE FRENTE 2D propia de cada equipo del F-301 (Switchgear, UPS, Baterías, PDU, CDU), con el mismo
 * patrón del frente del RPP (FrenteRpp.tsx): cada elemento marcable de su checklist (src/data/frentes-f301.ts)
 * está dibujado en su sitio y se marca listo con un toque — en el dibujo, en su círculo o en su renglón
 * (mismo toggle). Se puede marcar FUERA DE ORDEN; el anillo amarillo señala el primer pendiente.
 * Corrida propia por equipo (`frente-<equipo>`) + marcas append-only, offline por el outbox existente.
 * Colores físicos reales (fases A marrón / B naranja / C amarillo, agua, DC) iguales en las 3 pieles;
 * gabinete y trazos siguen la piel (--bp-*), estados (--st-*). Equipos FICTICIOS.
 */
import { useState, type ReactNode } from 'react';
import { chipCable, COLOR_CONDUCTOR } from '../../data/cables-f301';
import { EQUIPO_POR_KEY, type TipoFrente } from '../../data/f301';
import { checklistDe, gruposDe, JARRAS_POR_STRING, nombreDe, seqKeyDe, TONO_FRENTE, type ItemFrente } from '../../data/frentes-f301';
import { cableProgress, problemasPorCable, subtotalesPorGrupo, type CableProgreso } from '../core/cables';
import { hora } from '../core/compact';
import { latestRunDe } from '../core/sequence';
import { equipmentStatus, type Color } from '../core/status';
import type { EntryRow } from '../shared/protocol';
import { useFb } from '../store';

type BadgeEstado = 'listo' | 'siguiente' | 'pendiente' | 'problema';

const COND: Record<string, string> = COLOR_CONDUCTOR;
const FASES = [COLOR_CONDUCTOR.marron, COLOR_CONDUCTOR.naranja, COLOR_CONDUCTOR.amarillo] as const;
const TONO: Record<string, string> = { ...TONO_FRENTE, verde: COLOR_CONDUCTOR.verde };
const st = (c: Color, k: 'stroke' | 'fill') => `var(--st-${c}-${k})`;
const LINE = 'var(--bp-line-sec)';
const WALL = 'var(--bp-wall)';
const TXT = 'var(--bp-text)';
const MUTED = 'var(--bp-text-muted)';
const trazo = (listo: boolean) => (listo ? st('verde', 'stroke') : WALL);

/* ══════════════════════════════════════════════════════════════════════════════
   Primitivas de dibujo
   ══════════════════════════════════════════════════════════════════════════════ */

function Badge({ x, y, r = 9.5, estado, label }: { x: number; y: number; r?: number; estado: BadgeEstado; label: string }) {
  if (estado === 'listo') {
    return (
      <g className="fb-frente-badge">
        <circle cx={x} cy={y} r={r} fill="var(--bp-surface)" />
        <circle cx={x} cy={y} r={r} fill={st('verde', 'fill')} stroke={st('verde', 'stroke')} strokeWidth={2.2} />
        <path d={`M${x - r * 0.46} ${y + 0.3}l${r * 0.32} ${r * 0.34}l${r * 0.6} ${-r * 0.7}`} fill="none" stroke={st('verde', 'stroke')} strokeWidth={2.3} strokeLinecap="round" strokeLinejoin="round" />
      </g>
    );
  }
  if (estado === 'problema') {
    return (
      <g className="fb-frente-badge">
        <circle cx={x} cy={y} r={r} fill="var(--bp-surface)" />
        <circle cx={x} cy={y} r={r} fill={st('rojo', 'fill')} stroke={st('rojo', 'stroke')} strokeWidth={2.4} />
        <path d={`M${x} ${y - r * 0.62}L${x + r * 0.62} ${y + r * 0.45}H${x - r * 0.62}Z`} fill={st('rojo', 'stroke')} />
        <text x={x} y={y + r * 0.32} textAnchor="middle" fontSize={r * 0.82} fontWeight={900} fill="var(--bp-surface)">!</text>
      </g>
    );
  }
  const sig = estado === 'siguiente';
  return (
    <g className="fb-frente-badge">
      {sig && <circle cx={x} cy={y} r={r + 3.2} fill="none" stroke={st('amarillo', 'stroke')} strokeWidth={3.6} />}
      <circle cx={x} cy={y} r={r} fill="var(--bp-surface)" stroke={sig ? st('amarillo', 'stroke') : st('gris', 'stroke')} strokeWidth={sig ? 2.2 : 1.6} strokeDasharray={sig ? undefined : '3 2.4'} />
      {sig && <circle cx={x} cy={y} r={r - 1} fill={st('amarillo', 'fill')} />}
      <text x={x} y={y + 3.2} textAnchor="middle" fontSize={label.length > 1 ? 8.4 : 9.2} fontWeight={800} fill={sig ? TXT : MUTED}>{label}</text>
    </g>
  );
}

/** Conductor/tubería gruesa: zona de toque ancha + borde oscuro + color real. `halo` = contorno claro (para el negro DC). */
function Conductor({ d, color, w = 4.6, dash, halo }: { d: string; color: string; w?: number; dash?: string; halo?: boolean }) {
  return (
    <>
      <path d={d} fill="none" stroke="transparent" strokeWidth={14} />
      {halo && <path d={d} fill="none" stroke={LINE} strokeWidth={w + 4.2} strokeLinecap="round" strokeLinejoin="round" />}
      <path d={d} fill="none" stroke="rgba(0,0,0,0.45)" strokeWidth={w + 2.4} strokeLinecap="round" strokeLinejoin="round" strokeDasharray={dash} />
      <path d={d} fill="none" stroke={color} strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" strokeDasharray={dash} />
    </>
  );
}

/** Tres conductores de fase (A marrón, B naranja, C amarillo) por trayectorias dadas. */
const Fases = ({ ds, w }: { ds: [string, string, string]; w?: number }) => (
  <>{ds.map((d, i) => <Conductor key={i} d={d} color={FASES[i]!} w={w} />)}</>
);

/** Interruptor (breaker) de frente: cuerpo + ventana ON/OFF + palanca. Listo = ON con trazo verde. */
function Breaker({ x, y, w, h, listo, rotulo }: { x: number; y: number; w: number; h: number; listo: boolean; rotulo?: string }) {
  const cx = x + w / 2;
  const sh = Math.min(26, h * 0.46), sy = y + (rotulo ? h * 0.3 : h * 0.22);
  return (
    <g>
      <rect x={x} y={y} width={w} height={h} rx={2} fill="var(--bp-bg)" stroke={trazo(listo)} strokeWidth={listo ? 2.2 : 1.4} />
      <rect x={x + 3} y={y + 3} width={w - 6} height={h - 6} rx={1.5} fill="none" stroke={LINE} strokeWidth={0.7} />
      {rotulo && <text x={cx} y={y + 11} textAnchor="middle" fontSize={6} fontWeight={800} fill={TXT}>{rotulo}</text>}
      <rect x={cx - 6} y={sy} width={12} height={sh} rx={1.5} fill="none" stroke={LINE} strokeWidth={1.1} />
      <rect x={cx - 3.6} y={listo ? sy + 2 : sy + sh / 2} width={7.2} height={sh / 2 - 2} rx={1} fill={listo ? st('verde', 'stroke') : LINE} />
      <text x={cx} y={sy + sh + 9} textAnchor="middle" fontSize={6} fontWeight={800} fill={listo ? st('verde', 'stroke') : MUTED}>{listo ? 'ON' : 'OFF'}</text>
    </g>
  );
}

/** Ventilador axial: aro + aspas + cubo (decorativo). */
function Fan({ cx, cy, r }: { cx: number; cy: number; r: number }) {
  return (
    <g>
      <circle cx={cx} cy={cy} r={r} fill="var(--bp-bg)" stroke={WALL} strokeWidth={1.3} />
      <circle cx={cx} cy={cy} r={r * 0.8} fill="none" stroke={LINE} strokeWidth={0.7} strokeDasharray="2 2" />
      {[0, 72, 144, 216, 288].map((a) => {
        const t = (a * Math.PI) / 180, t2 = ((a + 38) * Math.PI) / 180;
        const r1 = r * 0.22, r2 = r * 0.78;
        return (
          <path key={a} fill="none" stroke={LINE} strokeWidth={1.1}
            d={`M${cx + r1 * Math.cos(t)} ${cy + r1 * Math.sin(t)}Q${cx + r2 * Math.cos(t)} ${cy + r2 * Math.sin(t)} ${cx + r2 * Math.cos(t2)} ${cy + r2 * Math.sin(t2)}`} />
        );
      })}
      <circle cx={cx} cy={cy} r={r * 0.2} fill={LINE} />
    </g>
  );
}

/** Bomba centrífuga: carcasa con voluta + boquilla de descarga + motor acoplado a la derecha. */
function Bomba({ cx, cy, r, listo }: { cx: number; cy: number; r: number; listo: boolean }) {
  const k = r * 0.5;
  return (
    <g>
      <rect x={cx + r - 2} y={cy - 11} width={22} height={22} rx={2} fill="var(--bp-bg)" stroke={trazo(listo)} strokeWidth={listo ? 1.8 : 1.2} />
      {[0, 1, 2, 3].map((i) => <line key={i} x1={cx + r + 2 + i * 5} y1={cy - 8} x2={cx + r + 2 + i * 5} y2={cy + 8} stroke={LINE} strokeWidth={0.8} />)}
      <circle cx={cx} cy={cy} r={r} fill="var(--bp-bg)" stroke={trazo(listo)} strokeWidth={listo ? 2.2 : 1.4} />
      <path d={`M${cx - k} ${cy}a${k} ${k} 0 1 1 ${k} ${k}a${k * 0.6} ${k * 0.6} 0 1 0 ${k * 0.6} ${-k * 0.6}`} fill="none" stroke={LINE} strokeWidth={1.2} />
      <circle cx={cx} cy={cy} r={2.4} fill={LINE} />
      <rect x={cx - 6} y={cy - r - 7} width={12} height={8} fill="var(--bp-bg)" stroke={WALL} strokeWidth={1.1} />
    </g>
  );
}

/** Válvula de mariposa/compuerta: rombo (dos triángulos) + vástago + volante. */
function Valvula({ x, y, listo }: { x: number; y: number; listo: boolean }) {
  const c = trazo(listo);
  return (
    <g>
      <path d={`M${x - 7} ${y - 6}L${x + 7} ${y + 6}V${y - 6}L${x - 7} ${y + 6}Z`} fill="var(--bp-surface)" stroke={c} strokeWidth={1.4} strokeLinejoin="round" />
      <line x1={x} y1={y} x2={x} y2={y - 12} stroke={c} strokeWidth={1.4} />
      <circle cx={x} cy={y - 16} r={5} fill="none" stroke={c} strokeWidth={1.4} />
      <path d={`M${x - 5} ${y - 16}H${x + 5}M${x} ${y - 21}V${y - 11}`} stroke={c} strokeWidth={0.8} />
    </g>
  );
}

const T = ({ x, y, s = 7, w = 800, c = TXT, a = 'middle', children }: { x: number; y: number; s?: number; w?: number; c?: string; a?: 'start' | 'middle' | 'end'; children: ReactNode }) => (
  <text x={x} y={y} textAnchor={a} fontSize={s} fontWeight={w} fill={c}>{children}</text>
);

/* ══════════════════════════════════════════════════════════════════════════════
   Planos por tipo de equipo
   ══════════════════════════════════════════════════════════════════════════════ */

interface Geo { item: ItemFrente; visual: ReactNode; badge: { x: number; y: number } }
interface Plano {
  w: number; h: number;
  gab: { x: number; y: number; w: number; h: number };
  /** Rótulos fuera del gabinete (arriba). */
  arriba: ReactNode;
  /** Dibujo fijo del gabinete (debajo de los elementos marcables). */
  fondo: ReactNode;
  /** Rótulos encima de los elementos (sin capturar toques). */
  encima?: ReactNode;
  geo: Geo[];
  pie: { x: number; y: number; a: 'start' | 'end' };
}

type Add = (codigo: string, visual: (listo: boolean) => ReactNode, badge: { x: number; y: number }) => void;

function colector(items: ItemFrente[], p: CableProgreso): { geo: Geo[]; add: Add } {
  const by = new Map(items.map((c) => [c.codigo, c]));
  const geo: Geo[] = [];
  const add: Add = (codigo, visual, badge) => {
    const item = by.get(codigo);
    if (item) geo.push({ item, visual: visual(p.porOrden.has(item.orden)), badge });
  };
  return { geo, add };
}

/* ── SWITCHGEAR: lineup de 4 cubículos FDR-1 · MAIN · TIE · FDR-2, bus 3Ø arriba ── */
function planoSwgr(items: ItemFrente[], p: CableProgreso, corto: string): Plano {
  const { geo, add } = colector(items, p);
  const GX = 14, GY = 40, GW = 332, GH = 364, CW = GW / 4;
  const BUS = [60, 68, 76];
  const BRK = { y: 118, h: 74 };
  const PLACA = 364;
  const cubs = [
    { nom: 'FDR-1', suf: 'F1', abajo: 'A UPS' },
    { nom: 'MAIN', suf: 'MAIN', abajo: 'ACOMETIDA' },
    { nom: 'TIE', suf: 'TIE', abajo: 'ENLACE' },
    { nom: 'FDR-2', suf: 'F2', abajo: 'A UPS' },
  ];
  const fondo = (
    <g>
      {/* Compartimiento del bus principal */}
      <rect x={GX} y={GY} width={GW} height={46} fill="none" stroke={WALL} strokeWidth={1.2} />
      <T x={GX + 6} y={GY + 11} s={6.5} c={MUTED} a="start">BUS PRINCIPAL 3Ø</T>
      {BUS.map((y, i) => <line key={y} x1={GX + 6} y1={y} x2={GX + GW - 6} y2={y} stroke={FASES[i]} strokeWidth={3.6} strokeLinecap="round" />)}
      {/* Separaciones de cubículo + placa inferior de entrada de cables */}
      {[1, 2, 3].map((i) => <line key={i} x1={GX + i * CW} y1={GY + 46} x2={GX + i * CW} y2={PLACA + 20} stroke={WALL} strokeWidth={1.2} />)}
      <line x1={GX} y1={PLACA + 20} x2={GX + GW} y2={PLACA + 20} stroke={WALL} strokeWidth={1} />
      <line x1={GX} y1={PLACA} x2={GX + GW} y2={PLACA} stroke={WALL} strokeWidth={1.4} />
      {cubs.map((c, i) => {
        const cx = GX + i * CW + CW / 2;
        return (
          <g key={c.nom}>
            {/* Stabs del bus al lado línea del breaker */}
            {[-14, -4, 6].map((dx, j) => (
              <g key={dx}>
                <circle cx={cx + dx} cy={BUS[j]} r={2.2} fill={WALL} />
                <line x1={cx + dx} y1={BUS[j]! + 2} x2={cx + dx} y2={BRK.y} stroke={LINE} strokeWidth={1.6} />
              </g>
            ))}
            {/* Placa de nombre del cubículo */}
            <rect x={cx - 25} y={GY + 50} width={50} height={14} rx={2} fill="var(--bp-surface)" stroke={LINE} strokeWidth={0.9} />
            <T x={cx} y={GY + 60.5} s={8}>{c.nom}</T>
            {[-14, -4, 6].map((dx) => <circle key={dx} cx={cx + dx} cy={BRK.y + BRK.h + 3} r={2.2} fill={WALL} />)}
            <T x={cx} y={PLACA + 14} s={6.5} c={MUTED}>{c.abajo}</T>
          </g>
        );
      })}
    </g>
  );
  cubs.forEach((c, i) => {
    const cx = GX + i * CW + CW / 2;
    add(`AL-${c.suf}`, () => (
      <Fases ds={[-14, -4, 6].map((dx) => `M${cx + dx} ${BRK.y + BRK.h + 4}V${PLACA + 3}`) as [string, string, string]} />
    ), { x: cx + 28, y: 292 });
    add(`BR-${c.suf}`, (listo) => (
      <Breaker x={cx - 26} y={BRK.y} w={44} h={BRK.h} listo={listo} rotulo={c.nom === 'MAIN' || c.nom === 'TIE' ? c.nom : 'FDR'} />
    ), { x: cx + 29, y: BRK.y + 12 });
  });
  return {
    w: 360, h: 416, gab: { x: GX, y: GY, w: GW, h: GH }, fondo, geo,
    arriba: (<><T x={180} y={16} s={7.5} c={MUTED}>LINEUP · FDR-1 · MAIN · TIE · FDR-2</T><T x={180} y={29} s={6.5} w={700} c={MUTED}>{corto} · BUS 3Ø ARRIBA · CABLES POR ABAJO</T></>),
    pie: { x: GX + 6, y: GY + GH - 6, a: 'start' },
  };
}

/* ── UPS: ventiladores, 3 módulos de potencia, columna de bypass, bornes de entrada/salida y tierra ── */
function planoUps(items: ItemFrente[], p: CableProgreso): Plano {
  const { geo, add } = colector(items, p);
  const GX = 30, GY = 40, GW = 300, GH = 432;
  const MOD_Y = [116, 170, 224];
  const IN = 88, OUT = 186, BORNE_Y = 304, PLACA = 444;
  const BAR = { x: 312, y: 300, w: 6, h: 112 };
  const fondo = (
    <g>
      {/* Ventilación superior */}
      <rect x={44} y={50} width={174} height={56} fill="none" stroke={LINE} strokeWidth={1} />
      <Fan cx={98} cy={78} r={22} />
      <Fan cx={164} cy={78} r={22} />
      {/* Pantalla de control */}
      <rect x={232} y={52} width={86} height={52} rx={2} fill="var(--bp-bg)" stroke={WALL} strokeWidth={1.2} />
      <rect x={240} y={59} width={70} height={24} fill="none" stroke={LINE} strokeWidth={0.9} />
      <path d="M244 76l8-8 7 5 9-9 8 6 10-4 10 6" fill="none" stroke={LINE} strokeWidth={0.9} />
      {[248, 262, 276, 290, 304].map((x) => <circle key={x} cx={x} cy={93} r={2.4} fill="none" stroke={LINE} strokeWidth={0.9} />)}
      {/* Columna de bypass */}
      <line x1={226} y1={112} x2={226} y2={276} stroke={WALL} strokeWidth={1.1} />
      <T x={273} y={126}>BYPASS</T>
      {/* Zona de bornes */}
      <line x1={GX} y1={282} x2={GX + GW} y2={282} stroke={WALL} strokeWidth={1.2} />
      <T x={IN} y={297} s={7}>ENTRADA</T>
      <T x={OUT} y={297} s={7}>SALIDA</T>
      {[IN, OUT].map((cx) => (
        <g key={cx}>
          <rect x={cx - 36} y={BORNE_Y} width={72} height={16} fill="var(--bp-bg)" stroke={WALL} strokeWidth={1.2} />
          {[-18, 0, 18].map((dx, i) => <rect key={dx} x={cx + dx - 5} y={BORNE_Y + 3} width={10} height={10} fill={FASES[i]} opacity={0.85} />)}
        </g>
      ))}
      <rect x={BAR.x} y={BAR.y} width={BAR.w} height={BAR.h} fill="none" stroke={COND.verde} strokeWidth={1.6} />
      {[0, 1, 2, 3, 4].map((i) => <circle key={i} cx={BAR.x + 3} cy={BAR.y + 12 + i * 22} r={1.4} fill={COND.verde} />)}
      <T x={GX + GW - 4} y={BAR.y - 6} s={6.5} a="end">TIERRA</T>
      <line x1={GX} y1={PLACA} x2={GX + GW} y2={PLACA} stroke={WALL} strokeWidth={1.3} />
      {[IN, OUT].flatMap((cx) => [-18, 0, 18].map((dx) => (
        <rect key={`${cx}${dx}`} x={cx + dx - 5} y={PLACA - 2} width={10} height={6} rx={1} fill="var(--bp-surface)" stroke={WALL} strokeWidth={1} />
      )))}
      <T x={(IN + OUT) / 2} y={PLACA + 11} s={6} w={700} c={MUTED}>PRENSAESTOPAS · CABLES POR ABAJO</T>
    </g>
  );
  add('GND', () => (
    <g>
      <Conductor d={`M262 432C262 392,286 ${BAR.y + 84},${BAR.x} ${BAR.y + 84}`} color={COND.verde!} w={3.6} />
      <circle cx={262} cy={433} r={3.4} fill="var(--bp-surface)" stroke={WALL} strokeWidth={1.2} />
    </g>
  ), { x: 290, y: 430 });
  add('IN', () => <Fases ds={[-18, 0, 18].map((dx) => `M${IN + dx} ${BORNE_Y + 17}V${PLACA}`) as [string, string, string]} />, { x: 50, y: 384 });
  add('OUT', () => <Fases ds={[-18, 0, 18].map((dx) => `M${OUT + dx} ${BORNE_Y + 17}V${PLACA}`) as [string, string, string]} />, { x: 224, y: 384 });
  add('BYP-E', (listo) => (
    <g>
      <rect x={234} y={134} width={80} height={64} rx={2} fill="var(--bp-bg)" stroke={trazo(listo)} strokeWidth={listo ? 2.2 : 1.3} />
      {/* SCR antiparalelo (switch estático) */}
      <path d="M252 146V160L266 153ZM266 166V180L252 173Z" fill="none" stroke={LINE} strokeWidth={1.3} strokeLinejoin="round" />
      <path d="M266 146V160M252 166V180M246 153V173M246 153H252M246 173H252M272 153V173M266 153H272M266 173H272M238 163H246M272 163H282" fill="none" stroke={LINE} strokeWidth={1.3} />
      <T x={262} y={192} s={6}>ESTÁTICO</T>
    </g>
  ), { x: 302, y: 148 });
  add('BYP-M', (listo) => (
    <g>
      <rect x={234} y={208} width={80} height={64} rx={2} fill="var(--bp-bg)" stroke={trazo(listo)} strokeWidth={listo ? 2.2 : 1.3} />
      <circle cx={262} cy={234} r={13} fill="none" stroke={LINE} strokeWidth={1.3} />
      <rect x={258.5} y={221} width={7} height={26} rx={2} fill={listo ? st('verde', 'stroke') : LINE} transform={`rotate(${listo ? 0 : -50} 262 234)`} />
      <T x={274} y={266} s={6}>MANTENIMIENTO</T>
    </g>
  ), { x: 302, y: 222 });
  MOD_Y.forEach((y, i) => add(`M-${i + 1}`, (listo) => (
    <g>
      <rect x={50} y={y} width={162} height={46} rx={2} fill="var(--bp-bg)" stroke={trazo(listo)} strokeWidth={listo ? 2.2 : 1.3} />
      <rect x={56} y={y + 8} width={8} height={30} rx={2} fill="none" stroke={WALL} strokeWidth={1.2} />
      <T x={72} y={y + 18} s={6} w={700} c={MUTED} a="start">MÓDULO DE POTENCIA</T>
      <T x={72} y={y + 33} s={10} a="start">{`M-${i + 1}`}</T>
      {[0, 1, 2, 3, 4, 5].map((k) => <line key={k} x1={110 + k * 9} y1={y + 26} x2={110 + k * 9} y2={y + 38} stroke={LINE} strokeWidth={1} />)}
      <circle cx={174} cy={y + 23} r={4.2} fill={listo ? st('verde', 'stroke') : 'none'} stroke={listo ? st('verde', 'stroke') : LINE} strokeWidth={1.2} />
    </g>
  ), { x: 197, y: y + 23 }));
  return {
    w: 360, h: 484, gab: { x: GX, y: GY, w: GW, h: GH }, fondo, geo,
    arriba: (<><T x={180} y={16} s={7.5} c={MUTED}>UPS · 3 MÓDULOS DE POTENCIA + BYPASS</T><T x={180} y={29} s={6.5} w={700} c={MUTED}>ENTRADA Y SALIDA POR ABAJO · TIERRA A BARRA LATERAL</T></>),
    pie: { x: GX + 6, y: 466, a: 'start' },
  };
}

/* ── BATERÍAS: rack abierto de 2 niveles con 12 jarras en snake + caja del breaker del string ── */
function planoBat(items: ItemFrente[], p: CableProgreso): Plano {
  const { geo, add } = colector(items, p);
  const GX = 16, GY = 40, GW = 328, GH = 318;
  const JW = 30, PASO = 36, X0 = 50;
  const TOP = 80, BOT = 204, JH = 68;
  const porNivel = JARRAS_POR_STRING / 2;
  const colX = (c: number) => X0 + c * PASO;
  // Jarra n (1..12) → posición; arriba 1..6 izq→der, abajo 7..12 der→izq (snake). Arriba + a la izq.; abajo + a la der.
  const jarra = (n: number) => {
    const arriba = n <= porNivel;
    const col = arriba ? n - 1 : JARRAS_POR_STRING - n;
    const x = colX(col);
    const y = arriba ? TOP : BOT;
    return { x, y, pos: { x: arriba ? x + 7 : x + 23, y: y - 6 }, neg: { x: arriba ? x + 23 : x + 7, y: y - 6 } };
  };
  const BOX = { x: 288, y: 120, w: 50, h: 162 };
  const TERM = { neg: 304, pos: 326, y: 266 };
  const fondo = (
    <g>
      {/* Postes y charolas del rack */}
      <line x1={44} y1={GY + 8} x2={44} y2={292} stroke={LINE} strokeWidth={3} />
      <line x1={266} y1={GY + 8} x2={266} y2={292} stroke={LINE} strokeWidth={3} />
      <rect x={42} y={TOP + JH + 2} width={226} height={6} fill="none" stroke={WALL} strokeWidth={1.2} />
      <rect x={42} y={BOT + JH + 2} width={226} height={6} fill="none" stroke={WALL} strokeWidth={1.2} />
      {Array.from({ length: JARRAS_POR_STRING }, (_, i) => {
        const j = jarra(i + 1);
        return (
          <g key={i}>
            <rect x={j.x} y={j.y} width={JW} height={JH} rx={3} fill="var(--bp-bg)" stroke={WALL} strokeWidth={1.3} />
            <line x1={j.x + 3} y1={j.y + 16} x2={j.x + JW - 3} y2={j.y + 16} stroke={LINE} strokeWidth={0.8} />
            <circle cx={j.x + JW / 2} cy={j.y + 8} r={2.4} fill="none" stroke={LINE} strokeWidth={0.9} />
            <rect x={j.pos.x - 3} y={j.pos.y} width={6} height={6} fill={TONO.dcPositivo} />
            <rect x={j.neg.x - 3} y={j.neg.y} width={6} height={6} fill="var(--bp-surface)" stroke={WALL} strokeWidth={1} />
            <T x={j.pos.x} y={j.y + 13} s={7} c={TONO.dcPositivo}>+</T>
            <T x={j.neg.x} y={j.y + 13} s={8} c={TXT}>−</T>
            <T x={j.x + JW / 2} y={j.y + 42} s={8}>{`J${i + 1}`}</T>
            <T x={j.x + JW / 2} y={j.y + 54} s={5.5} w={700} c={MUTED}>12 V</T>
          </g>
        );
      })}
      {/* Caja del breaker del string */}
      <rect x={BOX.x} y={BOX.y} width={BOX.w} height={BOX.h} rx={2} fill="var(--bp-bg)" stroke={WALL} strokeWidth={1.4} />
      <T x={BOX.x + BOX.w / 2} y={BOX.y + 12} s={7}>BRKR</T>
      <T x={BOX.x + BOX.w / 2} y={BOX.y + 21} s={6.5}>STRING</T>
      <circle cx={TERM.neg} cy={TERM.y} r={3.2} fill={WALL} />
      <circle cx={TERM.pos} cy={TERM.y} r={3.2} fill={TONO.dcPositivo} />
      <T x={TERM.neg - 9} y={TERM.y + 11} s={8}>−</T>
      <T x={TERM.pos - 9} y={TERM.y + 11} s={8} c={TONO.dcPositivo}>+</T>
    </g>
  );
  for (let k = 1; k < JARRAS_POR_STRING; k++) {
    const a = jarra(k).neg, b = jarra(k + 1).pos;
    if (k === porNivel) {
      // Cambio de nivel: del − de J6 baja por el costado del rack al + de J7.
      const d = `M${a.x} ${a.y}V${a.y - 8}H276V${b.y - 12}H${b.x}V${b.y}`;
      add(`I-${k}`, () => <Conductor d={d} color={TONO.puente} w={4} />, { x: 276, y: 128 });
    } else {
      const arriba = k < porNivel;
      const d = `M${a.x} ${a.y}C${a.x} ${a.y - 14},${b.x} ${b.y - 14},${b.x} ${b.y}`;
      add(`I-${k}`, () => <Conductor d={d} color={TONO.puente} w={4} />, { x: (a.x + b.x) / 2, y: arriba ? 54 : 178 });
    }
  }
  const j1 = jarra(1).pos, j12 = jarra(JARRAS_POR_STRING).neg;
  add('POS', () => <Conductor d={`M${j1.x} ${j1.y}V${j1.y - 8}H30V318H${TERM.pos}V${TERM.y + 3}`} color={TONO.dcPositivo} w={4} />, { x: TERM.pos, y: 244 });
  add('NEG', () => <Conductor d={`M${j12.x} ${j12.y}V${j12.y - 8}H37V306H${TERM.neg}V${TERM.y + 3}`} color={TONO.dcNegativo} w={4} halo />, { x: TERM.neg, y: 244 });
  add('BRK', (listo) => <Breaker x={BOX.x + 9} y={BOX.y + 30} w={32} h={62} listo={listo} />, { x: BOX.x + BOX.w / 2, y: 218 });
  return {
    w: 360, h: 370, gab: { x: GX, y: GY, w: GW, h: GH }, fondo, geo,
    arriba: (<><T x={180} y={16} s={7.5} c={MUTED}>RACK ABIERTO · 2 NIVELES · {JARRAS_POR_STRING} JARRAS</T><T x={180} y={29} s={6.5} w={700} c={MUTED}>SNAKE: J1→J6 ARRIBA · J7→J12 ABAJO</T></>),
    pie: { x: GX + 6, y: GY + GH - 7, a: 'start' },
  };
}

/* ── PDU: entrada arriba, breaker principal, transformador abajo y paneles A/B con main + ramas ── */
function planoPdu(items: ItemFrente[], p: CableProgreso): Plano {
  const { geo, add } = colector(items, p);
  const GX = 30, GY = 44, GW = 300, GH = 420;
  const CX = 178, FX = [166, 178, 190];
  const PLATE = 72;
  const BRKP = { x: 150, y: 108, w: 56, h: 62 };
  const XF = { x: 106, y: 330, w: 148, h: 106 };
  const COILS = [136, 180, 224];
  const PNL = [{ lado: 'A', x: 38, bx: 46, badge: 113 }, { lado: 'B', x: 232, bx: 262, badge: 247 }];
  const RAMA_Y = [150, 176, 202];
  const fondo = (
    <g>
      <rect x={GX} y={PLATE} width={GW} height={5} fill="none" stroke={WALL} strokeWidth={1.2} />
      {FX.map((x) => <rect key={x} x={x - 4} y={PLATE - 2} width={8} height={9} fill="var(--bp-surface)" stroke={WALL} strokeWidth={1} />)}
      {/* Transformador: núcleo + 3 bobinas con espiras + aletas */}
      <rect x={XF.x} y={XF.y} width={XF.w} height={XF.h} rx={3} fill="var(--bp-bg)" stroke={WALL} strokeWidth={1.4} />
      {[0, 1, 2, 3, 4, 5].map((i) => <line key={i} x1={XF.x - 6} y1={XF.y + 14 + i * 14} x2={XF.x} y2={XF.y + 14 + i * 14} stroke={LINE} strokeWidth={1.4} />)}
      {[0, 1, 2, 3, 4, 5].map((i) => <line key={i} x1={XF.x + XF.w} y1={XF.y + 14 + i * 14} x2={XF.x + XF.w + 6} y2={XF.y + 14 + i * 14} stroke={LINE} strokeWidth={1.4} />)}
      <rect x={XF.x + 10} y={XF.y + 12} width={XF.w - 20} height={6} fill="none" stroke={LINE} strokeWidth={1.1} />
      <rect x={XF.x + 10} y={XF.y + 78} width={XF.w - 20} height={6} fill="none" stroke={LINE} strokeWidth={1.1} />
      {COILS.map((cx) => (
        <g key={cx}>
          <rect x={cx - 15} y={XF.y + 20} width={30} height={56} rx={4} fill="none" stroke={WALL} strokeWidth={1.2} />
          {Array.from({ length: 11 }, (_, k) => <line key={k} x1={cx - 13} y1={XF.y + 24 + k * 4.8} x2={cx + 13} y2={XF.y + 24 + k * 4.8} stroke={LINE} strokeWidth={0.8} />)}
        </g>
      ))}
      <T x={CX + 2} y={XF.y + XF.h - 9} s={8}>XFMR</T>
      {/* Secundario del transformador a cada panel */}
      <path d={`M${XF.x} ${XF.y + 40}H84V322`} fill="none" stroke={LINE} strokeWidth={1.6} strokeDasharray="4 2.5" />
      <path d={`M${XF.x + XF.w} ${XF.y + 40}H276V322`} fill="none" stroke={LINE} strokeWidth={1.6} strokeDasharray="4 2.5" />
      {PNL.map((pn) => (
        <g key={pn.lado}>
          <rect x={pn.x} y={88} width={90} height={234} fill="none" stroke={WALL} strokeWidth={1.3} />
          <T x={pn.x + 45} y={100} s={8}>{`PNL ${pn.lado}`}</T>
          {/* Ramas restantes del panel: contexto tenue, sin marca */}
          {[0, 1, 2, 3].flatMap((r) => [0, 1].map((c) => (
            <g key={`${r}-${c}`} opacity={0.5}>
              <rect x={pn.bx + c * 28} y={232 + r * 21} width={24} height={15} fill="none" stroke={LINE} strokeWidth={0.9} />
              <rect x={pn.bx + c * 28 + 4} y={236 + r * 21} width={6} height={7} fill={LINE} />
            </g>
          )))}
          <T x={pn.x + 45} y={318} s={5.5} w={700} c={MUTED}>RAMAS RESTANTES</T>
        </g>
      ))}
    </g>
  );
  add('IN', () => <Fases ds={FX.map((x) => `M${x} 22V${BRKP.y}`) as [string, string, string]} />, { x: 216, y: 92 });
  add('BRK-P', (listo) => <Breaker x={BRKP.x} y={BRKP.y} w={BRKP.w} h={BRKP.h} listo={listo} rotulo="PRINCIPAL" />, { x: 216, y: 136 });
  add('XFMR', () => (
    <Fases ds={FX.map((x, i) => `M${x} ${BRKP.y + BRKP.h}V296C${x} 312,${COILS[i]} 306,${COILS[i]} ${XF.y + 20}`) as [string, string, string]} />
  ), { x: 216, y: 240 });
  PNL.forEach((pn) => {
    add(`MAIN-${pn.lado}`, (listo) => (
      <g>
        <rect x={pn.bx} y={110} width={52} height={28} rx={2} fill="var(--bp-bg)" stroke={trazo(listo)} strokeWidth={listo ? 2.2 : 1.3} />
        <rect x={pn.bx + 6} y={116} width={9} height={16} rx={1.5} fill="none" stroke={LINE} strokeWidth={1} />
        <rect x={pn.bx + 8} y={listo ? 117.5 : 124} width={5} height={7} fill={listo ? st('verde', 'stroke') : LINE} />
        <T x={pn.bx + 33} y={127} s={7}>MAIN</T>
      </g>
    ), { x: pn.badge, y: 124 });
    RAMA_Y.forEach((y, i) => add(`${pn.lado}-${i + 1}`, (listo) => (
      <g>
        <rect x={pn.bx} y={y} width={52} height={18} rx={1.5} fill="var(--bp-bg)" stroke={trazo(listo)} strokeWidth={listo ? 2 : 1.1} />
        <rect x={pn.bx + 5} y={y + 4} width={10} height={10} fill="none" stroke={LINE} strokeWidth={0.9} />
        <rect x={listo ? pn.bx + 9 : pn.bx + 6} y={y + 6} width={5} height={6} fill={listo ? st('verde', 'stroke') : LINE} />
        <T x={pn.bx + 33} y={y + 12.5} s={7.5}>{`${pn.lado}-${i + 1}`}</T>
      </g>
    ), { x: pn.badge, y: y + 9 }));
  });
  return {
    w: 360, h: 476, gab: { x: GX, y: GY, w: GW, h: GH }, fondo, geo,
    arriba: <T x={CX} y={14} s={7.5} c={MUTED}>ENTRADA 3Ø</T>,
    pie: { x: GX + GW - 6, y: GY + GH - 7, a: 'end' },
  };
}

/* ── CDU: ventiladores, intercambiador de placas, 2 bombas, tuberías con válvula y alimentación eléctrica ── */
function planoCdu(items: ItemFrente[], p: CableProgreso): Plano {
  const { geo, add } = colector(items, p);
  const GX = 64, GY = 44, GW = 232, GH = 420;
  const HX = { x: 92, y: 124, w: 120, h: 126 };
  const BOX = { x: 236, y: 124, w: 54, h: 60 };
  const PUMPS = [{ cx: 116, cy: 340 }, { cx: 196, cy: 340 }];
  const Y = { sp: 150, rp: 222, ss: 214, rs: 404 };
  const VL = 34, VR = 326;
  const fondo = (
    <g>
      <rect x={72} y={54} width={154} height={56} fill="none" stroke={LINE} strokeWidth={1} />
      <Fan cx={112} cy={82} r={22} />
      <Fan cx={186} cy={82} r={22} />
      {/* Intercambiador de placas */}
      <rect x={HX.x} y={HX.y} width={HX.w} height={HX.h} fill="var(--bp-bg)" stroke={WALL} strokeWidth={1.4} />
      <rect x={HX.x} y={HX.y} width={HX.w} height={14} fill="none" stroke={WALL} strokeWidth={1.2} />
      <rect x={HX.x} y={HX.y + HX.h - 10} width={HX.w} height={10} fill="none" stroke={WALL} strokeWidth={1.2} />
      <T x={HX.x + HX.w / 2} y={HX.y + 10} s={6.5}>HX · PLACAS</T>
      {Array.from({ length: 11 }, (_, i) => {
        const x = HX.x + 10 + i * 10;
        let d = `M${x} ${HX.y + 18}`;
        for (let y = HX.y + 18; y < HX.y + HX.h - 16; y += 8) d += `L${x + 3} ${y + 4}L${x} ${y + 8}`;
        return <path key={i} d={d} fill="none" stroke={LINE} strokeWidth={1} />;
      })}
      {[HX.y + 30, HX.y + 60, HX.y + 90].map((y) => <line key={y} x1={HX.x - 4} y1={y} x2={HX.x} y2={y} stroke={WALL} strokeWidth={1.2} />)}
      {/* Tubería interna (descarga de bombas al HX): trazo de la piel, fija */}
      {PUMPS.map((pp) => <path key={pp.cx} d={`M${pp.cx} ${pp.cy - 31}V${HX.y + HX.h}`} fill="none" stroke={LINE} strokeWidth={4} />)}
      {PUMPS.map((pp) => <path key={pp.cx} d={`M${pp.cx} ${Y.rs}V${pp.cy + 24}`} fill="none" stroke={LINE} strokeWidth={4} />)}
      {/* Paso por la pared del gabinete (bridas) */}
      {[[GX, Y.sp], [GX, Y.rp], [GX + GW, Y.ss], [GX + GW, Y.rs]].map(([x, y]) => (
        <rect key={`${x}-${y}`} x={x! - 3} y={y! - 8} width={6} height={16} fill="var(--bp-surface)" stroke={WALL} strokeWidth={1.1} />
      ))}
      {/* Leyenda del agua */}
      {([['aguaSumPrim', 'SUM P'], ['aguaRetPrim', 'RET P'], ['aguaSumSec', 'SUM S'], ['aguaRetSec', 'RET S']] as const).map(([t, l], i) => (
        <g key={t}>
          <rect x={GX + 10 + i * 56} y={423} width={12} height={5} fill={TONO[t]} />
          <T x={GX + 26 + i * 56} y={428} s={6.5} a="start">{l}</T>
        </g>
      ))}
    </g>
  );
  add('SUM-P', (listo) => <g><Conductor d={`M2 ${Y.sp}H${HX.x}`} color={TONO.aguaSumPrim} w={7} /><Valvula x={VL} y={Y.sp} listo={listo} /></g>, { x: VL, y: Y.sp + 20 });
  add('RET-P', (listo) => <g><Conductor d={`M${HX.x} ${Y.rp}H2`} color={TONO.aguaRetPrim} w={7} /><Valvula x={VL} y={Y.rp} listo={listo} /></g>, { x: VL, y: Y.rp + 20 });
  add('SUM-S', (listo) => <g><Conductor d={`M${HX.x + HX.w} ${Y.ss}H358`} color={TONO.aguaSumSec} w={7} /><Valvula x={VR} y={Y.ss} listo={listo} /></g>, { x: VR, y: Y.ss + 20 });
  add('RET-S', (listo) => <g><Conductor d={`M358 ${Y.rs}H${PUMPS[0]!.cx - 6}`} color={TONO.aguaRetSec} w={7} /><Valvula x={VR} y={Y.rs} listo={listo} /></g>, { x: VR, y: Y.rs - 34 });
  add('ALIM', (listo) => (
    <g>
      <Fases ds={[252, 262, 272].map((x) => `M${x} 20V${BOX.y}`) as [string, string, string]} />
      <rect x={BOX.x} y={BOX.y} width={BOX.w} height={BOX.h} rx={2} fill="var(--bp-bg)" stroke={trazo(listo)} strokeWidth={listo ? 2.2 : 1.4} />
      <T x={BOX.x + BOX.w / 2} y={BOX.y + 12} s={6.5}>ALIM.</T>
      <T x={BOX.x + BOX.w / 2} y={BOX.y + 21} s={5.5} w={700} c={MUTED}>3Ø · BOMBAS</T>
      <rect x={BOX.x + 20} y={BOX.y + 28} width={14} height={24} rx={1.5} fill="none" stroke={LINE} strokeWidth={1} />
      <rect x={BOX.x + 23.5} y={listo ? BOX.y + 30 : BOX.y + 40} width={7} height={10} fill={listo ? st('verde', 'stroke') : LINE} />
    </g>
  ), { x: 284, y: 102 });
  add('P-1', (listo) => (
    <g>
      <path d={`M272 ${BOX.y + BOX.h}V376H${PUMPS[0]!.cx + 35}V${PUMPS[0]!.cy + 11}`} fill="none" stroke={listo ? st('verde', 'stroke') : LINE} strokeWidth={1.8} />
      <Bomba cx={PUMPS[0]!.cx} cy={PUMPS[0]!.cy} r={24} listo={listo} />
    </g>
  ), { x: 84, y: 300 });
  add('P-2', (listo) => (
    <g>
      <path d={`M256 ${BOX.y + BOX.h}V${PUMPS[1]!.cy}H${PUMPS[1]!.cx + 44}`} fill="none" stroke={listo ? st('verde', 'stroke') : LINE} strokeWidth={1.8} />
      <Bomba cx={PUMPS[1]!.cx} cy={PUMPS[1]!.cy} r={24} listo={listo} />
    </g>
  ), { x: 164, y: 300 });
  return {
    w: 360, h: 476, gab: { x: GX, y: GY, w: GW, h: GH }, fondo, geo,
    arriba: (
      <>
        <T x={VL} y={16} s={7} c={MUTED}>LADO PLANTA</T>
        <T x={VL} y={27} s={6} w={700} c={MUTED}>PRIMARIO</T>
        <T x={VR + 2} y={16} s={7} c={MUTED}>LADO RACKS</T>
        <T x={VR + 2} y={27} s={6} w={700} c={MUTED}>SECUNDARIO</T>
        <T x={262} y={14} s={6.5} c={MUTED}>ALIM. 3Ø</T>
      </>
    ),
    pie: { x: GX + 6, y: GY + GH - 7, a: 'start' },
  };
}

function plano(tipo: TipoFrente, items: ItemFrente[], p: CableProgreso, corto: string): Plano {
  switch (tipo) {
    case 'swgr': return planoSwgr(items, p, corto);
    case 'ups': return planoUps(items, p);
    case 'bat': return planoBat(items, p);
    case 'pdu': return planoPdu(items, p);
    case 'cdu': return planoCdu(items, p);
  }
}

/** Muestra de color del renglón (fases = 3 franjas; elementos sin conductor, sin muestra). */
function muestra(tono: string): string | undefined {
  if (tono === 'fase') return `linear-gradient(90deg, ${FASES[0]} 0 33%, ${FASES[1]} 33% 66%, ${FASES[2]} 66%)`;
  return TONO[tono];
}

/* ══════════════════════════════════════════════════════════════════════════════
   Componente
   ══════════════════════════════════════════════════════════════════════════════ */

export function FrenteEquipo({ k }: { k: string }) {
  const s = useFb();
  const eq = EQUIPO_POR_KEY[k]!;
  const items = checklistDe(k) ?? [];
  const grupos = gruposDe(k);
  const seqKey = seqKeyDe(k) ?? '';
  // Solo la corrida de ESTA vía (frente): nunca la de la secuencia MOP del mismo equipo.
  const run = latestRunDe(s.data.runs, k, seqKey);
  const marks = run ? s.data.marks.filter((m) => m.run_id === run.id) : [];
  const p = cableProgress(items, marks);
  const subs = subtotalesPorGrupo(items, p, grupos);
  const abierta = !!run && !p.completa;
  const probs = problemasPorCable(s.data.entries, s.data.events, k);
  const color = equipmentStatus(k, s.data, s.today).color;
  const nombre = nombreDe(k);
  const [probForm, setProbForm] = useState<string | null>(null);
  const [probTxt, setProbTxt] = useState('');

  if (!eq.frente || items.length === 0) return null;

  const estadoDe = (c: ItemFrente): BadgeEstado =>
    probs.has(c.codigo) ? 'problema' : p.porOrden.has(c.orden) ? 'listo' : abierta && p.siguiente === c.orden ? 'siguiente' : 'pendiente';

  function toggle(c: ItemFrente) {
    if (!run) { s.say('Primero toca «▶ Empezar» para registrar el frente.'); return; }
    if (p.completa) { s.say('Esta corrida ya está completa. Para corregir, empieza una corrida nueva.'); return; }
    if (p.porOrden.has(c.orden) && !confirm(`¿Desmarcar ${c.codigo}? Queda registrado como corrección.`)) return;
    void s.toggleCable(run.id, c.orden);
  }

  const pl = plano(eq.frente, items, p, eq.corto);
  const ultima = [...p.porOrden.values()].map((m) => m.done_at).sort().at(-1);
  const keyAct = (c: ItemFrente) => (ev: React.KeyboardEvent) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); toggle(c); } };
  const { gab } = pl;

  return (
    <section className="fb-frente" aria-label={`${nombre} del ${eq.corto}`} data-frente={eq.frente}>
      <div className="fb-frente-avance">
        <div className="fb-progreso" aria-label={`${nombre}: ${p.marcados.length} de ${p.total}`}>
          <div style={{ width: `${(p.marcados.length / Math.max(1, p.total)) * 100}%` }} />
          <span>{nombre} {p.marcados.length}/{p.total}</span>
        </div>
        <p className="fb-frente-sub" data-testid="frente-subtotales">{subs.map((g) => `${g.etiqueta} ${g.hechos}/${g.total}`).join(' · ')}</p>
      </div>

      {!abierta && (
        <div className="fb-card">
          {run && p.completa && <p>✅ {nombre} completo {ultima ? hora(ultima) : ''}{run.lead_name ? ` · ${run.lead_name}` : ''}.</p>}
          {!run && <p>Toca cada elemento al dejarlo listo. Se puede marcar fuera de orden; el anillo amarillo sugiere el siguiente.</p>}
          <button className="fb-btn fb-btn-grande" data-testid="frente-empezar" onClick={() => void s.startCableRun(k)}>{run ? '▶ Empezar corrida nueva' : '▶ Empezar'}</button>
        </div>
      )}

      <svg className="fb-frente-svg" viewBox={`0 0 ${pl.w} ${pl.h}`} role="group" aria-label={`Vista de frente del ${eq.corto}`}>
        {pl.arriba}
        {/* Gabinete con marco de estado */}
        <rect x={gab.x - 5} y={gab.y - 5} width={gab.w + 10} height={gab.h + 10} rx={6} fill="none" stroke={st(color, 'stroke')} strokeWidth={6} opacity={0.3} />
        <rect x={gab.x - 5} y={gab.y - 5} width={gab.w + 10} height={gab.h + 10} rx={6} fill="none" stroke={st(color, 'stroke')} strokeWidth={2.4} data-testid="frente-marco" data-color={color} />
        <rect x={gab.x} y={gab.y} width={gab.w} height={gab.h} fill="var(--bp-surface)" stroke={WALL} strokeWidth={1.6} />
        {pl.fondo}
        <text x={pl.pie.x} y={pl.pie.y} textAnchor={pl.pie.a} fontSize={6.5} fill={MUTED}>
          <tspan fontSize={8} fontWeight={800} fill={TXT}>{eq.corto}</tspan> · VISTA FRONTAL · PUERTAS ABIERTAS
        </text>

        {/* Elementos marcables — el toque en el dibujo hace lo mismo que en su círculo o renglón */}
        {pl.geo.map((g) => (
          <g key={g.item.codigo} className="fb-frente-cable" data-item={g.item.codigo} aria-hidden="true"
            opacity={p.porOrden.has(g.item.orden) ? 1 : 0.62} onClick={() => toggle(g.item)}>
            {g.visual}
          </g>
        ))}
        {pl.encima && <g pointerEvents="none">{pl.encima}</g>}
        {/* Círculos de estado (encima de todo), tocables */}
        {pl.geo.map((g) => {
          const e = estadoDe(g.item);
          return (
            <g key={g.item.codigo} className="fb-frente-hit" role="button" tabIndex={0} data-item={g.item.codigo} data-estado={e}
              aria-label={`${g.item.codigo} ${g.item.nombre}: ${e === 'listo' ? 'listo' : e === 'problema' ? 'con problema abierto' : e === 'siguiente' ? 'siguiente sugerido' : 'pendiente'}`}
              onClick={() => toggle(g.item)} onKeyDown={keyAct(g.item)}>
              <circle cx={g.badge.x} cy={g.badge.y} r={13} fill="transparent" />
              <Badge x={g.badge.x} y={g.badge.y} estado={e} label={String(g.item.orden)} />
            </g>
          );
        })}
      </svg>

      {subs.map((g, gi) => (
        <section key={g.key} className="fb-cables" aria-label={g.etiqueta}>
          <h3>{String.fromCharCode(65 + gi)} · {g.etiqueta.toUpperCase()} — {g.hechos}/{g.total}</h3>
          {items.filter((c) => c.grupo === g.key).map((c) => {
            const e = estadoDe(c);
            const m = p.porOrden.get(c.orden);
            const prob: EntryRow | undefined = probs.get(c.codigo);
            const bg = muestra(c.tono);
            return (
              <div key={c.orden} className={`fb-cable fb-cable-${e}`} data-item={c.codigo} data-estado={e}>
                <div className="fb-cable-fila">
                  <button className="fb-cable-main" onClick={() => toggle(c)} data-testid={`frente-item-${c.codigo}`}
                    aria-label={`${c.codigo} ${c.nombre}: ${m ? 'listo, tocar para desmarcar' : 'tocar para marcar listo'}`}>
                    <span className="fb-cable-badge" aria-hidden="true">{e === 'listo' ? '✓' : e === 'problema' ? '!' : c.orden}</span>
                    <span className="fb-cable-txt">
                      <span className="fb-cable-cod">{c.codigo} {bg && <i className="fb-cable-tono" style={{ background: bg }} />}</span>
                      <span className="fb-cable-nom">{c.nombre}</span>
                      {m && <span className="fb-cable-marca">✓ {m.by_name ?? 'sin nombre'} · {hora(m.done_at)}</span>}
                    </span>
                    {e === 'siguiente' && <span className="fb-cable-sig">SIGUIENTE</span>}
                  </button>
                  {!prob && (
                    <button className="fb-cable-acc fb-cable-acc-warn" aria-label={`Registrar problema en ${c.codigo}`}
                      onClick={() => { setProbForm(probForm === c.codigo ? null : c.codigo); setProbTxt(''); }}>⚠</button>
                  )}
                </div>
                {!prob && probForm === c.codigo && (
                  <div className="fb-cable-form">
                    <input className="fb-input" aria-label={`Problema en ${c.codigo}`} placeholder="¿Qué pasa con este elemento?" maxLength={300}
                      value={probTxt} onChange={(ev) => setProbTxt(ev.target.value)} />
                    <button className="fb-btn" disabled={!probTxt.trim()}
                      onClick={() => { void s.addEntry({ tipo: 'problema', texto: probTxt, equipment: k, chips: [chipCable(c.codigo)] }); setProbForm(null); setProbTxt(''); }}>
                      Guardar problema
                    </button>
                  </div>
                )}
                {prob && (
                  <div className="fb-cable-prob">
                    <span>⚠ {hora(prob.created_at)} — {prob.texto ?? 'Problema sin texto'}</span>
                    <button className="fb-btn-ok" onClick={() => void s.event('problema', prob.id, 'problema_resuelto')}>✅ Resuelto</button>
                  </div>
                )}
              </div>
            );
          })}
        </section>
      ))}

      <p className="fb-aviso-mini">Vista frontal · puertas abiertas — Edificio ficticio: el trabajo real sigue el MOP oficial del sitio.</p>
    </section>
  );
}
