import QRCode from 'qrcode';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import logo from '../assets/mmr-logo-color.png';
import { descendants, headcount, kidsOf, pathTo, superOf, type Tree } from '../lib/counts';
import { BENCH, ROOT, isCrew, type Person } from '../lib/types';
import { useStore, useT } from '../store';
import { useModel } from './hooks';
import { Icon } from './Icon';
import { Sheet } from './Sheet';

type Format = 'list' | 'tree';
type Scope = { kind: 'all' } | { kind: 'super'; id: string } | { kind: 'foreman'; id: string };
type T = ReturnType<typeof useT>;

/** Ancho útil de una hoja carta vertical menos márgenes de 10 mm ≈ 740 px (en papel se ajusta solo). */
const TREE_W = 740;
const LIST_W = 760;
const COMB_PAD = 14; // sangría donde corre la línea vertical del "peine"
const GAP = 8;

const nm = (t: T, p: Person) => (p.vacant ? t('vacant') : p.name);

/** Gente dentro del alcance: los foremen que entran y si va Sin asignar. */
function scopeForemen(tree: Tree, scope: Scope): Person[] {
  const all = [...tree.byId.values()].filter((p) => p.role === 'foreman');
  if (scope.kind === 'foreman') return all.filter((f) => f.id === scope.id);
  if (scope.kind === 'super') return all.filter((f) => pathTo(tree, f.id).some((a) => a.id === scope.id));
  return all;
}

/* ───────── Encabezado común: logo, título, alcance, fecha/hora, QR. Nunca teléfonos. ───────── */
function PrintHeader({ label, qr, url }: { label: string; qr: string; url: string }) {
  const t = useT();
  const lang = useStore((s) => s.lang);
  const draft = useStore((s) => !!s.draft);
  const now = useMemo(() => new Date().toLocaleString(lang === 'es' ? 'es-US' : 'en-US', { dateStyle: 'full', timeStyle: 'short' }), [lang]);
  return (
    <>
      {draft && <div className="pdraft">{t('draftBanner')}</div>}
      <div className="poster-head">
        <img src={logo} alt="MMR" />
        <div className="grow">
          <h1>{t('appTitle')}</h1>
          <p>Project Frontier · {label}</p>
          <p className="stamp">{t('printedOn')} {now}</p>
        </div>
        {qr && (
          <div className="qr">
            <img src={qr} alt={t('qrAlt')} />
            <span>{t('qrCaption')}</span>
            <span className="url">{url.split(/(?<=[/?=&])/).map((part, i) => <span key={i}>{part}<wbr /></span>)}</span>
          </div>
        )}
      </div>
    </>
  );
}

/* ───────── Lista (el póster de siempre, ahora con alcance) ───────── */
function ListDoc({ scope, header }: { scope: Scope; header: ReactNode }) {
  const t = useT();
  const orient = useStore((s) => s.orient);
  const { tree } = useModel();
  const foremen = scopeForemen(tree, scope);
  const byGf = new Map<string, Person[]>();
  for (const f of foremen) {
    const gf = pathTo(tree, f.id).pop();
    const k = gf ? gf.id : '';
    byGf.set(k, [...(byGf.get(k) ?? []), f]);
  }
  const bench = scope.kind === 'all' ? kidsOf(tree, BENCH).filter((p) => !p.vacant) : [];
  return (
    <div className={'poster' + (orient === 'h' ? ' h' : '')} style={{ width: LIST_W }}>
      {header}
      {[...byGf.entries()].map(([gfId, list]) => {
        const gf = tree.byId.get(gfId);
        const sup = gf ? pathTo(tree, gf.id).pop() : undefined;
        return (
          <section key={gfId} className="poster-gf">
            <h2>
              {gf ? `GF ${nm(t, gf)}` : t('bench')}
              {sup && <small> · Super {nm(t, sup)}</small>}
              {gf && <small> · {t('nPeople', { n: headcount(tree, gf.id) })}</small>}
            </h2>
            <div className="poster-grid">
              {list.map((f) => (
                <div key={f.id} className="poster-crew">
                  <h3>
                    <span>{nm(t, f)}</span>
                    <b>{headcount(tree, f.id)}</b>
                  </h3>
                  <p className="pmeta">{t('role_foreman')}{f.building ? ` · ${t('bldg')} ${f.building}` : ''}</p>
                  <ul>
                    {kidsOf(tree, f.id).map((c) => (
                      <li key={c.id} className={c.vacant ? 'vac' : ''}>
                        <span>{nm(t, c)}</span>
                        <em>{c.role === 'apprentice' ? 'APR' : 'JM'}</em>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </section>
        );
      })}
      {bench.length > 0 && (
        <section className="poster-gf">
          <h2>{t('bench')} <small>· {bench.length}</small></h2>
          <ul className="poster-bench">{bench.map((p) => <li key={p.id}>{p.name} <em>{t(`role_${p.role}`)}</em></li>)}</ul>
        </section>
      )}
    </div>
  );
}

/* ───────── Árbol imprimible ───────── */
function PBox({ p, extra, full }: { p: Person; extra?: ReactNode; full?: boolean }) {
  const t = useT();
  const { tree } = useModel();
  return (
    <div className={'pbox l-' + p.role + (p.vacant ? ' vac' : '') + (full ? ' pfull' : '')}>
      <b className="pn">{nm(t, p)}</b>
      <span className="pr">
        {t(`role_${p.role}`)}
        {p.title ? ` · ${p.title}` : ''}
        {p.building && p.role !== 'jefatura' ? ` · ${t('bldg')} ${p.building}` : ''}
      </span>
      {!isCrew(p.role) && <span className="pc">{t('nPeople', { n: headcount(tree, p.id) })}</span>}
      {extra}
    </div>
  );
}

/** Foreman y su cuadrilla en un solo bloque que nunca se parte entre páginas. */
function ForemanBlock({ f, wide, roomy }: { f: Person; wide?: boolean; roomy?: boolean }) {
  const t = useT();
  const { tree } = useModel();
  const crew = kidsOf(tree, f.id);
  const jm = crew.filter((c) => !c.vacant && c.role === 'journeyman').length;
  const apr = crew.filter((c) => !c.vacant && c.role === 'apprentice').length;
  return (
    <div className={'pfore' + (wide ? ' wide' : '') + (roomy ? ' roomy' : '')}>
      <PBox p={f} extra={<span className="pc">JM {jm} : APR {apr}</span>} />
      <ul className="pcrew">
        {crew.map((c) => (
          <li key={c.id} className={c.vacant ? 'vac' : ''}>
            <span>{nm(t, c)}</span>
            <em>{c.vacant ? '—' : c.role === 'apprentice' ? 'APR' : 'JM'}</em>
          </li>
        ))}
        {!crew.length && <li className="vac"><span>{t('noOneBelow')}</span></li>}
      </ul>
    </div>
  );
}

/**
 * "Peine" vertical: el jefe arriba a lo ancho; debajo, sus subordinados en filas de k columnas.
 * Una línea baja por la izquierda (espina) y de ella sale una barra por fila con un tramo a cada
 * caja. Así una rama ancha se envuelve en varias filas y el árbol llena la hoja vertical.
 */
function Comb<P extends { id: string }>({ items, k, leaf, render }: { items: P[]; k: number; leaf?: boolean; render: (p: P) => ReactNode }) {
  if (!items.length) return null;
  const rows: P[][] = [];
  for (let i = 0; i < items.length; i += k) rows.push(items.slice(i, i + k));
  return (
    <div className="comb">
      {rows.map((row, i) => (
        <div
          key={i}
          className={'crow' + (i === rows.length - 1 ? ' last' : '')}
          style={{ gridTemplateColumns: `repeat(${k}, minmax(0, 1fr))`, ['--bus' as string]: `${100 - ((row.length - 1) * 100) / k - 50 / k}%` }}
        >
          {row.map((p) => (
            <div key={p.id} className={'ccell' + (leaf ? ' leaf' : '')}>{render(p)}</div>
          ))}
        </div>
      ))}
    </div>
  );
}

/** Ancho de cada columna dentro de un peine de k columnas que mide `w`. */
const colW = (w: number, k: number) => (w - COMB_PAD - (k - 1) * GAP) / k;
/** Cuántos foremen por fila caben con holgura en un ancho dado (máx. 3). */
const foremenPerRow = (w: number) => (w >= 520 ? 3 : w >= 330 ? 2 : 1);

/** Un super completo en vertical: super a lo ancho → GFs en fila → foremen en columnas que envuelven. */
function SuperTree({ s }: { s: Person }) {
  const { tree } = useModel();
  const gfs = kidsOf(tree, s.id);
  const k = Math.max(1, Math.min(gfs.length, 3));
  const gfW = colW(TREE_W, k);
  return (
    <div className="proot">
      <PBox p={s} full />
      <Comb
        items={gfs}
        k={k}
        render={(gf) => {
          const foremen = kidsOf(tree, gf.id);
          const k2 = foremenPerRow(gfW);
          return (
            <>
              <PBox p={gf} full />
              <Comb items={foremen} k={k2} leaf render={(f) => <ForemanBlock f={f} roomy={colW(gfW, k2) > 220} />} />
            </>
          );
        }}
      />
    </div>
  );
}

function TreeDoc({ scope, header }: { scope: Scope; header: ReactNode }) {
  const t = useT();
  const { tree } = useModel();
  const heads = kidsOf(tree, ROOT);
  const supers = heads.flatMap((h) => (h.role === 'super' ? [h] : kidsOf(tree, h.id).filter((s) => s.role === 'super')));
  const bench = kidsOf(tree, BENCH).filter((p) => !p.vacant);
  const vacants = [...tree.byId.values()].filter((p) => p.vacant).length;

  if (scope.kind === 'foreman') {
    const f = tree.byId.get(scope.id);
    if (!f) return null;
    return (
      <div className="pdoc ptdoc" style={{ width: TREE_W + 36 }}>
        {header}
        <section className="ppage">
          <p className="ppath">{pathTo(tree, f.id).map((a) => `${t(`role_${a.role}`)} ${nm(t, a)}`).join('  ›  ')}</p>
          <div className="pfit center"><ForemanBlock f={f} wide roomy /></div>
        </section>
      </div>
    );
  }

  if (scope.kind === 'super') {
    const s = tree.byId.get(scope.id);
    if (!s) return null;
    return (
      <div className="pdoc ptdoc" style={{ width: TREE_W + 36 }}>
        {header}
        <section className="ppage">
          <SuperTree s={s} />
        </section>
      </div>
    );
  }

  // Toda la gente: hoja 1 = resumen (jefatura + supers con conteos); luego una sección por super.
  return (
    <div className="pdoc ptdoc" style={{ width: TREE_W + 36 }}>
      {header}
      <section className="ppage">
        <h2 className="psec">{t('pSummary')}</h2>
        {heads.filter((h) => h.role === 'jefatura').map((h) => {
          const sups = kidsOf(tree, h.id);
          return (
            <div key={h.id} className="proot summary">
              <PBox p={h} full />
              <Comb
                items={sups}
                k={Math.max(1, Math.min(sups.length, 4))}
                leaf
                render={(s) => {
                  const below = descendants(tree, s.id);
                  return (
                    <PBox
                      p={s}
                      full
                      extra={<span className="pc">{t('pGfs', { n: below.filter((x) => x.role === 'gf').length })} · {t('pForemen', { n: below.filter((x) => x.role === 'foreman').length })}</span>}
                    />
                  );
                }}
              />
            </div>
          );
        })}
        <p className="pfoot">
          {t('bench')}: {bench.length} · {t('pVacants', { n: vacants })}
        </p>
      </section>
      {supers.map((s) => (
        <section key={s.id} className="ppage brk">
          <h2 className="psec">Super {nm(t, s)} · {t('nPeople', { n: headcount(tree, s.id) })}</h2>
          <SuperTree s={s} />
        </section>
      ))}
      {bench.length > 0 && (
        <section className="ppage brk">
          <h2 className="psec">{t('bench')} · {bench.length}</h2>
          <ul className="poster-bench">{bench.map((p) => <li key={p.id}>{p.name} <em>{t(`role_${p.role}`)}</em></li>)}</ul>
        </section>
      )}
    </div>
  );
}

/* ───────── Hoja de imprimir ───────── */
export function PosterSheet() {
  const t = useT();
  const set = useStore((s) => s.set);
  const scopeId = useStore((s) => s.scopeId);
  const checklist = useStore((s) => s.checklist);
  const { tree } = useModel();

  const supers = useMemo(() => [...tree.byId.values()].filter((p) => p.role === 'super').sort((a, b) => a.name.localeCompare(b.name)), [tree]);
  const foremenBySuper = useMemo(
    () =>
      supers.map((s) => [s, descendants(tree, s.id).filter((p) => p.role === 'foreman')] as const).filter(([, f]) => f.length),
    [supers, tree],
  );

  // Preselección: la rama enfocada (un GF se imprime con su super); si no hay, toda la gente.
  const initial = useMemo<Scope>(() => {
    const p = scopeId && scopeId !== BENCH ? tree.byId.get(scopeId) : undefined;
    if (p?.role === 'foreman') return { kind: 'foreman', id: p.id };
    const sup = p && p.role !== 'jefatura' ? superOf(tree, p.id) : null;
    return sup ? { kind: 'super', id: sup } : { kind: 'all' };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [format, setFormat] = useState<Format>('tree');
  const [scope, setScope] = useState<Scope>(initial);
  const [superPick, setSuperPick] = useState(initial.kind === 'super' ? initial.id : (supers[0]?.id ?? ''));
  const [forePick, setForePick] = useState(initial.kind === 'foreman' ? initial.id : (foremenBySuper[0]?.[1][0]?.id ?? ''));

  const label =
    scope.kind === 'all' ? t('pAll') : `${scope.kind === 'super' ? 'Super' : 'Foreman'} ${tree.byId.get(scope.id) ? nm(t, tree.byId.get(scope.id)!) : ''}`;
  const [qr, setQr] = useState('');
  const url = location.origin + location.pathname + (scope.kind !== 'all' ? `?rama=${encodeURIComponent(scope.id)}` : '');
  useEffect(() => {
    QRCode.toDataURL(url, { margin: 1, width: 220, color: { dark: '#000000', light: '#ffffff' } }).then(setQr, () => setQr(''));
  }, [url]);

  // La vista previa se achica para caber en la hoja (en papel sale a tamaño real).
  const box = useRef<HTMLDivElement>(null);
  const [pz, setPz] = useState(1);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const fitPreview = () => setPz(Math.min(1, (el.clientWidth - 2) / (format === 'tree' ? TREE_W + 36 : LIST_W)));
    fitPreview();
    const ro = new ResizeObserver(fitPreview);
    ro.observe(el);
    return () => ro.disconnect();
  }, [format]);

  const header = <PrintHeader label={label} qr={qr} url={url} />;
  const doc = format === 'tree' ? <TreeDoc scope={scope} header={header} /> : <ListDoc scope={scope} header={header} />;
  const print = () => {
    set({ checklist: { ...checklist, printed: true } });
    window.print();
  };
  const pick = (k: Scope['kind']) =>
    setScope(k === 'all' ? { kind: 'all' } : k === 'super' ? { kind: 'super', id: superPick } : { kind: 'foreman', id: forePick });

  return (
    <Sheet
      wide
      title={t('posterTitle')}
      onClose={() => set({ sheet: null })}
      footer={
        <button className="btn primary big" data-autofocus onClick={print}>
          <Icon name="print" /> {t('printNow')}
        </button>
      }
    >
      <section>
        <h3>{t('pFormat')}</h3>
        <div className="choice" role="group" aria-label={t('pFormat')}>
          <button className={'btn big' + (format === 'list' ? ' on' : '')} aria-pressed={format === 'list'} onClick={() => setFormat('list')}>
            <Icon name="list" /> {t('pList')}
          </button>
          <button className={'btn big' + (format === 'tree' ? ' on' : '')} aria-pressed={format === 'tree'} onClick={() => setFormat('tree')}>
            <Icon name="tree" /> {t('pTree')}
          </button>
        </div>
      </section>
      <section>
        <h3>{t('pScope')}</h3>
        <div className="choice three" role="group" aria-label={t('pScope')}>
          <button className={'btn big' + (scope.kind === 'all' ? ' on' : '')} aria-pressed={scope.kind === 'all'} onClick={() => pick('all')}>
            <Icon name="users" /> {t('pAll')}
          </button>
          <button className={'btn big' + (scope.kind === 'super' ? ' on' : '')} aria-pressed={scope.kind === 'super'} disabled={!supers.length} onClick={() => pick('super')}>
            <Icon name="tree" /> {t('pOneSuper')}
          </button>
          <button className={'btn big' + (scope.kind === 'foreman' ? ' on' : '')} aria-pressed={scope.kind === 'foreman'} disabled={!foremenBySuper.length} onClick={() => pick('foreman')}>
            <Icon name="pin" /> {t('pOneForeman')}
          </button>
        </div>
        {scope.kind === 'super' && (
          <label className="pick">
            <span>{t('pWhichSuper')}</span>
            <select value={superPick} onChange={(e) => { setSuperPick(e.target.value); setScope({ kind: 'super', id: e.target.value }); }}>
              {supers.map((s) => <option key={s.id} value={s.id}>{nm(t, s)} · {t('nPeople', { n: headcount(tree, s.id) })}</option>)}
            </select>
          </label>
        )}
        {scope.kind === 'foreman' && (
          <label className="pick">
            <span>{t('pWhichForeman')}</span>
            <select value={forePick} onChange={(e) => { setForePick(e.target.value); setScope({ kind: 'foreman', id: e.target.value }); }}>
              {foremenBySuper.map(([s, list]) => (
                <optgroup key={s.id} label={`Super ${nm(t, s)}`}>
                  {list.map((f) => <option key={f.id} value={f.id}>{nm(t, f)} · {t('nPeople', { n: headcount(tree, f.id) })}</option>)}
                </optgroup>
              ))}
            </select>
          </label>
        )}
      </section>
      <p className="hint">{format === 'tree' ? t('pTreeHint') : t('pListHint')}</p>
      <div className="poster-preview" ref={box}>
        <div style={{ zoom: pz, width: format === 'tree' ? TREE_W + 36 : LIST_W }}>{doc}</div>
      </div>
      {createPortal(
        <div className="poster-print">
          <style>{'@page { size: portrait; margin: 10mm; }'}</style>
          {doc}
        </div>,
        document.body,
      )}
    </Sheet>
  );
}
