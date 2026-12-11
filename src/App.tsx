import { useEffect } from 'react';
import { AddSheet } from './components/AddSheet';
import { BottomBar, DraftBanner, Header, Toolbar, UndoFab } from './components/Chrome';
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
import { supabase } from './lib/supabase';
import { isOnline as repoIsOnline, cachedAt } from './lib/repository';
import { BENCH } from './lib/types';
import { useStore } from './store';

function OfflineBanner() {
  const t = useStore.getState().t;
  if (repoIsOnline || !cachedAt) return null;
  const time = new Date(cachedAt).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' });
  return <div className="offline-banner" role="status">{t('offlineBanner', { time })}</div>;
}

function AppShell() {
  const { role } = useAuth();
  const ready = useStore((s) => s.ready);
  const init = useStore((s) => s.init);
  const theme = useStore((s) => s.theme);
  const lang = useStore((s) => s.lang);
  const view = useStore((s) => s.view);
  const sheet = useStore((s) => s.sheet);
  const empty = useStore((s) => (s.draft ?? s.people).length === 0);
  const selectedId = useStore((s) => s.selectedId);
  const mobile = useIsMobile();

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
        if (s.confirm) s.set({ confirm: null });
        else if (s.sheet) s.set({ sheet: null });
        else if (s.selectedId || s.focusId) s.select(null);
      } else if (e.key.toLowerCase() === 'm' && !typing && !s.sheet && s.selectedId && s.selectedId !== BENCH) {
        s.set({ sheet: { type: 'move', id: s.selectedId } });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (!ready) return <div className="boot" />;
  return (
    <div className="app">
      <Header />
      <OfflineBanner />
      <DraftBanner />
      <Toolbar />
      {mobile && !empty && <Onboarding compact />}
      <main className={'stage' + (selectedId && selectedId !== BENCH ? ' with-panel' : '')}>
        {empty ? <EmptyState /> : view === 'tree' ? <TreeView /> : <ListView />}
        {!mobile && !empty && <Onboarding />}
        <PersonPanel />
      </main>
      {mobile && <BottomBar />}
      {mobile && <UndoFab />}
      {sheet?.type === 'move' && <MoveSheet id={sheet.id} />}
      {sheet?.type === 'add' && <AddSheet parentId={sheet.parentId} />}
      {sheet?.type === 'import' && <ImportSheet />}
      {sheet?.type === 'poster' && <PosterSheet />}
      {sheet?.type === 'more' && <MoreSheet />}
      {sheet?.type === 'draft' && <DraftSheet />}
      {sheet?.type === 'search' && <SearchSheet forMove={sheet.forMove} />}
      {sheet?.type === 'users' && <UserPanel onClose={() => useStore.getState().set({ sheet: null })} />}
      <ToastHost />
      <ConfirmDialog />
    </div>
  );
}

export default function App() {
  const { loading, session } = useAuth();

  // Sin Supabase configurado → pantalla de setup
  if (!supabase) return <SetupPending />;

  // Cargando sesión
  if (loading) return <div className="boot" />;

  // Sin sesión → login
  if (!session) return <LoginPage />;

  // Autenticado → app
  return <AppShell />;
}
