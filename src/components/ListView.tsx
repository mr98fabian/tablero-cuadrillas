import { useRef } from 'react';
import { shouldHideOnScroll } from '../lib/chromeAutoHide';
import { headcount, kidsOf, pathTo } from '../lib/counts';
import { BENCH, ROOT, type Person } from '../lib/types';
import { useStore, useT } from '../store';
import { AlertTally, SpanBadge } from './Badges';
import { useCanEdit } from './Chrome';
import { currentBlockers, useChromeHide } from './ChromeHide';
import { useIsMobile, useModel } from './hooks';
import { Icon } from './Icon';

/** Vista Lista por foreman: pensada para mover rápido con el pulgar. */
export function ListView() {
  const t = useT();
  const { tree, roll } = useModel();
  const scopeId = useStore((s) => s.scopeId);
  const collapsed = useStore((s) => s.collapsed);
  const toggle = useStore((s) => s.toggleCollapsed);
  const select = useStore((s) => s.select);
  const set = useStore((s) => s.set);
  const layers = useStore((s) => s.layers);
  const canEdit = useCanEdit();
  const mobile = useIsMobile();
  // Teléfono: al bajar por la lista (pasado el umbral) se ocultan las opciones; vuelven con el botón.
  const anchor = useRef(0);
  const onScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const top = e.currentTarget.scrollTop;
    if (top < anchor.current) anchor.current = top; // subiendo: reinicia el gesto
    if (!mobile || useChromeHide.getState().hidden) return;
    const b = currentBlockers();
    if (b.sheet || b.confirm || b.panel || b.empty) return;
    if (shouldHideOnScroll(anchor.current, top)) {
      useChromeHide.getState().hide();
      anchor.current = top;
    }
  };

  const inScope = (p: Person) => !scopeId || scopeId === p.id || pathTo(tree, p.id).some((a) => a.id === scopeId);
  const foremen = [...tree.byId.values()]
    .filter((p) => p.role === 'foreman' && scopeId !== BENCH && inScope(p))
    .sort((a, b) => (pathTo(tree, a.id).pop()?.name ?? '~').localeCompare(pathTo(tree, b.id).pop()?.name ?? '~') || a.name.localeCompare(b.name));
  const bench = !scopeId || scopeId === BENCH ? kidsOf(tree, BENCH) : [];

  const row = (p: Person) => (
    <li key={p.id} className={'lrow' + (p.vacant ? ' vacant' : '')}>
      <button className="lrow-main" onClick={() => select(p.id)}>
        <span className="name">{p.vacant ? t('vacant') : p.name}</span>
        <span className="meta">
          {t(`role_${p.role}`)}
          {p.role === 'apprentice' && <span className="chip">APR</span>}
          {layers.alerts && !p.vacant && <AlertTally tally={roll.get(p.id)} />}
        </span>
      </button>
      {canEdit && (
        <button className="btn" onClick={() => set({ sheet: { type: 'move', id: p.id } })}>
          <Icon name="move" /> {t('moveTo')}
        </button>
      )}
    </li>
  );

  const section = (id: string, title: string, sub: string, list: Person[], n: number, span: boolean) => {
    const closed = collapsed.includes('list:' + id);
    return (
      <section key={id} className="lsec">
        <div className="lsec-head">
          <button className="lsec-title" aria-expanded={!closed} onClick={() => toggle('list:' + id)}>
            <Icon name={closed ? 'right' : 'down'} />
            <span>
              <span className="name">{title}</span>
              <span className="meta">{sub}</span>
            </span>
            <span className="count">{n}</span>
          </button>
          <div className="lsec-tools">
            {span && <SpanBadge n={n} />}
            {canEdit && (
              <button className="btn" onClick={() => set({ sheet: { type: 'add', parentId: id } })}>
                <Icon name="plus" /> {t('addHere')}
              </button>
            )}
          </div>
        </div>
        {!closed && (list.length ? <ul>{list.map(row)}</ul> : <p className="empty-note">{t('emptyCrew')}</p>)}
      </section>
    );
  };

  return (
    <div className="listview" onScroll={onScroll}>
      {scopeId !== BENCH &&
        kidsOf(tree, ROOT)
          .filter((h) => h.role === 'jefatura')
          .map((h) => (
            <section key={h.id} className="lsec head-sec">
              <button className="lsec-title" onClick={() => select(h.id)}>
                <Icon name="users" />
                <span>
                  <span className="name">{h.name}</span>
                  <span className="meta">{t('role_jefatura')}{h.title ? ` · ${h.title}` : ''} · {t('nSupers', { n: kidsOf(tree, h.id).length })}</span>
                </span>
                <span className="count">{headcount(tree, h.id)}</span>
              </button>
            </section>
          ))}
      {foremen.map((f) => {
        const gf = pathTo(tree, f.id).pop();
        const sub = [gf ? `GF ${gf.name}` : t('bench'), f.building ? `${t('bldg')} ${f.building}` : ''].filter(Boolean).join(' · ');
        return section(f.id, f.vacant ? `${t('vacant')} (${t('role_foreman')})` : f.name, sub, kidsOf(tree, f.id), headcount(tree, f.id), true);
      })}
      {(bench.length > 0 || scopeId === BENCH) && section(BENCH, t('bench'), t('benchHint'), bench, bench.filter((p) => !p.vacant).length, false)}
      {!foremen.length && !bench.length && <p className="empty-note">{t('emptyList')}</p>}
    </div>
  );
}
