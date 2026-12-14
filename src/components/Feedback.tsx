import { useEffect } from 'react';
import { useStore, useT } from '../store';
import { Icon } from './Icon';

export function ToastHost() {
  const toast = useStore((s) => s.toast);
  const undo = useStore((s) => s.undo);
  const set = useStore((s) => s.set);
  const t = useT();
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => useStore.getState().toast?.id === toast.id && set({ toast: null }), toast.undo ? 10000 : 4000);
    return () => clearTimeout(id);
  }, [toast, set]);
  if (!toast) return null;
  return (
    <div className="toast" role="status" aria-live="polite" key={toast.id}>
      <div className="toast-text">
        <span>{toast.text}</span>
        {toast.warn && (
          <span className="st warn">
            <Icon name="warn" size={18} /> {toast.warn}
          </span>
        )}
      </div>
      {toast.undo && (
        <button className="btn primary" onClick={undo}>
          <Icon name="undo" /> {t('undo')}
        </button>
      )}
      <button className="btn ghost" onClick={() => set({ toast: null })}>
        {t('close')}
      </button>
    </div>
  );
}

export function ConfirmDialog() {
  const c = useStore((s) => s.confirm);
  const set = useStore((s) => s.set);
  const cancel = useStore((s) => s.cancelConfirm);
  const t = useT();
  if (!c) return null;
  return (
    <div className="scrim top">
      <div className="sheet confirm" role="alertdialog" aria-modal="true" aria-label={c.title}>
        <div className="sheet-head">
          <h2>{c.title}</h2>
        </div>
        <div className="sheet-body">
          <p className="lead">{c.body}</p>
        </div>
        <div className="sheet-foot">
          <button className="btn big" data-autofocus onClick={cancel}>
            {t('cancel')}
          </button>
          <button
            className="btn big danger"
            onClick={() => {
              set({ confirm: null });
              c.onOk();
            }}
          >
            {c.ok}
          </button>
        </div>
      </div>
    </div>
  );
}
