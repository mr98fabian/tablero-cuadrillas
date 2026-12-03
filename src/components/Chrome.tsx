import logo from '../assets/mmr-logo-blanco.png';
import { pathTo } from '../lib/counts';
import { BENCH, isCrew, type Layers } from '../lib/types';
import { draftChanges, useStore, useT } from '../store';
import { useIsMobile, useModel } from './hooks';
import { Icon } from './Icon';
import { SearchBox } from './SearchBox';

function SaveState() {
  const t = useT();
  const mobile = useIsMobile();
  const state = useStore((s) => s.saveState);
  return (
    <span className="save-state" role="status">
      <Icon name={state === 'saved' ? 'ok' : 'clock'} size={18} />
      {state === 'saving' ? t('saving') : mobile ? t('savedPhone') : t('savedPc')}
    </span>
  );
}

/** Las 4 acciones de siempre + Más. Arriba en PC, barra fija abajo en móvil. */
export function Actions({ bar }: { bar?: boolean }) {
  const t = useT();
  const set = useStore((s) => s.set);
  const undo = useStore((s) => s.undo);
  const canUndo = useStore((s) => s.undoStack.length > 0);
  const view = useStore((s) => s.view);
  return (
    <nav className={bar ? 'bottom-bar' : 'actions'} aria-label={t('actions')}>
      {bar && (
        <button className="btn" onClick={() => set({ view: view === 'tree' ? 'list' : 'tree' })}>
          <Icon name={view === 'tree' ? 'list' : 'tree'} /> {view === 'tree' ? t('viewList') : t('viewTree')}
        </button>
      )}
      <button className="btn primary" onClick={() => set({ sheet: { type: 'add' } })}>
        <Icon name="plus" /> {bar ? t('addShort') : t('addPerson')}
      </button>
      <button className="btn" onClick={() => set({ sheet: { type: 'poster' } })}>
        <Icon name="print" /> {bar ? t('printShort') : t('printPoster')}
      </button>
      <button className="btn" onClick={undo} disabled={!canUndo}>
        <Icon name="undo" /> {t('undo')}
      </button>
      <button className="btn" onClick={() => set({ sheet: { type: 'more' } })}>
        <Icon name="more" /> {t('more')}
      </button>
    </nav>
  );
}

export function Header() {
  const t = useT();
  return (
    <header className="header">
      <div className="brand">
        <img src={logo} alt="MMR" className="logo" />
        <div className="titles">
          <h1>{t('appTitle')}</h1>
          <span>Project Frontier</span>
        </div>
        <SaveState />
      </div>
      <SearchBox />
      <Actions />
    </header>
  );
}

export function DraftBanner() {
  const t = useT();
  const people = useStore((s) => s.people);
  const draft = useStore((s) => s.draft);
  const set = useStore((s) => s.set);
  if (!draft) return null;
  const n = draftChanges(people, draft);
  return (
    <div className="draft-banner" role="status">
      <span className="draft-title">
        <Icon name="draft" /> {t('draftBanner')}
      </span>
      <span className="num">{t('nChanges', { n })}</span>
      <button className="btn" onClick={() => set({ sheet: { type: 'draft' } })}>
        {t('reviewChanges')}
      </button>
    </div>
  );
}

export const LAYER_KEYS: (keyof Layers)[] = ['counts', 'alerts', 'building', 'certs'];

export function LayerSwitches({ big }: { big?: boolean }) {
  const t = useT();
  const mobile = useIsMobile();
  const layers = useStore((s) => s.layers);
  const toggle = useStore((s) => s.toggleLayer);
  return (
    <div className={'layers' + (big ? ' big' : '')} role="group" aria-label={t('layers')}>
      {LAYER_KEYS.map((k) => (
        <button key={k} className={'switch' + (layers[k] ? ' on' : '')} role="switch" aria-checked={layers[k]} onClick={() => toggle(k, mobile)}>
          <span className="knob" aria-hidden="true" />
          {t(`layer_${k}`)}
          <span className="sr">{layers[k] ? t('on') : t('off')}</span>
        </button>
      ))}
    </div>
  );
}

export function Toolbar() {
  const t = useT();
  const { tree } = useModel();
  const scopeId = useStore((s) => s.scopeId);
  const focusId = useStore((s) => s.focusId);
  const pinnedId = useStore((s) => s.pinnedId);
  const view = useStore((s) => s.view);
  const draft = useStore((s) => s.draft);
  const setScope = useStore((s) => s.setScope);
  const set = useStore((s) => s.set);
  const startDraft = useStore((s) => s.startDraft);

  const at = focusId && focusId !== BENCH && tree.byId.has(focusId) ? focusId : scopeId;
  const me = at && at !== BENCH ? tree.byId.get(at) : undefined;
  const crumbs = me ? [...pathTo(tree, me.id), me] : [];
  const benchy = at === BENCH || (me && !crumbs.some((c) => c.role === 'super'));
  const goMine = () => {
    const p = pinnedId ? tree.byId.get(pinnedId) : undefined;
    if (!p) return;
    const boss = isCrew(p.role) ? pathTo(tree, p.id).pop() : p;
    set({ scopeId: boss ? boss.id : BENCH, focusId: p.id, view: 'tree' });
  };

  return (
    <div className="toolbar">
      <nav className="crumbs" aria-label={t('youAreHere')}>
        <button className={'crumb' + (scopeId === null ? ' cur' : '')} onClick={() => setScope(null)}>
          {t('everyone')}
        </button>
        {benchy && (
          <>
            <span className="sep">›</span>
            <button className={'crumb' + (scopeId === BENCH ? ' cur' : '')} onClick={() => setScope(BENCH)}>{t('bench')}</button>
          </>
        )}
        {crumbs.map((c) => (
          <span key={c.id} className="crumb-wrap">
            <span className="sep">›</span>
            {isCrew(c.role) ? (
              <span className="crumb here">{c.name}</span>
            ) : (
              <button className={'crumb' + (scopeId === c.id ? ' cur' : '')} onClick={() => setScope(c.id)}>
                {c.vacant ? t('vacant') : c.name}
              </button>
            )}
          </span>
        ))}
        {pinnedId && tree.byId.has(pinnedId) && (
          <button className="btn small" onClick={goMine}>
            <Icon name="pin" size={18} /> {t('goMyBranch')}
          </button>
        )}
      </nav>
      <div className="toolbar-right">
        <LayerSwitches />
        <div className="seg" role="group" aria-label={t('view')}>
          <button className={view === 'tree' ? 'on' : ''} aria-pressed={view === 'tree'} onClick={() => set({ view: 'tree' })}>
            <Icon name="tree" size={18} /> {t('viewTree')}
          </button>
          <button className={view === 'list' ? 'on' : ''} aria-pressed={view === 'list'} onClick={() => set({ view: 'list' })}>
            <Icon name="list" size={18} /> {t('viewList')}
          </button>
        </div>
        <SaveState />
        {!draft && (
          <button className="btn" onClick={startDraft}>
            <Icon name="draft" /> {t('tryChanges')}
          </button>
        )}
      </div>
    </div>
  );
}
