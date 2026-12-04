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

/**
 * Hoja horizontal (carta/A4 menos márgenes de 10 mm): área útil común a las dos ≈ 980 × 718 px.
 * Cada hoja del árbol se mide a tamaño natural y luego se escala para llenar esa área.
 */
const PAGE_W = 980;
const PAGE_H = 718;
const DOC_PAD = 36;
const LIST_W = 760;
const NAT_FW = 150; // ancho natural de un bloque de foreman (antes de escalar)
const LI_GAP = 8; // separación entre ramas hermanas
const MAX_LEAVES = 6; // más foremen que esto en una hoja ya no cabe a ~9 pt: se pagina
const CAP = 2.4; // un árbol pequeño crece, pero no a lo absurdo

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
function PBox({ p, extra, leaf }: { p: Person; extra?: ReactNode; leaf?: boolean }) {
  const t = useT();
  const { tree } = useModel();
  return (
    <div className={'pbox l-' + p.role + (p.vacant ? ' vac' : '') + (leaf ? ' pleaf' : '')}>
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
function ForemanBlock({ f, wide }: { f: Person; wide?: boolean }) {
  const t = useT();
  const { tree } = useModel();
  const crew = kidsOf(tree, f.id);
  const jm = crew.filter((c) => !c.vacant && c.role === 'journeyman').length;
  const apr = crew.filter((c) => !c.vacant && c.role === 'apprentice').length;
  return (
    <div className={'pfore' + (wide ? ' wide' : '')}>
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

/* ───────── Árbol impreso: de arriba hacia abajo, una hoja horizontal llena por página ───────── */
type Plan = {
  key: string;
  kind: 'summary' | 'tree' | 'foreman' | 'bench';
  rootId?: string;
  /** Solo estos foremen (cuando una rama se reparte en varias hojas). */
  only?: string[];
  title?: string;
  header: boolean;
  leaves: number;
  /** Filas de la cuadrilla más larga en la hoja (para repartir el alto sobrante). */
  rows: number;
};
type Dim = { w: number; h: number; head: number };

/** Rama de arriba hacia abajo (opcionalmente limitada a algunos foremen). */
function TDTree({ p, only }: { p: Person; only?: Set<string> }) {
  const { tree } = useModel();
  if (p.role === 'foreman') return <ForemanBlock f={p} />;
  let kids = kidsOf(tree, p.id);
  if (only) kids = kids.filter((k) => (k.role === 'foreman' ? only.has(k.id) : descendants(tree, k.id).some((d) => only.has(d.id))));
  return (
    <>
      <PBox p={p} />
      {kids.length > 0 && (
        <ul>
          {kids.map((k) => (
            <li key={k.id}>{isCrew(k.role) ? <PBox p={k} /> : <TDTree p={k} only={only} />}</li>
          ))}
        </ul>
      )}
    </>
  );
}

/** Qué va en cada hoja. Un super cabe en una hoja si tiene hasta MAX_LEAVES foremen; si no, una hoja por GF (o por grupos de foremen). */
function makePlans(tree: Tree, scope: Scope, t: T): Plan[] {
  const fOf = (id: string) => descendants(tree, id).filter((p) => p.role === 'foreman');
  const superPlans = (s: Person, header: boolean): Plan[] => {
    const all = fOf(s.id);
    const base = `Super ${nm(t, s)} · ${t('nPeople', { n: headcount(tree, s.id) })}`;
    const rowsOf = (ids: string[]) => Math.max(0, ...ids.map((id) => kidsOf(tree, id).length));
    if (all.length <= MAX_LEAVES) return [{ key: s.id, kind: 'tree', rootId: s.id, title: header ? undefined : base, header, leaves: Math.max(1, all.length), rows: rowsOf(all.map((f) => f.id)) }];
    const chunks: { gf: Person | undefined; ids: string[] }[] = [];
    for (const gf of kidsOf(tree, s.id)) {
      const ids = fOf(gf.id).map((f) => f.id);
      for (let i = 0; i < ids.length; i += MAX_LEAVES) chunks.push({ gf, ids: ids.slice(i, i + MAX_LEAVES) });
    }
    return chunks.map((c, i) => ({
      key: `${s.id}:${i}`,
      kind: 'tree',
      rootId: s.id,
      only: c.ids,
      title: `${base} · GF ${c.gf ? nm(t, c.gf) : ''} (${i + 1}/${chunks.length})`,
      header: header && i === 0,
      leaves: c.ids.length,
      rows: rowsOf(c.ids),
    }));
  };
  if (scope.kind === 'foreman') return [{ key: scope.id, kind: 'foreman', rootId: scope.id, header: true, leaves: 1, rows: kidsOf(tree, scope.id).length }];
  if (scope.kind === 'super') {
    const s = tree.byId.get(scope.id);
    return s ? superPlans(s, true) : [];
  }
  const heads = kidsOf(tree, ROOT);
  const supers = heads.flatMap((h) => (h.role === 'super' ? [h] : kidsOf(tree, h.id).filter((x) => x.role === 'super')));
  const plans: Plan[] = [{ key: 'summary', kind: 'summary', title: t('pSummary'), header: true, leaves: Math.max(1, supers.length), rows: 0 }];
  for (const s of supers) plans.push(...superPlans(s, false));
  if (kidsOf(tree, BENCH).some((p) => !p.vacant)) plans.push({ key: 'bench', kind: 'bench', header: false, leaves: 0, rows: 0 });
  return plans;
}

/** Escala y ancho de columna para que la hoja quede llena (a lo ancho y, si se puede, a lo alto). */
function fitPage(pl: Plan, d: Dim | undefined) {
  const nat = pl.kind === 'foreman' ? 300 : NAT_FW;
  if (!d || pl.kind === 'bench' || !d.w || !d.h) return { s: 1, fw: nat, rp: 0, lg: 0 };
  const availH = PAGE_H - d.head - 12;
  const s = Math.min(PAGE_W / d.w, availH / d.h, CAP);
  // Si manda el alto, se ensanchan las columnas hasta tocar los bordes de la hoja.
  const fw = nat + Math.max(0, (PAGE_W / s - d.w) / Math.max(1, pl.leaves));
  // Si manda el ancho, el alto que sobra se reparte: entre las filas de cuadrilla o, si no hay, entre niveles.
  const spare = Math.max(0, (availH / s - d.h) * 0.96);
  const rp = pl.rows ? Math.min(14, spare / pl.rows) : 0;
  const lg = pl.rows ? 0 : Math.min(80, spare / 2);
  return { s, fw, rp, lg };
}

function PageBody({ pl }: { pl: Plan }) {
  const t = useT();
  const { tree } = useModel();
  if (pl.kind === 'foreman') {
    const f = tree.byId.get(pl.rootId!);
    return f ? (
      <>
        <p className="ppath">{pathTo(tree, f.id).map((a) => `${t(`role_${a.role}`)} ${nm(t, a)}`).join('  ›  ')}</p>
        <ForemanBlock f={f} wide />
      </>
    ) : null;
  }
  if (pl.kind === 'bench') {
    const bench = kidsOf(tree, BENCH).filter((p) => !p.vacant);
    return <ul className="poster-bench">{bench.map((p) => <li key={p.id}>{p.name} <em>{t(`role_${p.role}`)}</em></li>)}</ul>;
  }
  if (pl.kind === 'summary') {
    const bench = kidsOf(tree, BENCH).filter((p) => !p.vacant);
    const vacants = [...tree.byId.values()].filter((p) => p.vacant).length;
    return (
      <>
        <ul className="ptree">
          {kidsOf(tree, ROOT)
            .filter((h) => h.role === 'jefatura')
            .map((h) => (
              <li key={h.id}>
                <PBox p={h} />
                <ul>
                  {kidsOf(tree, h.id).map((s) => {
                    const below = descendants(tree, s.id);
                    return (
                      <li key={s.id}>
                        <PBox
                          p={s}
                          leaf
                          extra={<span className="pc">{t('pGfs', { n: below.filter((x) => x.role === 'gf').length })} · {t('pForemen', { n: below.filter((x) => x.role === 'foreman').length })}</span>}
                        />
                      </li>
                    );
                  })}
                </ul>
              </li>
            ))}
        </ul>
        <p className="pfoot">{t('bench')}: {bench.length} · {t('pVacants', { n: vacants })}</p>
      </>
    );
  }
  const root = tree.byId.get(pl.rootId!);
  return root ? (
    <ul className="ptree">
      <li><TDTree p={root} only={pl.only ? new Set(pl.only) : undefined} /></li>
    </ul>
  ) : null;
}

/**
 * Documento del árbol. Con `natural` se dibuja sin escalar (oculto) solo para medir cada hoja;
 * sin él, cada hoja usa la escala que la llena.
 */
function TreeDoc({ plans, header, dims, natural }: { plans: Plan[]; header: ReactNode; dims: Record<string, Dim>; natural?: boolean }) {
  const t = useT();
  return (
    <div className={'pdoc ptdoc' + (natural ? ' nat' : '')} style={{ width: PAGE_W + DOC_PAD }}>
      {plans.map((pl) => {
        const { s, fw, rp, lg } = natural ? { s: 1, fw: pl.kind === 'foreman' ? 300 : NAT_FW, rp: 0, lg: 0 } : fitPage(pl, dims[pl.key]);
        return (
          <section key={pl.key} className={'tpage k-' + pl.kind} data-key={pl.key}>
            <div className="thead">
              {pl.header && header}
              {pl.title && <h2 className="psec">{pl.title}</h2>}
              {pl.kind === 'bench' && <h2 className="psec">{t('bench')}</h2>}
            </div>
            <div className="tfit">
              <div className="tnat" style={{ zoom: s, ['--fw' as string]: `${fw}px`, ['--rp' as string]: `${rp}px`, ['--lg' as string]: `${lg}px` }}>
                <PageBody pl={pl} />
              </div>
            </div>
          </section>
        );
      })}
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
    const fitPreview = () => setPz(Math.min(1, (el.clientWidth - 2) / (format === 'tree' ? PAGE_W + DOC_PAD : LIST_W)));
    fitPreview();
    const ro = new ResizeObserver(fitPreview);
    ro.observe(el);
    return () => ro.disconnect();
  }, [format]);

  const header = <PrintHeader label={label} qr={qr} url={url} />;
  // Árbol: se mide cada hoja a tamaño natural (copia oculta) y luego se escala para llenarla.
  const plans = useMemo(() => makePlans(tree, scope, t), [tree, scope, t]);
  const [dims, setDims] = useState<Record<string, Dim>>({});
  useLayoutEffect(() => {
    if (format !== 'tree') return;
    const next: Record<string, Dim> = {};
    document.querySelectorAll<HTMLElement>('.pmeasure .tpage').forEach((sec) => {
      const tn = sec.querySelector<HTMLElement>('.tnat');
      const hd = sec.querySelector<HTMLElement>('.thead');
      if (tn && hd) next[sec.dataset.key!] = { w: tn.offsetWidth, h: tn.offsetHeight, head: hd.offsetHeight };
    });
    // Al imprimir, la copia de medición se oculta y mide 0: se conservan las medidas que ya había.
    if (!Object.keys(next).length || Object.values(next).some((d) => !d.w || !d.h)) return;
    if (JSON.stringify(next) !== JSON.stringify(dims)) setDims(next);
  });
  const doc = format === 'tree' ? <TreeDoc plans={plans} header={header} dims={dims} /> : <ListDoc scope={scope} header={header} />;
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
        <div style={{ zoom: pz, width: format === 'tree' ? PAGE_W + DOC_PAD : LIST_W }}>{doc}</div>
      </div>
      {createPortal(
        <div className="poster-print">
          <style>{format === 'tree' ? '@page { size: landscape; margin: 10mm; }' : '@page { size: portrait; margin: 10mm; }'}</style>
          {doc}
        </div>,
        document.body,
      )}
      {format === 'tree' &&
        createPortal(
          <div className="pmeasure" aria-hidden="true">
            <TreeDoc plans={plans} header={header} dims={{}} natural />
          </div>,
          document.body,
        )}
    </Sheet>
  );
}
