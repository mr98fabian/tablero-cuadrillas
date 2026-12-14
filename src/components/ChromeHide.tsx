import { useEffect, type ReactNode } from 'react';
import { create } from 'zustand';
import { visibleBox, type HideBlockers } from '../lib/chromeAutoHide';
import { useStore, useT } from '../store';
import { useCanEdit } from './Chrome';
import { Icon } from './Icon';

/** Teléfono: ¿opciones ocultas por desplazar el tablero? (estado de pantalla, no se guarda). */
export const useChromeHide = create<{ hidden: boolean; hide: () => void; show: () => void }>((set) => ({
  hidden: false,
  hide: () => set({ hidden: true }),
  show: () => set({ hidden: false }),
}));

/** Bloqueos leídos en el momento del gesto (sin suscribirse). */
export function currentBlockers(dragging = false): HideBlockers {
  const s = useStore.getState();
  return {
    sheet: !!s.sheet,
    confirm: !!s.confirm,
    panel: !!s.selectedId,
    dragging,
    empty: (s.draft ?? s.people).length === 0,
  };
}

/**
 * Contenedor que se pliega con transición (alto → 0). En PC es `display: contents`: no cambia nada.
 * `inert` saca lo oculto del foco y de lectores de pantalla.
 */
export function Fold({ hidden, children, where }: { hidden: boolean; children: ReactNode; where: 'top' | 'bottom' }) {
  return (
    <div className={'chrome-fold ' + where + (hidden ? ' folded' : '')} inert={hidden || undefined} aria-hidden={hidden || undefined}>
      <div className="chrome-fold-in">{children}</div>
    </div>
  );
}

/**
 * Botón flotante para volver a mostrar las opciones. Lleva el estado de guardado
 * (Guardado / Guardando / Sin guardar) para que nunca quede escondido.
 */
export function ChromeFab() {
  const t = useT();
  const hidden = useChromeHide((s) => s.hidden);
  const show = useChromeHide((s) => s.show);
  const blocked = useStore((s) => !!s.sheet || !!s.confirm || !!s.selectedId);
  const canEdit = useCanEdit();
  const state = useStore((s) => s.saveState);
  if (!hidden || blocked) return null;
  const short = state === 'saving' ? t('saving') : state === 'error' ? t('saveErrorShort') : t('savedShort');
  const full = state === 'saving' ? t('saving') : state === 'error' ? t('saveError') : t('savedPhone');
  return (
    <button
      className={'btn chrome-fab' + (canEdit && state === 'error' ? ' warn' : '')}
      onClick={show}
      aria-label={canEdit ? `${t('showOptions')} · ${full}` : t('showOptions')}
    >
      <Icon name="more" />
      <span className="chrome-fab-text">
        <b>{t('optionsShort')}</b>
        {canEdit && (
          <small className="chrome-fab-state">
            <Icon name={state === 'saved' ? 'ok' : state === 'error' ? 'warn' : 'clock'} size={14} /> {short}
          </small>
        )}
      </span>
    </button>
  );
}

/**
 * Publica el área realmente visible (visual viewport) en CSS: --vvh / --vvtop.
 * Así una hoja a pantalla completa deja «Listo»/«Guardar» encima del teclado (iOS no achica 100dvh).
 */
export function useVisualViewportVars(active: boolean) {
  useEffect(() => {
    const root = document.documentElement;
    if (!active) {
      root.style.removeProperty('--vvh');
      root.style.removeProperty('--vvtop');
      return;
    }
    const vv = window.visualViewport;
    const apply = () => {
      const box = visibleBox(vv, window.innerHeight);
      root.style.setProperty('--vvh', box.height + 'px');
      root.style.setProperty('--vvtop', box.top + 'px');
    };
    apply();
    vv?.addEventListener('resize', apply);
    vv?.addEventListener('scroll', apply);
    window.addEventListener('resize', apply);
    return () => {
      vv?.removeEventListener('resize', apply);
      vv?.removeEventListener('scroll', apply);
      window.removeEventListener('resize', apply);
      root.style.removeProperty('--vvh');
      root.style.removeProperty('--vvtop');
    };
  }, [active]);
}
