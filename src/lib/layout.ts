import * as dagre from '@dagrejs/dagre';
import { kidsOf, type Tree } from './counts';
import { BENCH, ROOT, isCrew, type Layers, type Person } from './types';

export interface LNode {
  id: string;
  /** Posición relativa al padre visual (o absoluta si no tiene). */
  x: number;
  y: number;
  w: number;
  h: number;
  parent?: string;
  /** Teléfono: carril (un super por carril) al que pertenece. */
  lane?: number;
  /** Teléfono: tarjeta de jefatura, arriba de los carriles. */
  head?: boolean;
  /** Posición absoluta en el lienzo. */
  ax: number;
  ay: number;
}

export interface LEdge {
  id: string;
  source: string;
  target: string;
  stack: boolean;
}

const ROW = 26;
const INDENT = 28;
const GAP = 8;
export const BENCH_W = 260;
export const BENCH_H = 84;

/** Tamaño de tarjeta según nivel y capas activas. */
export function cardSize(p: Person, layers: Layers) {
  const crew = isCrew(p.role);
  const w = p.role === 'super' || p.role === 'jefatura' ? 280 : crew ? 240 : 264;
  let rows = 0;
  if (!p.vacant) {
    if (layers.counts && !crew) rows++;
    if (layers.alerts) rows++;
    if (layers.certs && p.role !== 'jefatura') rows++;
  } else if (layers.alerts && p.role === 'foreman') rows++;
  if (layers.building) rows++;
  const base = crew ? 64 : 116;
  return { w, h: base + rows * ROW + (rows ? 6 : 0) };
}

export function computeLayout(
  t: Tree,
  opts: { collapsed: Set<string>; scopeId: string | null; layers: Layers; vertical?: boolean; horizontal?: boolean },
): { nodes: LNode[]; edges: LEdge[] } {
  const { collapsed, scopeId, layers } = opts;
  if (opts.horizontal) return rowLayout(t, opts);
  if (opts.vertical) return laneLayout(t, opts);
  const nodes: LNode[] = [];
  const edges: LEdge[] = [];
  const g = new dagre.graphlib.Graph();
  g.setGraph({ rankdir: 'TB', nodesep: 44, ranksep: 70, marginx: 0, marginy: 0 });
  g.setDefaultEdgeLabel(() => ({}));

  const upper: Person[] = [];
  const walk = (p: Person) => {
    const s = cardSize(p, layers);
    upper.push(p);
    g.setNode(p.id, { width: p.role === 'foreman' ? s.w + INDENT : s.w, height: s.h });
    if (collapsed.has(p.id) || p.role === 'foreman') return;
    for (const k of kidsOf(t, p.id)) {
      g.setEdge(p.id, k.id);
      edges.push({ id: `${p.id}>${k.id}`, source: p.id, target: k.id, stack: false });
      walk(k);
    }
  };

  let showBench = scopeId === null || scopeId === BENCH;
  if (scopeId && scopeId !== BENCH) {
    const p = t.byId.get(scopeId);
    if (p && !isCrew(p.role)) walk(p);
    else showBench = !p;
  } else if (scopeId === null) {
    for (const s of kidsOf(t, ROOT)) walk(s);
  }
  if (upper.length) dagre.layout(g);

  let maxRight = 0;
  for (const p of upper) {
    const n = g.node(p.id);
    const s = cardSize(p, layers);
    const x = n.x - n.width / 2;
    const y = n.y - n.height / 2;
    nodes.push({ id: p.id, x, y, w: s.w, h: s.h, ax: x, ay: y });
    maxRight = Math.max(maxRight, x + n.width);
  }

  // Cuadrillas: columna apilada debajo de su foreman.
  const stack = (ownerId: string, ox: number, oy: number, list: Person[], parentId: string, depth: number, cursor: { y: number }) => {
    for (const k of list) {
      const s = cardSize(k, layers);
      const x = INDENT * depth;
      nodes.push({ id: k.id, x, y: cursor.y, w: s.w, h: s.h, parent: ownerId, ax: ox + x, ay: oy + cursor.y });
      edges.push({ id: `${parentId}>${k.id}`, source: parentId, target: k.id, stack: true });
      cursor.y += s.h + GAP;
      if (!collapsed.has(k.id)) stack(ownerId, ox, oy, kidsOf(t, k.id), k.id, depth + 1, cursor);
    }
  };
  for (const p of upper) {
    if (p.role !== 'foreman' || collapsed.has(p.id)) continue;
    const me = nodes.find((n) => n.id === p.id)!;
    stack(p.id, me.x, me.y, kidsOf(t, p.id), p.id, 1, { y: me.h + GAP + 4 });
  }

  if (showBench) {
    const bx = upper.length ? maxRight + 90 : 0;
    nodes.push({ id: BENCH, x: bx, y: 0, w: BENCH_W, h: BENCH_H, ax: bx, ay: 0 });
    if (!collapsed.has(BENCH)) stack(BENCH, bx, 0, kidsOf(t, BENCH), BENCH, 1, { y: BENCH_H + GAP + 4 });
  }
  return { nodes, edges };
}

/**
 * Teléfono: un carril por super, lado a lado (se panea en horizontal entre supers).
 * Dentro de cada carril la rama baja en vertical: super → GF → foremen → cuadrilla,
 * con líneas de árbol en escalón. Las tarjetas angostan un poco por nivel para que el
 * carril mida siempre lo mismo y quepa a lo ancho de la pantalla a escala legible.
 */
export const LANE_W = 300;
export const LANE_GAP = 28;
const STEP = 20;
const LANE_GAP_Y = 12;

function laneLayout(t: Tree, opts: { collapsed: Set<string>; layers: Layers }) {
  const { collapsed, layers } = opts;
  const nodes: LNode[] = [];
  const edges: LEdge[] = [];
  let lane = 0;
  // Jefatura arriba (sobre el primer carril); los supers en fila debajo, un carril cada uno.
  const heads = kidsOf(t, ROOT);
  let top = 0;
  heads.forEach((h, i) => {
    const s = cardSize(h, layers);
    const x = i * (LANE_W + LANE_GAP);
    nodes.push({ id: h.id, x, y: 0, w: LANE_W, h: s.h, ax: x, ay: 0, head: true });
    top = Math.max(top, s.h + 40);
  });
  const run = (rootId: string, root: { h: number } | null, kids: () => Person[], head: string | null) => {
    const x0 = lane * (LANE_W + LANE_GAP);
    let y = top;
    const put = (id: string, depth: number, h: number, parent: string | null, stack = true) => {
      const x = x0 + STEP * depth;
      nodes.push({ id, x, y, w: LANE_W - STEP * depth, h, ax: x, ay: y, lane });
      if (parent) edges.push({ id: `${parent}>${id}`, source: parent, target: id, stack });
      y += h + LANE_GAP_Y;
    };
    const walk = (p: Person, depth: number, parent: string | null) => {
      put(p.id, depth, cardSize(p, layers).h, parent);
      if (!collapsed.has(p.id)) for (const k of kidsOf(t, p.id)) walk(k, Math.min(depth + 1, 3), p.id);
    };
    if (root) {
      put(rootId, 0, root.h, null);
      if (!collapsed.has(rootId)) for (const k of kids()) walk(k, 1, rootId);
    } else {
      const p = t.byId.get(rootId)!;
      put(p.id, 0, cardSize(p, layers).h, head, false);
      if (!collapsed.has(p.id)) for (const k of kidsOf(t, p.id)) walk(k, 1, p.id);
    }
    lane++;
  };
  for (const h of heads) {
    if (h.role !== 'jefatura') run(h.id, null, () => [], null);
    else if (!collapsed.has(h.id)) for (const sup of kidsOf(t, h.id)) run(sup.id, null, () => [], h.id);
  }
  if (kidsOf(t, BENCH).length) run(BENCH, { h: BENCH_H }, () => kidsOf(t, BENCH), null);
  return { nodes, edges };
}

/**
 * Horizontal (izquierda → derecha): cada nivel es una columna (super, GF, foreman, cuadrilla).
 * Cada jefe queda alineado arriba con su primer subordinado, así una rama se lee de izquierda
 * a derecha en una sola franja y bajando se pasa al siguiente super.
 */
const COL_W = 280;
const COL_GAP = 56;
const ROW_GAP = 10;
const ROOT_GAP = 36;

function rowLayout(t: Tree, opts: { collapsed: Set<string>; layers: Layers }) {
  const { collapsed, layers } = opts;
  const nodes: LNode[] = [];
  const edges: LEdge[] = [];
  let lane = 0;
  const walk = (id: string, p: Person | null, depth: number, parent: string | null, y: number): number => {
    const s = p ? cardSize(p, layers) : { w: BENCH_W, h: BENCH_H };
    const x = depth * (COL_W + COL_GAP);
    nodes.push({ id, x, y, w: s.w, h: s.h, ax: x, ay: y, lane });
    if (parent) edges.push({ id: `${parent}>${id}`, source: parent, target: id, stack: false });
    let cy = y;
    if (!collapsed.has(id)) for (const k of kidsOf(t, id)) cy = walk(k.id, k, depth + 1, id, cy);
    return Math.max(y + s.h + ROW_GAP, cy);
  };
  let y = 0;
  for (const s of kidsOf(t, ROOT)) {
    y = walk(s.id, s, 0, null, y) + ROOT_GAP;
    lane++;
  }
  if (kidsOf(t, BENCH).length) walk(BENCH, null, 0, null, y);
  return { nodes, edges };
}
