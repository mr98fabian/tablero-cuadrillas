import { useEffect } from 'react';
import { AddSheet } from './components/AddSheet';
import { BottomBar, DraftBanner, Header, Toolbar, UndoFab, useCanEdit } from './components/Chrome';
import { ChromeFab, Fold, useChromeHide, useVisualViewportVars } from './components/ChromeHide';
import { useIsMobile } from './components/hooks';
import { SearchSheet } from './components/SearchBox';
import { DraftSheet } from './components/DraftSheet';
import { ConfirmDialog, ToastHost } from './components/Feedback';
import { ImportSheet } from './components/ImportSheet';
import { ListView } from './components/ListView';
import { LoginPage } from './components/LoginPage';
import { MoreSheet } from './components/MoreSheet';
import { MoveSheet } from './components/MoveSheet';
import { EmptyState, Onboarding } from './components/Onboarding';
import { PersonPanel } from './components/PersonPanel';
import { PosterSheet } from './components/PosterSheet';
import { SetupPending } from './components/SetupPending';
import { TreeView } from './components/TreeView';
import { UserPanel } from './components/UserPanel';
import { useAuth } from './lib/auth';
import { canEditRole } from './lib/permissions';
import { supabase } from './lib/supabase';
import { BENCH } from './lib/types';
import { useStore } from './store';

/**
 * Estado de carga: error REAL del servidor (con código) o, solo si falta la red, «Sin conexión».
 * Ambos con Reintentar. Antes cualquier error de carga se mostraba como «Sin conexión — --:--».
 */
function LoadBanner() {
  const online = useStore((s) => s.online);
  const cachedAt = useStore((s) => s.cachedAt);
  const loadError = useStore((s) => s.loadError);
  const hydrated = useStore((s) => s.hydrated);
  const role = useStore((s) => s.role);
  const t = useStore.getState().t;
  if (online && !loadError) return null;
  const retry = <button className="btn" style={{ marginLeft: '.5rem' }} onClick={() => void useStore.getState().retryLoad()}>{t('retryLoad')}</button>;
  if (loadError) {
    return (
      <div className="offline-banner" role="alert">
        {loadError}
        {canEditRole(role, true) && !hydrated ? ` ${t('loadErrorReadOnly')}` : ''}
        {retry}
      </div>
    );
  }
  const time = cachedAt ? new Date(cachedAt).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' }) : '--:--';
  return <div className="offline-banner" role="status">{t('offlineBanner', { time })}{retry}</div>;
}

/** Pantalla para usuarios autenticados cuyo perfil está inactivo o no existe. */
function PendingApproval() {
  const { profile, user, signOut } = useAuth();
  const t = useStore.getState().t;
  const nombre = profile?.nombre ?? user?.email ?? '';
  return (
    <div className="login-page">
      <div className="login-card" style={{ textAlign: 'center' }}>
        <h2>{t('pendingTitle')}</h2>
        <p style={{ margin: '1rem 0' }}>{nombre}</p>
        <p style={{ opacity: 0.7 }}>{t('pendingBody')}</p>
        <button className="btn primary big" style={{ marginTop: '1.5rem' }} onClick={signOut}>
          {t('logout')}
        </button>
      </div>
    </div>
  );
}

function AppShell() {
  const { role } = useAuth();
  const canEdit = useCanEdit();
  const ready = useStore((s) => s.ready);
  const storeRole = useStore((s) => s.role);
  const init = useStore((s) => s.init);
  const theme = useStore((s) => s.theme);
  const lang = useStore((s) => s.lang);
  const view = useStore((s) => s.view);
  const sheet = useStore((s) => s.sheet);
  const empty = useStore((s) => (s.draft ?? s.people).length === 0);
  const selectedId = useStore((s) => s.selectedId);
  const mobile = useIsMobile();
  // Teléfono: opciones ocultas al desplazar el tablero (vuelven con el botón flotante).
  const chromeHidden = useChromeHide((s) => s.hidden) && mobile && !empty;
  useEffect(() => {
    if (!mobile || empty) useChromeHide.getState().show();
  }, [mobile, empty]);
  useVisualViewportVars(mobile);

  useEffect(() => void init(role), [init, role]);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.lang = lang;
  }, [theme, lang]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = useStore.getState();
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement)?.tagName ?? '');
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !typing) {
        e.preventDefault();
        s.undo();
      } else if (e.key === 'Escape') {
        if (s.confirm) s.cancelConfirm();
        else if (s.sheet) s.set({ sheet: null });
        else if (s.selectedId || s.focusId) s.select(null);
      } else if (e.key.toLowerCase() === 'm' && !typing && !s.sheet && canEditRole(s.role, s.online) && s.hydrated && s.selectedId && s.selectedId !== BENCH) {
        s.set({ sheet: { type: 'move', id: s.selectedId } });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // No pintar nada hasta que el store corresponda al rol actual (evita datos de otra sesión)
  if (!ready || storeRole !== role) return <div className="boot" />;
  return (
    <div className={'app' + (chromeHidden ? ' chrome-hidden' : '')}>
      <Fold where="top" hidden={chromeHidden}>
        <Header />
      </Fold>
      {/* Errores de carga y borrador siempre a la vista: nunca se ocultan. */}
      <LoadBanner />
      <DraftBanner />
      <Fold where="top" hidden={chromeHidden}>
        <Toolbar />
        {mobile && !empty && <Onboarding compact />}
      </Fold>
      <main className={'stage' + (selectedId && selectedId !== BENCH ? ' with-panel' : '')}>
        {empty ? <EmptyState /> : view === 'tree' ? <TreeView /> : <ListView />}
        {!mobile && !empty && <Onboarding />}
        <PersonPanel />
      </main>
      {mobile && (
        <Fold where="bottom" hidden={chromeHidden}>
          <BottomBar />
        </Fold>
      )}
      {mobile && <UndoFab />}
      {mobile && <ChromeFab />}
      {canEdit && sheet?.type === 'move' && <MoveSheet id={sheet.id} />}
      {canEdit && sheet?.type === 'add' && <AddSheet parentId={sheet.parentId} />}
      {canEdit && sheet?.type === 'import' && <ImportSheet />}
      {sheet?.type === 'poster' && <PosterSheet />}
      {sheet?.type === 'more' && <MoreSheet />}
      {canEdit && sheet?.type === 'draft' && <DraftSheet />}
      {sheet?.type === 'search' && <SearchSheet forMove={sheet.forMove && canEdit} />}
      {role === 'owner' && sheet?.type === 'users' && <UserPanel onClose={() => useStore.getState().set({ sheet: null })} />}
      <ToastHost />
      <ConfirmDialog />
    </div>
  );
}

export default function App() {
  const { loading, session, profile, isPublic } = useAuth();

  // Sin Supabase configurado → pantalla de setup
  if (!supabase) return <SetupPending />;

  // Cargando sesión
  if (loading) return <div className="boot" />;

  // Sin sesión → observador público (solo lectura) o login
  if (!session) return isPublic ? <AppShell /> : <LoginPage />;

  // Sesión pero sin perfil activo → pantalla de pendiente
  if (!profile || !profile.activo) return <PendingApproval />;

  // Autenticado con perfil activo → app
  return <AppShell />;
}
