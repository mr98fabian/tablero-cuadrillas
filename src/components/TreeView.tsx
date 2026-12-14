import {
  BaseEdge, Handle, MiniMap, Position, ReactFlow, ReactFlowProvider, useNodesState, useOnViewportChange, useReactFlow,
  type Edge, type EdgeProps, type Node, type NodeProps, type Viewport,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Tally } from '../lib/alerts';
import { moved, shouldHide } from '../lib/chromeAutoHide';
import { branchSet, descendants, headcount, initials, kidsOf, ratio, resolveTarget, parentKey } from '../lib/counts';
import { computeLayout } from '../lib/layout';
import { BENCH, isCrew, type Layers, type Person } from '../lib/types';
import { PHONE, useStore, useT } from '../store';
import { AlertTally, BuildingDot, CertSummary, SpanBadge } from './Badges';
import { useCanEdit } from './Chrome';
import { currentBlockers, useChromeHide } from './ChromeHide';
import { buildingColor, buildingsOf, useIsMobile, useModel } from './hooks';
import { Icon } from './Icon';

interface CardData extends Record<string, unknown> {
  person: Person | null;
  count: number;
  crews: number;
  jm: number;
  apr: number;
  tally?: Tally;
  layers: Layers;
  bcolor: string;
  dim: boolean;
  lift: boolean;
  drop: boolean;
  dragN: number | null;
  collapsed: boolean;
  hasKids: boolean;
  selected: boolean;
  pinned: boolean;
  canDrag: boolean;
}

type CardNode = Node<CardData>;

function tilt(e: React.MouseEvent<HTMLDivElement>) {
  const el = e.currentTarget;
  const r = el.getBoundingClientRect();
  const x = (e.clientX - r.left) / r.width - 0.5;
  const y = (e.clientY - r.top) / r.height - 0.5;
  el.style.setProperty('--ry', `${x * 7}deg`);
  el.style.setProperty('--rx', `${-y * 7}deg`);
}
function untilt(e: React.MouseEvent<HTMLDivElement>) {
  e.currentTarget.style.setProperty('--ry', '0deg');
  e.currentTarget.style.setProperty('--rx', '0deg');
}

const Card = memo(function Card({ id, data }: NodeProps<CardNode>) {
  const t = useT();
  const select = useStore((s) => s.select);
  const toggle = useStore((s) => s.toggleCollapsed);
  const p = data.person;
  const cls = ['card', data.dim && 'dim', data.lift && 'lift', data.drop && 'drop', data.selected && 'sel'];

  if (!p) {
    return (
      <div className={[...cls, 'r-bench'].filter(Boolean).join(' ')}>
        <Handle type="source" position={Position.Bottom} id="s" className="h-stack" />
        <Handle type="source" position={Position.Right} id="r" />
        <button className="card-main nodrag" onClick={() => select(BENCH)}>
          <span className="avatar"><Icon name="users" /></span>
          <span className="card-text">
            <span className="name">{t('bench')}</span>
            <span className="role">{t('benchHint')}</span>
          </span>
          <span className="count">{data.count}</span>
        </button>
      </div>
    );
  }

  const crew = isCrew(p.role);
  cls.push(`r-${p.role}`, !!p.vacant && 'vacant');
  return (
    <div className={cls.filter(Boolean).join(' ')} onMouseMove={tilt} onMouseLeave={untilt}>
      <Handle type="target" position={Position.Top} id="t" />
      <Handle type="target" position={Position.Left} id="l" />
      <Handle type="source" position={Position.Bottom} id="b" />
      <Handle type="source" position={Position.Bottom} id="s" className="h-stack" />
      <Handle type="source" position={Position.Right} id="r" />
      {data.canDrag && (
        <span className="drag-handle" title={t('dragHint')}>
          <Icon name="grip" size={18} />
          <span className="sr">{t('dragHint')}</span>
        </span>
      )}
      <button className="card-main nodrag" onClick={() => tapCard(id, p.role)}>
        <span className="avatar">{p.vacant ? '+' : initials(p.name)}</span>
        <span className="card-text">
          <span className="name">
            {p.vacant ? t('vacant') : p.name}
            {data.pinned && <span className="chip pin">{t('myBranchChip')}</span>}
          </span>
          <span className="role">
            {t(`role_${p.role}`)}
            {p.title ? ` · ${p.title}` : ''}
            {p.role === 'apprentice' && !p.vacant && <span className="chip">APR</span>}
            {p.vacant && <span className="chip">{t('openSpot')}</span>}
          </span>
        </span>
        {!crew && <span className="count" aria-label={t('nPeople', { n: data.count })}>{data.count}</span>}
      </button>
      <div className="card-rows">
        {data.layers.counts && !crew && !p.vacant && (
          <div className="card-row">
            {p.role === 'foreman' ? (
              <>
                <span className="num">JM {data.jm} : APR {data.apr}</span>
                <SpanBadge n={data.count} />
              </>
            ) : (
              <span className="num">{t('nPeople', { n: data.count })} · {t('nCrews', { n: data.crews })}</span>
            )}
          </div>
        )}
        {data.layers.alerts && (!p.vacant || p.role === 'foreman') && <div className="card-row"><AlertTally tally={data.tally} /></div>}
        {data.layers.building && <div className="card-row"><BuildingDot color={data.bcolor} building={p.building} /></div>}
        {data.layers.certs && !p.vacant && p.role !== 'jefatura' && <div className="card-row"><CertSummary p={p} /></div>}
      </div>
      {!crew && (
        <button className="collapse nodrag" disabled={!data.hasKids} aria-expanded={data.hasKids ? !data.collapsed : undefined} onClick={() => toggle(id)}>
          <Icon name={data.collapsed ? 'right' : 'down'} size={18} />
          {!data.hasKids ? t('noOneBelow') : data.collapsed ? t('showN', { n: data.count }) : t('hideN', { n: data.count })}
        </button>
      )}
      {data.dragN !== null && data.dragN > 0 && <span className="drag-badge">{t('plusPeople', { n: data.dragN })}</span>}
    </div>
  );
});

/** Tocar a alguien lo abre; en el teléfono, tocar un super o GF además vuela la cámara a su rama. */
function tapCard(id: string, role: Person['role']) {
  const s = useStore.getState();
  s.select(id);
  if ((role === 'jefatura' || role === 'super' || role === 'gf') && (s.orient === 'h' || window.matchMedia(PHONE).matches)) s.set({ scopeId: id });
}

const nodeTypes = { card: Card };

type CamNode = { id: string; ax: number; ay: number; w: number; lane?: number; head?: boolean };
/**
 * Teléfono: el carril del objetivo ocupa ~86 % del ancho (se asoma el siguiente super),
 * a escala legible; el objetivo queda arriba, a `top` px del borde.
 */
function laneCam(ns: CamNode[], id: string | null, width: number, top = 16) {
  const n = (id && ns.find((x) => x.id === id)) || ns[0]!;
  const lane = ns.filter((x) => x.lane === n.lane);
  const minX = Math.min(...lane.map((x) => x.ax));
  const maxX = Math.max(...lane.map((x) => x.ax + x.w));
  const zoom = Math.max(1, Math.min(2, (width * 0.86) / (maxX - minX)));
  // Si el objetivo es el super de arriba del carril y la jefatura está encima, se ve también la jefatura.
  const laneTop = Math.min(...lane.map((x) => x.ay));
  const heads = ns.filter((x) => x.head && x.ax < maxX && x.ax + x.w > minX);
  const anchor = n.ay === laneTop && heads.length ? Math.min(...heads.map((h) => h.ay)) : n.ay;
  return { x: 12 - minX * zoom, y: top - anchor * zoom, zoom };
}
/**
 * Horizontal: el objetivo arriba a la izquierda a escala real (tarjetas de 64 px o más),
 * con su rama extendiéndose a la derecha y hacia abajo.
 */
function rowCam(ns: CamNode[], id: string | null, box: { width: number; height: number }, top = 16) {
  const n = (id && ns.find((x) => x.id === id)) || ns[0]!;
  const zoom = box.width >= 1100 ? 0.9 : 1;
  return { x: 12 - n.ax * zoom, y: top - n.ay * zoom, zoom };
}
/** Teléfono, "Ver todo": todos los supers lado a lado a lo ancho, empezando arriba. */
function allCam(ns: CamNode[], width: number) {
  const minX = Math.min(...ns.map((x) => x.ax));
  const maxX = Math.max(...ns.map((x) => x.ax + x.w));
  const zoom = Math.max(0.15, (width - 24) / (maxX - minX));
  return { x: 12 - minX * zoom, y: 16 - Math.min(...ns.map((x) => x.ay)) * zoom, zoom };
}

/** Codo simple: baja desde el foreman y entra por la izquierda de la tarjeta. */
function ElbowEdge({ sourceX, sourceY, targetX, targetY }: EdgeProps) {
  const r = Math.min(8, Math.abs(targetX - sourceX));
  return <BaseEdge path={`M ${sourceX} ${sourceY} V ${targetY - r} Q ${sourceX} ${targetY} ${sourceX + r} ${targetY} H ${targetX}`} />;
}
const edgeTypes = { elbow: ElbowEdge };

function Parallax() {
  const grid = useRef<HTMLDivElement>(null);
  const glow = useRef<HTMLDivElement>(null);
  useOnViewportChange({
    onChange: ({ x, y, zoom }) => {
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      const cell = 56;
      if (grid.current) grid.current.style.transform = `translate3d(${(x * 0.45) % cell}px, ${(y * 0.45) % cell}px, 0)`;
      if (glow.current) glow.current.style.transform = `translate3d(${x * 0.14}px, ${y * 0.14}px, 0) scale(${1 + (zoom - 1) * 0.12})`;
    },
  });
  return (
    <div className="parallax" aria-hidden="true">
      <div className="px-glow" ref={glow} />
      <div className="px-grid" ref={grid} />
    </div>
  );
}

function Flow() {
  const t = useT();
  const mobile = useIsMobile();
  const canEdit = useCanEdit();
  const { people, tree, roll } = useModel();
  const layers = useStore((s) => s.layers);
  const collapsedArr = useStore((s) => s.collapsed);
  const scopeId = useStore((s) => s.scopeId);
  const focusId = useStore((s) => s.focusId);
  const selectedId = useStore((s) => s.selectedId);
  const pinnedId = useStore((s) => s.pinnedId);
  const centerOn = useStore((s) => s.centerOn);
  const movePerson = useStore((s) => s.movePerson);
  const select = useStore((s) => s.select);
  const rf = useReactFlow();
  const [drag, setDrag] = useState<{ id: string; target: string | null; hit: string | null } | null>(null);
  const [dragging, setDragging] = useState(false);
  // Teléfono: al panear/pellizcar el tablero (gesto del usuario, pasado el umbral) se ocultan las opciones.
  const panFrom = useRef<{ x: number; y: number } | null>(null);
  const onMoveStart = (e: MouseEvent | TouchEvent | null, vp: Viewport) => {
    panFrom.current = e ? { x: vp.x, y: vp.y } : null;
  };
  const onMove = (e: MouseEvent | TouchEvent | null, vp: Viewport) => {
    const from = panFrom.current;
    if (!from || useChromeHide.getState().hidden) return;
    if (shouldHide({ mobile, userGesture: !!e, distance: moved(from, vp), blockers: currentBlockers(dragging) })) {
      useChromeHide.getState().hide();
      panFrom.current = null;
    }
  };

  const collapsed = useMemo(() => new Set(collapsedArr), [collapsedArr]);
  const orient = useStore((s) => s.orient);
  const horiz = orient === 'h';
  const lay = useMemo(
    () => computeLayout(tree, { collapsed, scopeId, layers, vertical: mobile, horizontal: horiz }),
    [tree, collapsed, scopeId, layers, mobile, horiz],
  );
  const branch = useMemo(() => (focusId ? branchSet(tree, focusId) : null), [tree, focusId]);
  const buildings = useMemo(() => buildingsOf(people), [people]);

  const built = useMemo<CardNode[]>(
    () =>
      lay.nodes.map((n) => {
        const p = n.id === BENCH ? null : tree.byId.get(n.id)!;
        const r = p && p.role === 'foreman' ? ratio(tree, p.id) : { jm: 0, apr: 0 };
        return {
          id: n.id,
          type: 'card',
          position: { x: n.x, y: n.y },
          parentId: n.parent,
          width: n.w,
          height: n.h,
          draggable: canEdit && !mobile && !!p && p.role !== 'super' && p.role !== 'jefatura',
          dragHandle: '.drag-handle',
          selectable: false,
          zIndex: p && isCrew(p.role) ? 2 : 1,
          data: {
            person: p,
            count: headcount(tree, n.id),
            crews: p && !isCrew(p.role) ? descendants(tree, p.id).filter((x) => x.role === 'foreman').length : 0,
            jm: r.jm,
            apr: r.apr,
            tally: roll.get(n.id),
            layers,
            bcolor: p ? buildingColor(buildings, p.building) : '',
            dim: !!branch && !branch.has(n.id),
            lift: !!branch && branch.has(n.id),
            drop: false,
            dragN: null,
            collapsed: collapsed.has(n.id),
            hasKids: kidsOf(tree, n.id).length > 0,
            selected: selectedId === n.id,
            pinned: pinnedId === n.id,
            canDrag: canEdit && !mobile && !!p && p.role !== 'super' && p.role !== 'jefatura',
          },
        };
      }),
    [lay, tree, roll, layers, buildings, branch, collapsed, selectedId, pinnedId, mobile, canEdit],
  );

  const [nodes, setNodes, onNodesChange] = useNodesState<CardNode>([]);
  useEffect(() => setNodes(built), [built, setNodes]);

  // Resalta destino y anuncia cuánta gente viaja con la persona arrastrada.
  const shown = useMemo(() => {
    if (!drag) return nodes;
    const n = headcount(tree, drag.id);
    return nodes.map((x) =>
      x.id === drag.target || x.id === drag.id ? { ...x, data: { ...x.data, drop: x.id === drag.target, dragN: x.id === drag.id ? n : null } } : x,
    );
  }, [nodes, drag, tree]);

  const edges = useMemo<Edge[]>(
    () =>
      lay.edges.map((e) => {
        const on = !!branch && branch.has(e.source) && branch.has(e.target);
        return {
          id: e.id,
          source: e.source,
          target: e.target,
          sourceHandle: horiz ? 'r' : e.stack ? 's' : 'b',
          targetHandle: horiz ? 'l' : e.stack ? 'l' : 't',
          type: e.stack && !horiz ? 'elbow' : 'smoothstep',
          focusable: false,
          selectable: false,
          className: branch ? (on ? 'flow' : 'dim') : '',
        };
      }),
    [lay, branch, horiz],
  );

  const onNodeDrag = useCallback(
    (_: unknown, node: CardNode) => {
      const person = tree.byId.get(node.id);
      if (!person) return;
      const cur = parentKey(tree.byId, person);
      let target: string | null = null;
      let hit: string | null = null;
      for (const h of rf.getIntersectingNodes(node)) {
        if (h.id === node.id) continue;
        const res = resolveTarget(tree, person, h.id);
        if (res && res !== cur) {
          target = res;
          hit = h.id;
          break;
        }
      }
      setDrag((d) => (d && d.id === node.id && d.target === target ? d : { id: node.id, target, hit }));
    },
    [tree, rf],
  );

  const onNodeDragStop = useCallback(
    (_: unknown, node: CardNode) => {
      if (!canEdit) { setDrag(null); setDragging(false); return; }
      const target = drag?.id === node.id ? drag.target : null;
      setDrag(null);
      setDragging(false);
      if (target) movePerson(node.id, target);
      else setNodes(built); // fuera de un destino válido: no cambia nada, vuelve a su lugar
    },
    [drag, movePerson, built, setNodes, canEdit],
  );

  const layRef = useRef(lay);
  layRef.current = lay;
  const scopeRef = useRef(scopeId);
  scopeRef.current = scopeId;
  // "Ver todo" pedido a propósito (en horizontal, sin rama elegida se abre en el primer super).
  const wantAll = useRef(false);
  const fit = useCallback(() => {
    const ns = layRef.current.nodes;
    const box = document.querySelector('.tree')?.getBoundingClientRect();
    const target = scopeRef.current;
    if (horiz && ns.length && box) {
      if (!target && wantAll.current) return void rf.fitView({ duration: 500, padding: 0.04, minZoom: 0.04 });
      return void rf.setViewport(rowCam(ns, target, box), { duration: 500 });
    }
    if (!mobile || !ns.length || !box) return void rf.fitView({ duration: 500, padding: 0.12, maxZoom: 1 });
    // Teléfono: con rama elegida, vuela a ella legible; sin rama ("Ver todo"), todos los supers a lo ancho.
    void rf.setViewport(target ? laneCam(ns, target, box.width) : allCam(ns, box.width), { duration: 500 });
  }, [rf, mobile, horiz]);
  const setScope = useStore((s) => s.setScope);
  const seeAll = useCallback(() => {
    wantAll.current = true;
    if ((mobile || horiz) && scopeId !== null) setScope(null);
    else fit();
  }, [mobile, horiz, scopeId, setScope, fit]);
  // Encadra de nuevo cuando cambia la rama visible, ya con los nodos nuevos en pantalla.
  const needFit = useRef(true);
  useEffect(() => {
    needFit.current = true;
    if (scopeId) wantAll.current = false;
  }, [scopeId, horiz]);
  useEffect(() => {
    if (!needFit.current || !nodes.length) return;
    needFit.current = false;
    setTimeout(fit, 80);
  }, [nodes, fit, scopeId, horiz]);

  useEffect(() => {
    if (!centerOn) return;
    needFit.current = false; // centrar en la persona gana al encuadre general
    const id = setTimeout(() => {
      const all = computeLayout(tree, { collapsed, scopeId, layers, vertical: mobile, horizontal: horiz }).nodes;
      const n = all.find((x) => x.id === centerOn.id);
      const box = document.querySelector('.tree')?.getBoundingClientRect();
      if (!n) return;
      if (horiz && box) {
        void rf.setViewport(rowCam(all, n.id, box, Math.round(box.height * 0.15)), { duration: 600 });
      } else if (mobile && box) {
        // Arriba de la pantalla, para que la hoja de la persona no la tape.
        void rf.setViewport(laneCam(all, n.id, box.width, Math.round(box.height * 0.12)), { duration: 600 });
      } else rf.setCenter(n.ax + n.w / 2, n.ay + n.h / 2, { zoom: 1, duration: 600 });
    }, 80);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [centerOn]);

  return (
    <div className={'tree' + (dragging ? ' dragging' : '') + (branch ? ' focused' : '')}>
      <Parallax />
      <ReactFlow
        nodes={shown}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onNodeDragStart={() => setDragging(true)}
        onNodeDrag={onNodeDrag}
        onNodeDragStop={onNodeDragStop}
        onPaneClick={() => select(null)}
        onMoveStart={onMoveStart}
        onMove={onMove}
        onMoveEnd={() => { panFrom.current = null; }}
        nodesConnectable={false}
        nodesFocusable={false}
        edgesFocusable={false}
        elementsSelectable={false}
        deleteKeyCode={null}
        minZoom={horiz ? 0.04 : mobile ? 0.15 : 0.12}
        maxZoom={mobile ? 2 : 1.6}
        proOptions={{ hideAttribution: true }}
        onlyRenderVisibleElements={people.length > 150}
      >
        {!mobile && (
          <MiniMap
            pannable
            zoomable
            ariaLabel={t('minimap')}
            nodeColor={(n) => {
              const p = (n.data as CardData).person;
              return !p ? '#6b5a60' : p.role === 'jefatura' ? '#4d0018' : p.role === 'super' ? '#850129' : p.role === 'gf' ? '#a3133b' : p.role === 'foreman' ? '#C21847' : '#8a787d';
            }}
            maskColor="rgba(15,10,12,.55)"
          />
        )}
      </ReactFlow>
      <div className="zoom-ctl">
        <button className="btn" onClick={() => rf.zoomIn({ duration: 200 })}><Icon name="zoomIn" /> {t('zoomIn')}</button>
        <button className="btn" onClick={() => rf.zoomOut({ duration: 200 })}><Icon name="zoomOut" /> {t('zoomOut')}</button>
        <button className="btn" onClick={seeAll}><Icon name="fit" /> {t('fitAll')}</button>
      </div>
      {drag && (
        <div className="drag-hint" role="status">
          {drag.target ? t('dropOk', { name: drag.target === BENCH ? t('bench') : (tree.byId.get(drag.target)?.vacant ? t('vacant') : tree.byId.get(drag.target)?.name ?? '') }) : t('dropNone')}
        </div>
      )}
    </div>
  );
}

export function TreeView() {
  return (
    <ReactFlowProvider>
      <Flow />
    </ReactFlowProvider>
  );
}
