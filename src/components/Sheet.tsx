import { useEffect, useRef, type ReactNode } from 'react';
import { useT } from '../store';
import { Icon } from './Icon';

/** Hoja inferior en móvil, ventana centrada en PC. `full`: en teléfono ocupa toda la pantalla (formularios). */
export function Sheet({ title, onClose, children, footer, wide, full }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean; full?: boolean }) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const el = ref.current;
    (el?.querySelector('[data-autofocus]') as HTMLElement | null)?.focus();
    return () => prev?.focus?.();
  }, []);
  return (
    <div className={'scrim' + (full ? ' full' : '')} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={'sheet' + (wide ? ' wide' : '') + (full ? ' full' : '')} role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <div className="sheet-head">
          <h2>{title}</h2>
          <button className="btn ghost" onClick={onClose}>
            <Icon name="x" /> {t('close')}
          </button>
        </div>
        <div className="sheet-body">{children}</div>
        {footer && <div className="sheet-foot">{footer}</div>}
      </div>
    </div>
  );
}
