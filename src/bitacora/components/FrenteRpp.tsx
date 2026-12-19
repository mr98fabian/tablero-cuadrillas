/**
 * Nivel 2 del plano: VISTA DE FRENTE interactiva del RPP (puertas abiertas). Cada cable de la lista
 * (src/data/cables-f301.ts) está dibujado en su sitio y se marca listo con un toque — en el dibujo,
 * en su círculo o en su renglón (mismo toggle). Se puede marcar FUERA DE ORDEN; el anillo amarillo
 * señala el primer pendiente del orden sugerido. Geometría según gen3.py / rpp-frente-*.svg.
 * Colores de conductor reales en las 3 pieles; gabinete y trazos siguen la piel (--bp-*), estados (--st-*).
 */
import { useState } from 'react';
import { CABLES_POR_EQUIPO, chipCable, COLOR_CONDUCTOR, type CableDef } from '../../data/cables-f301';
import { EQUIPO_POR_KEY } from '../../data/f301';
import { cableProgress, cableSubtotales, problemasPorCable, type CableProgreso } from '../core/cables';
import { hora } from '../core/compact';
import { equipmentStatus, type Color } from '../core/status';
import type { EntryRow } from '../shared/protocol';
import { currentRun, useFb } from '../store';

type BadgeEstado = 'listo' | 'siguiente' | 'pendiente' | 'problema';

/* ── Geometría del frente (viewBox 0 0 360 470) ── */
const GX = 40, GY = 44, GW = 290, GH = 414;
const PLATE = 74;
const LAND = 200;
const FLEX = [122, 196, 270] as const;
const FR = 11;
const WHIP_X = [296, 302, 308, 314, 320, 326];
const NEUTRO_BAR = { x: 48, w: 6, y: 114, h: 70 };
const TIERRA_BAR = { x: 318, w: 6, y: 112, h: 72 };
const NEUTROS = [{ hx: 72, ly: 132 }, { hx: 82, ly: 152 }, { hx: 92, ly: 172 }];
const TIERRAS = [{ x0: FLEX[0] + FR + 1, ly: 124 }, { x0: FLEX[2] - FR - 1, ly: 144 }];
const WHIP_BOX = { xs: [62, 190], ys: [331, 366, 401], w: 120, h: 30 };
const COND: Record<string, string> = COLOR_CONDUCTOR;

const st = (c: Color | 'verde' | 'amarillo' | 'rojo' | 'gris', k: 'stroke' | 'fill') => `var(--st-${c}-${k})`;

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
      <text x={x} y={y + 3.2} textAnchor="middle" fontSize={label.length > 1 ? 8.4 : 9.2} fontWeight={800} fill={sig ? 'var(--bp-text)' : 'var(--bp-text-muted)'}>{label}</text>
    </g>
  );
}

/** Cable grueso: borde oscuro + color real del conductor. */
function Conductor({ d, color, w = 5, dash }: { d: string; color: string; w?: number; dash?: string }) {
  return (
    <>
      <path d={d} fill="none" stroke="transparent" strokeWidth={16} />
      <path d={d} fill="none" stroke="rgba(0,0,0,0.45)" strokeWidth={w + 2.6} strokeLinecap="round" strokeDasharray={dash} />
      <path d={d} fill="none" stroke={color} strokeWidth={w} strokeLinecap="round" strokeDasharray={dash} />
    </>
  );
}

/** Tubo flexible corrugado entrando por la placa superior. */
function Flex({ cx, r, top, bottom, stroke }: { cx: number; r: number; top: number; bottom: number; stroke: string }) {
  const arcs: string[] = [];
  for (let y = top; y < bottom - 4; y += 5.5) arcs.push(`M${cx - r} ${y}Q${cx} ${y + 5.5} ${cx + r} ${y}`);
  return (
    <g>
      <rect x={cx - r} y={top} width={2 * r} height={bottom - top} fill="transparent" />
      <path d={arcs.join('')} fill="none" stroke={stroke} strokeWidth={1.1} />
      <line x1={cx - r} y1={top} x2={cx - r} y2={bottom} stroke={stroke} strokeWidth={1.2} />
      <line x1={cx + r} y1={top} x2={cx + r} y2={bottom} stroke={stroke} strokeWidth={1.2} />
    </g>
  );
}

interface Geo { cable: CableDef; visual: React.ReactNode; badge: { x: number; y: number } }

function geometria(cables: CableDef[], p: CableProgreso): Geo[] {
  const by = new Map(cables.map((c) => [c.codigo, c]));
  const out: Geo[] = [];
  const add = (codigo: string, visual: (listo: boolean) => React.ReactNode, badge: { x: number; y: number }) => {
    const cable = by.get(codigo);
    if (cable) out.push({ cable, visual: visual(p.porOrden.has(cable.orden)), badge });
  };
  // Abrazaderas de los 3 flex de entrada
  FLEX.forEach((cx, i) => add(`F-${i + 1}`, (listo) => (
    <g>
      <Flex cx={cx} r={FR} top={18} bottom={PLATE} stroke="var(--bp-line-sec)" />
      <rect x={cx - FR - 4} y={PLATE - 7} width={2 * FR + 8} height={12} fill="var(--bp-surface)" stroke={listo ? st('verde', 'stroke') : 'var(--bp-wall)'} strokeWidth={listo ? 2 : 1.3} />
      <circle cx={cx - FR + 1} cy={PLATE - 1} r={1.5} fill="var(--bp-wall)" />
      <circle cx={cx + FR - 1} cy={PLATE - 1} r={1.5} fill="var(--bp-wall)" />
    </g>
  ), { x: cx - FR - 14, y: PLATE - 19 }));
  // Tierras (verde) a la barra lateral derecha
  TIERRAS.forEach((t, i) => add(`T-${i + 1}`, () => (
    <Conductor d={`M${t.x0} ${PLATE + 4}C${t.x0} ${t.ly},${TIERRA_BAR.x - 40} ${t.ly},${TIERRA_BAR.x} ${t.ly}`} color={COND.verde!} w={3.6} />
  ), { x: TIERRA_BAR.x - 14, y: t.ly }));
  // Neutros: entran por el hueco TRASERO (punteado = elemento trasero) a la barra lateral izquierda
  NEUTROS.forEach((n, i) => add(`N-${i + 1}`, () => (
    <g>
      <circle cx={n.hx} cy={PLATE + 22} r={3.4} fill="none" stroke="var(--bp-line-sec)" strokeWidth={1} strokeDasharray="2 1.6" />
      <Conductor d={`M${n.hx} ${PLATE + 22}C${n.hx} ${n.ly},${NEUTRO_BAR.x + 26} ${n.ly},${NEUTRO_BAR.x + NEUTRO_BAR.w} ${n.ly}`} color={COND.neutro!} w={3.6} dash="5 3" />
    </g>
  ), { x: NEUTRO_BAR.x + NEUTRO_BAR.w + 11, y: n.ly }));
  // Fases (corrección de campo 2026-12-19): de CADA flex salen 3 conductores de colores
  // DISTINTOS — marrón, naranja y amarillo juntos en el mismo flex — y cada color se separa
  // hacia su borne: el marrón de los 3 flex llega a A, el naranja a B y el amarillo a C.
  // Dentro del flex los colores salen en orden A/B/C (izq.→der.); en cada borne los conductores
  // aterrizan en orden de flex (flex 1 → borne izquierdo, 2 → centro, 3 → derecho), así los
  // cables del mismo color nunca se cruzan entre sí y el fan-out se lee siguiendo el color.
  const SALIDA_FLEX = [
    { fase: 'A', tono: 'marron', dx: -6 },
    { fase: 'B', tono: 'naranja', dx: 0 },
    { fase: 'C', tono: 'amarillo', dx: 6 },
  ] as const;
  FLEX.forEach((cxFlex, fi) => {
    SALIDA_FLEX.forEach(({ fase, tono, dx }, pi) => {
      const x0 = cxFlex + dx;
      const x1 = FLEX[pi]! + (fi - 1) * 15;
      add(`${fase}-${fi + 1}`, () => (
        <Conductor d={`M${x0} ${PLATE + 4}C${x0} ${PLATE + 54},${x1} ${LAND - 60},${x1} ${LAND - 2}`} color={COND[tono]!} />
      ), { x: x1, y: fi === 1 ? LAND - 16 : LAND - 38 });
    });
  });
  // Whips de salida: stub delgado en la placa + su breaker en el panel de circuitos
  for (let i = 0; i < 6; i++) {
    const bx = WHIP_BOX.xs[i % 2]!, byy = WHIP_BOX.ys[Math.floor(i / 2)]!;
    add(`W-${i + 1}`, (listo) => (
      <g>
        <line x1={WHIP_X[i]} y1={22} x2={WHIP_X[i]} y2={PLATE} stroke={listo ? st('verde', 'stroke') : 'var(--bp-line-sec)'} strokeWidth={2.2} />
        <line x1={WHIP_X[i]! - 2.4} y1={PLATE - 4} x2={WHIP_X[i]! + 2.4} y2={PLATE - 4} stroke="var(--bp-wall)" strokeWidth={1.2} />
        <rect x={bx} y={byy} width={WHIP_BOX.w} height={WHIP_BOX.h} fill="var(--bp-bg)" stroke={listo ? st('verde', 'stroke') : 'var(--bp-line-sec)'} strokeWidth={listo ? 1.8 : 1.1} />
        <rect x={bx + 6} y={byy + 8} width={11} height={14} fill="none" stroke="var(--bp-line-sec)" strokeWidth={1.1} />
        <line x1={bx + 11.5} y1={byy + 10} x2={bx + 11.5} y2={byy + 16} stroke="var(--bp-wall)" strokeWidth={2} />
      </g>
    ), { x: bx + WHIP_BOX.w - 14, y: byy + WHIP_BOX.h / 2 });
  }
  return out;
}

export function FrenteRpp({ k }: { k: string }) {
  const s = useFb();
  const eq = EQUIPO_POR_KEY[k]!;
  const cables = CABLES_POR_EQUIPO[eq.cables ?? ''] ?? [];
  const run = currentRun(s.data, k);
  const marks = run ? s.data.marks.filter((m) => m.run_id === run.id) : [];
  const p = cableProgress(cables, marks);
  const sub = cableSubtotales(cables, p);
  const abierta = !!run && !p.completa;
  const probs = problemasPorCable(s.data.entries, s.data.events, k);
  const color = equipmentStatus(k, s.data, s.today).color;
  const [probForm, setProbForm] = useState<string | null>(null);
  const [probTxt, setProbTxt] = useState('');
  const [circForm, setCircForm] = useState<number | null>(null);
  const [circTxt, setCircTxt] = useState('');

  const estadoDe = (c: CableDef): BadgeEstado =>
    probs.has(c.codigo) ? 'problema' : p.porOrden.has(c.orden) ? 'listo' : abierta && p.siguiente === c.orden ? 'siguiente' : 'pendiente';

  function toggle(c: CableDef) {
    if (!run) { s.say('Primero toca «▶ Empezar» para registrar los cables.'); return; }
    if (p.completa) { s.say('Esta corrida ya está completa. Para corregir, empieza una corrida nueva.'); return; }
    if (p.porOrden.has(c.orden) && !confirm(`¿Desmarcar el cable ${c.codigo}? Queda registrado como corrección.`)) return;
    void s.toggleCable(run.id, c.orden);
  }

  const geo = geometria(cables, p);
  const ultima = [...p.porOrden.values()].map((m) => m.done_at).sort().at(-1);
  const destino = (c: CableDef) => s.circuitos[`${k}:${c.orden}`];
  const keyAct = (c: CableDef) => (ev: React.KeyboardEvent) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); toggle(c); } };

  return (
    <section className="fb-frente" aria-label={`Frente del ${eq.corto}: cables por conectar`}>
      <div className="fb-frente-avance">
        <div className="fb-progreso" aria-label={`Cables ${p.marcados.length} de ${p.total}`}>
          <div style={{ width: `${(p.marcados.length / Math.max(1, p.total)) * 100}%` }} />
          <span>Cables {p.marcados.length}/{p.total}</span>
        </div>
        <p className="fb-frente-sub" data-testid="cables-subtotales">Entrada {sub.entrada.hechos}/{sub.entrada.total} · Salidas {sub.salida.hechos}/{sub.salida.total}</p>
      </div>

      {!abierta && (
        <div className="fb-card">
          {run && p.completa && <p>✅ Cables completos {ultima ? hora(ultima) : ''}{run.lead_name ? ` · ${run.lead_name}` : ''}.</p>}
          {!run && <p>Toca cada cable al conectarlo. Se puede marcar fuera de orden; el anillo amarillo sugiere el siguiente.</p>}
          <button className="fb-btn fb-btn-grande" onClick={() => void s.startCableRun(k)}>{run ? '▶ Empezar corrida nueva' : '▶ Empezar'}</button>
        </div>
      )}

      <svg className="fb-frente-svg" viewBox="0 0 360 470" role="group" aria-label={`Vista de frente del ${eq.corto}, puertas abiertas`}>
        {/* Rótulos superiores */}
        <text x={FLEX[1]} y={11} textAnchor="middle" fontSize={7} fontWeight={700} fill="var(--bp-text-muted)">ENTRADA · 3 FLEX</text>
        <text x={311} y={11} textAnchor="middle" fontSize={6.5} fontWeight={700} fill="var(--bp-text-muted)">WHIPS</text>
        {/* Gabinete con marco de estado */}
        <rect x={GX - 5} y={GY - 5} width={GW + 10} height={GH + 10} rx={6} fill="none" stroke={st(color, 'stroke')} strokeWidth={6} opacity={0.3} />
        <rect x={GX - 5} y={GY - 5} width={GW + 10} height={GH + 10} rx={6} fill="none" stroke={st(color, 'stroke')} strokeWidth={2.4} data-testid="frente-marco" data-color={color} />
        <rect x={GX} y={GY} width={GW} height={GH} fill="var(--bp-surface)" stroke="var(--bp-wall)" strokeWidth={1.6} />
        {/* Placa superior + ventilación */}
        <rect x={GX} y={PLATE} width={GW} height={5} fill="none" stroke="var(--bp-wall)" strokeWidth={1.2} />
        {Array.from({ length: 13 }, (_, i) => (
          <rect key={i} x={GX + 10 + i * 21.5} y={PLATE + 9} width={13} height={3} rx={1.5} fill="none" stroke="var(--bp-line-sec)" strokeWidth={0.8} />
        ))}
        {/* Barras de neutro (izq.) y tierra (der.) */}
        <rect x={NEUTRO_BAR.x} y={NEUTRO_BAR.y} width={NEUTRO_BAR.w} height={NEUTRO_BAR.h} fill="none" stroke={COND.neutro} strokeWidth={1.6} />
        <rect x={TIERRA_BAR.x} y={TIERRA_BAR.y} width={TIERRA_BAR.w} height={TIERRA_BAR.h} fill="none" stroke={COND.verde} strokeWidth={1.6} />
        <text x={GX + GW - 4} y={TIERRA_BAR.y - 5} textAnchor="end" fontSize={6.5} fontWeight={800} fill="var(--bp-text)">TIERRA</text>
        {/* Bornes A/B/C sobre el interruptor */}
        {(['A', 'B', 'C'] as const).map((f, i) => {
          const cx = FLEX[i]!;
          return (
            <g key={f}>
              <rect x={cx - 24} y={LAND} width={48} height={14} fill="var(--bp-bg)" stroke="var(--bp-wall)" strokeWidth={1.2} />
              {[-1, 0, 1].map((k2) => <circle key={k2} cx={cx + k2 * 15} cy={LAND + 7} r={2.4} fill="var(--bp-wall)" />)}
              <rect x={cx - 7} y={LAND + 17} width={14} height={11} fill={COND[['marron', 'naranja', 'amarillo'][i]!]} />
              <text x={cx} y={LAND + 25.5} textAnchor="middle" fontSize={8.5} fontWeight={900} fill="#111827">{f}</text>
            </g>
          );
        })}
        {/* Interruptor principal */}
        <rect x={80} y={236} width={210} height={62} fill="var(--bp-bg)" stroke="var(--bp-wall)" strokeWidth={1.6} />
        <text x={185} y={249} textAnchor="middle" fontSize={8.5} fontWeight={800} letterSpacing={0.5} fill="var(--bp-text)">INTERRUPTOR PRINCIPAL</text>
        <text x={185} y={259} textAnchor="middle" fontSize={6} fill="var(--bp-text-muted)">BUS 1000A · COMPARTIMENTO CON BARRERA</text>
        <rect x={178} y={265} width={14} height={28} fill="none" stroke="var(--bp-line-sec)" strokeWidth={1.1} />
        <rect x={182} y={270} width={6} height={13} fill="var(--bp-line-sec)" />
        <circle cx={120} cy={279} r={10} fill="none" stroke="var(--bp-line-sec)" strokeWidth={1.1} />
        <circle cx={250} cy={279} r={10} fill="none" stroke="var(--bp-line-sec)" strokeWidth={1.1} />
        <rect x={207} y={268} width={22} height={12} fill="none" stroke="var(--bp-line-sec)" strokeWidth={0.9} />
        <text x={218} y={276.5} textAnchor="middle" fontSize={6} fill="var(--bp-text-muted)">IR</text>
        {[130, 185, 240].map((x) => <line key={x} x1={x} y1={298} x2={x} y2={312} stroke="var(--bp-line-sec)" strokeWidth={4} />)}
        {/* Panel de circuitos */}
        <rect x={54} y={312} width={262} height={126} fill="none" stroke="var(--bp-wall)" strokeWidth={1.2} />
        <text x={62} y={325} fontSize={7} fontWeight={700} fill="var(--bp-text-muted)">PANEL DE CIRCUITOS · SALIDAS WHIP A RACKS</text>
        <text x={GX + 8} y={GY + GH - 7} fontSize={6.5} fill="var(--bp-text-muted)"><tspan fontSize={8} fontWeight={800} fill="var(--bp-text)">{eq.corto}</tspan> · VISTA INTERIOR · PUERTAS ABIERTAS</text>

        {/* Cables (debajo) — el toque en el cable hace lo mismo que en su círculo o renglón */}
        {geo.map((g) => (
          <g key={g.cable.codigo} className="fb-frente-cable" data-cable={g.cable.codigo} aria-hidden="true"
            opacity={p.porOrden.has(g.cable.orden) ? 1 : 0.62} onClick={() => toggle(g.cable)}>
            {g.visual}
          </g>
        ))}
        {/* Rótulos que van encima de los cables */}
        <rect x={GX + 3} y={186} width={46} height={22} fill="var(--bp-surface)" />
        <text x={GX + 5} y={195} fontSize={7} fontWeight={800} fill="var(--bp-text)">NEUTRO</text>
        <text x={GX + 5} y={204} fontSize={5.6} fontWeight={700} fill="var(--bp-text-muted)">(POR ATRÁS)</text>
        {geo.filter((g) => g.cable.grupo === 'salida').map((g, i) => {
          const bx = WHIP_BOX.xs[i % 2]!, byy = WHIP_BOX.ys[Math.floor(i / 2)]!;
          const dest = destino(g.cable);
          return (
            <g key={g.cable.codigo} pointerEvents="none">
              <text x={bx + 22} y={byy + 13} fontSize={8} fontWeight={800} fill="var(--bp-text)">{g.cable.codigo}</text>
              <text x={bx + 22} y={byy + 23} fontSize={6} fill="var(--bp-text-muted)">{(dest ?? 'SEGÚN SCHEDULE').slice(0, 18)}</text>
            </g>
          );
        })}
        {/* Círculos de estado (encima de todo), tocables */}
        {geo.map((g) => {
          const e = estadoDe(g.cable);
          return (
            <g key={g.cable.codigo} className="fb-frente-hit" role="button" tabIndex={0} data-cable={g.cable.codigo} data-estado={e}
              aria-label={`${g.cable.codigo} ${g.cable.nombre}: ${e === 'listo' ? 'listo' : e === 'problema' ? 'con problema abierto' : e === 'siguiente' ? 'siguiente sugerido' : 'pendiente'}`}
              onClick={() => toggle(g.cable)} onKeyDown={keyAct(g.cable)}>
              <circle cx={g.badge.x} cy={g.badge.y} r={14} fill="transparent" />
              <Badge x={g.badge.x} y={g.badge.y} estado={e} label={String(g.cable.orden)} />
            </g>
          );
        })}
      </svg>

      {(['entrada', 'salida'] as const).map((grupo) => {
        const cs = cables.filter((c) => c.grupo === grupo);
        const t = grupo === 'entrada' ? sub.entrada : sub.salida;
        return (
          <section key={grupo} className="fb-cables" aria-label={grupo === 'entrada' ? 'Entrada principal' : 'Salidas whip'}>
            <h3>{grupo === 'entrada' ? 'A · ENTRADA PRINCIPAL' : 'B · SALIDAS WHIP'} — {t.hechos}/{t.total}</h3>
            {cs.map((c) => {
              const e = estadoDe(c);
              const m = p.porOrden.get(c.orden);
              const prob: EntryRow | undefined = probs.get(c.codigo);
              return (
                <div key={c.orden} className={`fb-cable fb-cable-${e}`} data-cable={c.codigo} data-estado={e}>
                  <div className="fb-cable-fila">
                    <button className="fb-cable-main" onClick={() => toggle(c)} data-testid={`cable-${c.codigo}`}
                      aria-label={`${c.codigo} ${c.nombre}: ${m ? 'listo, tocar para desmarcar' : 'tocar para marcar listo'}`}>
                      <span className="fb-cable-badge" aria-hidden="true">{e === 'listo' ? '✓' : e === 'problema' ? '!' : c.orden}</span>
                      <span className="fb-cable-txt">
                        <span className="fb-cable-cod">{c.codigo} <i className="fb-cable-tono" style={{ background: COND[c.tono] ?? 'transparent' }} /></span>
                        <span className="fb-cable-nom">{c.nombre}</span>
                        {c.grupo === 'salida' && <span className="fb-cable-dest">→ {destino(c) ?? 'según panel schedule'}</span>}
                        {m && <span className="fb-cable-marca">✓ {m.by_name ?? 'sin nombre'} · {hora(m.done_at)}</span>}
                      </span>
                      {e === 'siguiente' && <span className="fb-cable-sig">SIGUIENTE</span>}
                    </button>
                    {c.grupo === 'salida' && (
                      <button className="fb-cable-acc" aria-label={`Capturar circuito de ${c.codigo}`}
                        onClick={() => { setCircForm(circForm === c.orden ? null : c.orden); setCircTxt(destino(c) ?? ''); }}>✎</button>
                    )}
                    {!prob && (
                      <button className="fb-cable-acc fb-cable-acc-warn" aria-label={`Registrar problema en ${c.codigo}`}
                        onClick={() => { setProbForm(probForm === c.codigo ? null : c.codigo); setProbTxt(''); }}>⚠</button>
                    )}
                  </div>
                  {circForm === c.orden && (
                    <div className="fb-cable-form">
                      <input className="fb-input" aria-label={`Circuito o destino de ${c.codigo}`} placeholder="Ej. Rack R-03 · CKT 12" maxLength={80}
                        value={circTxt} onChange={(ev) => setCircTxt(ev.target.value)} />
                      <button className="fb-btn" onClick={() => { void s.setCircuito(k, c.orden, circTxt); setCircForm(null); }}>Guardar</button>
                    </div>
                  )}
                  {!prob && probForm === c.codigo && (
                    <div className="fb-cable-form">
                      <input className="fb-input" aria-label={`Problema en ${c.codigo}`} placeholder="¿Qué pasa con este cable?" maxLength={300}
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
        );
      })}

      <p className="fb-aviso-mini">Vista interior · puertas abiertas — Edificio ficticio: el trabajo real sigue el MOP oficial del sitio.</p>
    </section>
  );
}
