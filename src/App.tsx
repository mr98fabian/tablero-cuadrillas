import { useEffect } from 'react';
import { AddSheet } from './components/AddSheet';
import { BottomBar, DraftBanner, Header, Toolbar, UndoFab } from './components/Chrome';
import { useIsMobile } from './components/hooks';
import { SearchSheet } from './components/SearchBox';
import { DraftSheet } from './components/DraftSheet';
import { ConfirmDialog, ToastHost } from './components/Feedback';
import { ImportSheet } from './components/ImportSheet';
import { ListView } from './components/ListView';
import { MoreSheet } from './components/MoreSheet';
import { MoveSheet } from './components/MoveSheet';
import { EmptyState, Onboarding } from './components/Onboarding';
import { PersonPanel } from './components/PersonPanel';
import { PosterSheet } from './components/PosterSheet';
import { TreeView } from './components/TreeView';
import { BENCH } from './lib/types';
import { useStore } from './store';

export default function App() {
  const ready = useStore((s) => s.ready);
  const init = useStore((s) => s.init);
  const theme = useStore((s) => s.theme);
  const lang = useStore((s) => s.lang);
  const view = useStore((s) => s.view);
  const sheet = useStore((s) => s.sheet);
  const empty = useStore((s) => (s.draft ?? s.people).length === 0);
  const selectedId = useStore((s) => s.selectedId);
  const mobile = useIsMobile();

  useEffect(() => void init(), [init]);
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
      <ToastHost />
      <ConfirmDialog />
    </div>
  );
}
