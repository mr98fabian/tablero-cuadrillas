import { useLayoutEffect, useRef } from 'react';
import logo from '../assets/mmr-logo-blanco.png';
import { useAuth } from '../lib/auth';
import { pathTo } from '../lib/counts';
import { canEditRole } from '../lib/permissions';
import { BENCH, isCrew, type Layers } from '../lib/types';
import { draftChanges, useStore, useT } from '../store';
import { useIsMobile, useModel } from './hooks';
import { Icon } from './Icon';
import { SearchBox } from './SearchBox';

/** ¿El usuario puede editar? Solo admin (Ricardo), y con conexión. Reactivo. */
export function useCanEdit(): boolean {
  const role = useStore((s) => s.role);
  const online = useStore((s) => s.online);
  // Sin datos confirmados por el servidor no se edita (caché/estado vacío nunca autorizan cambios).
  const hydrated = useStore((s) => s.hydrated);
  return canEditRole(role, online) && hydrated;
}

/** Estado de guardado: corto a la vista ("Guardado"), completo para lectores de pantalla. Oculto para viewer. */
export function SaveState() {
  const t = useT();
  const mobile = useIsMobile();
  const canEdit = useCanEdit();
  const state = useStore((s) => s.saveState);
  if (!canEdit) return null;
  // Nunca «Guardado» si el último guardado falló.
  const full = state === 'saving' ? t('saving') : state === 'error' ? t('saveError') : mobile ? t('savedPhone') : t('savedPc');
  return (
    <span className={'save-state' + (state === 'error' ? ' warn' : '')} role="status" title={full}>
      <Icon name={state === 'saved' ? 'ok' : state === 'error' ? 'warn' : 'clock'} size={18} />
      <span aria-hidden="true">{state === 'saving' ? t('saving') : state === 'error' ? t('saveErrorShort') : t('savedShort')}</span>
      <span className="sr">{full}</span>
    </span>
  );
}

/** PC/tablet: acciones arriba. */
export function Actions() {
  const t = useT();
  const set = useStore((s) => s.set);
  const undo = useStore((s) => s.undo);
  const canUndo = useStore((s) => s.undoStack.length > 0);
  const canEdit = useCanEdit();
  return (
    <nav className="actions" aria-label={t('actions')}>
      {canEdit && (
        <button className="btn primary" onClick={() => set({ sheet: { type: 'add' } })}>
          <Icon name="plus" /> {t('addPerson')}
        </button>
      )}
      <button className="btn" onClick={() => set({ sheet: { type: 'poster' } })}>
        <Icon name="print" /> {t('printPoster')}
      </button>
      {canEdit && (
        <button className="btn" onClick={undo} disabled={!canUndo}>
          <Icon name="undo" /> {t('undo')}
        </button>
      )}
      <button className="btn" onClick={() => set({ sheet: { type: 'more' } })}>
        <Icon name="more" /> {t('more')}
      </button>
    </nav>
  );
}

/** Teléfono: las 4 tareas de siempre en la zona del pulgar, más "Más". */
export function BottomBar() {
  const t = useT();
  const set = useStore((s) => s.set);
  const { tree } = useModel();
  const selectedId = useStore((s) => s.selectedId);
  const sel = selectedId && selectedId !== BENCH ? tree.byId.get(selectedId) : undefined;
  const move = () => set({ sheet: sel && sel.role !== 'jefatura' ? { type: 'move', id: sel.id } : { type: 'search', forMove: true } });
  const canEdit = useCanEdit();
  return (
    <nav className="bottom-bar" aria-label={t('actions')}>
      <button className="btn" onClick={() => set({ sheet: { type: 'search' } })}>
        <Icon name="search" /> {t('searchShort')}
      </button>
      {canEdit && (
        <button className="btn primary" onClick={() => set({ sheet: { type: 'add' } })}>
          <Icon name="plus" /> {t('addPerson')}
        </button>
      )}
      {canEdit && (
        <button className="btn" onClick={move}>
          <Icon name="move" /> {t('moveTo')}
        </button>
      )}
      <button className="btn" onClick={() => set({ sheet: { type: 'poster' } })}>
        <Icon name="print" /> {t('printPoster')}
      </button>
      <button className="btn" onClick={() => set({ sheet: { type: 'more' } })}>
        <Icon name="more" /> {t('more')}
      </button>
    </nav>
  );
}

/** Teléfono: Deshacer siempre a mano, flotando sobre la barra. */
export function UndoFab() {
  const t = useT();
  const undo = useStore((s) => s.undo);
  const canUndo = useStore((s) => s.undoStack.length > 0);
  const toast = useStore((s) => !!s.toast);
  const sheet = useStore((s) => !!s.sheet);
  const panel = useStore((s) => !!s.selectedId);
  const canEdit = useCanEdit();
  if (!canEdit || !canUndo || toast || sheet || panel) return null;
  return (
    <button className="btn undo-fab" onClick={undo}>
      <Icon name="undo" /> {t('undo')}
    </button>
  );
}

export function Header() {
  const t = useT();
  const mobile = useIsMobile();
  const { profile, role, isPublic, signOut, exitPublic } = useAuth();
  const set = useStore((s) => s.set);
  // Estado de la sesión: en teléfono va bajo el título (no compite con logo ni botones).
  const who = isPublic ? (
    <span className="auth-name">{t('observerLabel')}</span>
  ) : profile ? (
    <span className="auth-name" title={t('connectedAs', { name: profile.nombre })}>{profile.nombre} <small>({role})</small></span>
  ) : null;
  return (
    <header className="header">
      <div className="brand">
        <img src={logo} alt="MMR" className="logo" />
        <div className="titles">
          <h1>{t('appTitle')}</h1>
          <div className="subline">
            <span className="subtitle">Project Frontier</span>
            {mobile && who}
            {mobile && <SaveState />}
          </div>
        </div>
      </div>
      {!mobile && <SearchBox />}
      {!mobile && <Actions />}
      <div className="auth-bar">
        {!mobile && who}
        {role === 'owner' && (
          <button className="btn small icon-btn" onClick={() => set({ sheet: { type: 'users' } })} aria-label={t('userManage')} title={t('userManage')}>
            <Icon name="users" size={18} />
          </button>
        )}
        {isPublic ? (
          <button className="btn small exit-btn" onClick={exitPublic} title={t('observerExit')} aria-label={mobile ? t('observerExit') : undefined}>
            <Icon name="x" size={18} /> {!mobile && t('observerExit')}
          </button>
        ) : (
          <button className="btn small icon-btn" onClick={signOut} title={t('logout')} aria-label={t('logout')}>
            <Icon name="x" size={18} />
          </button>
        )}
      </div>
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
        </button>
      ))}
    </div>
  );
}

export function SunSwitch() {
  const t = useT();
  const theme = useStore((s) => s.theme);
  const set = useStore((s) => s.set);
  return (
    <button className={'switch' + (theme === 'sun' ? ' on' : '')} role="switch" aria-checked={theme === 'sun'} onClick={() => set({ theme: theme === 'sun' ? 'dark' : 'sun' })}>
      <span className="knob" aria-hidden="true" />
      <Icon name="sun" size={18} /> {t('sunMode')}
    </button>
  );
}

export function LangButton() {
  const lang = useStore((s) => s.lang);
  const set = useStore((s) => s.set);
  return (
    <button className="btn lang" lang={lang === 'es' ? 'en' : 'es'} aria-label={lang === 'es' ? 'Switch to English' : 'Cambiar a español'} onClick={() => set({ lang: lang === 'es' ? 'en' : 'es' })}>
      <Icon name="globe" size={18} /> {lang === 'es' ? 'EN' : 'ES'}
    </button>
  );
}

export function Toolbar() {
  const t = useT();
  const mobile = useIsMobile();
  const canEdit = useCanEdit();
  const { tree } = useModel();
  const scopeId = useStore((s) => s.scopeId);
  const focusId = useStore((s) => s.focusId);
  const pinnedId = useStore((s) => s.pinnedId);
  const view = useStore((s) => s.view);
  const orient = useStore((s) => s.orient);
  const draft = useStore((s) => s.draft);
  const setScope = useStore((s) => s.setScope);
  const set = useStore((s) => s.set);
  const startDraft = useStore((s) => s.startDraft);

  const at = focusId && focusId !== BENCH && tree.byId.has(focusId) ? focusId : scopeId;
  const me = at && at !== BENCH ? tree.byId.get(at) : undefined;
  const crumbs = me ? [...pathTo(tree, me.id), me] : [];
  const benchy = at === BENCH || (me && !crumbs.some((c) => c.role === 'super'));
  // Teléfono: las migas van en una sola fila deslizable; se muestra siempre el final (dónde estás).
  const crumbsRef = useRef<HTMLElement>(null);
  const crumbKey = crumbs.map((c) => c.id).join('>') + (benchy ? '|b' : '');
  useLayoutEffect(() => {
    const el = crumbsRef.current;
    if (el && mobile) el.scrollLeft = el.scrollWidth;
  }, [crumbKey, mobile]);
  const goMine = () => {
    const p = pinnedId ? tree.byId.get(pinnedId) : undefined;
    if (!p) return;
    const boss = isCrew(p.role) ? pathTo(tree, p.id).pop() : p;
    set({ scopeId: boss ? boss.id : BENCH, focusId: p.id, view: 'tree' });
  };

  return (
    <div className="toolbar">
      <div className="toolbar-controls">
        <div className="seg" role="group" aria-label={t('view')}>
          <button className={view === 'tree' ? 'on' : ''} aria-pressed={view === 'tree'} onClick={() => set({ view: 'tree' })}>
            <Icon name="tree" size={18} /> {t('viewTree')}
          </button>
          <button className={view === 'list' ? 'on' : ''} aria-pressed={view === 'list'} onClick={() => set({ view: 'list' })}>
            <Icon name="list" size={18} /> {t('viewList')}
          </button>
        </div>
        <SunSwitch />
        <LangButton />
        {view === 'tree' && (
          <div className="seg orient" role="group" aria-label={t('orient')}>
            <button className={orient === 'v' ? 'on' : ''} aria-pressed={orient === 'v'} onClick={() => set({ orient: 'v' })}>
              <Icon name="arrowDown" size={18} /> {t('orientV')}
            </button>
            <button className={orient === 'h' ? 'on' : ''} aria-pressed={orient === 'h'} onClick={() => set({ orient: 'h' })}>
              <Icon name="move" size={18} /> {t('orientH')}
            </button>
          </div>
        )}
      </div>
      <nav className="crumbs" aria-label={t('youAreHere')} ref={crumbsRef}>
        <button className={'crumb' + (scopeId === null ? ' cur' : '')} aria-current={scopeId === null ? 'page' : undefined} onClick={() => setScope(null)}>
          {t('everyone')}
        </button>
        {benchy && (
          <span className="crumb-wrap">
            <span className="sep" aria-hidden="true">›</span>
            <button className={'crumb' + (scopeId === BENCH ? ' cur' : '')} onClick={() => setScope(BENCH)}>{t('bench')}</button>
          </span>
        )}
        {crumbs.map((c) => (
          <span key={c.id} className="crumb-wrap">
            <span className="sep" aria-hidden="true">›</span>
            {isCrew(c.role) ? (
              <span className="crumb here">{c.name}</span>
            ) : (
              <button className={'crumb' + (scopeId === c.id ? ' cur' : '')} aria-current={scopeId === c.id ? 'page' : undefined} onClick={() => setScope(c.id)}>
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
      {!mobile && (
        <div className="toolbar-right">
          <LayerSwitches />
          <SaveState />
          {canEdit && !draft && (
            <button className="btn" onClick={startDraft}>
              <Icon name="draft" /> {t('tryChanges')}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
