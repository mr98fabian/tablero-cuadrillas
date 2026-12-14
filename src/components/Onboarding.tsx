import { makeSampleData } from '../data/sampleData';
import { useInstall } from '../lib/install';
import { useStore, useT } from '../store';
import { useCanEdit } from './Chrome';
import { Icon } from './Icon';

/** Primer uso: aviso de datos de ejemplo + 3 pasos que se marcan solos. Sin tour. */
export function Onboarding({ compact }: { compact?: boolean }) {
  const t = useT();
  const canEdit = useCanEdit();
  const isSample = useStore((s) => s.isSample);
  const c = useStore((s) => s.checklist);
  const n = useStore((s) => s.people.length);
  const set = useStore((s) => s.set);
  const replaceAll = useStore((s) => s.replaceAll);
  const inst = useInstall();
  const done = c.moved && c.added && c.printed;
  if (c.hidden || !n || (done && !isSample)) return null;

  // Viewer: solo mostrar botón instalar PWA y ocultar, nada de edición
  if (!canEdit) {
    if (!inst.can) return null;
    return (
      <aside className={'onboard' + (compact ? ' compact' : '')} aria-label={t('firstSteps')}>
        <div className="row-gap">
          <button className="btn primary" onClick={inst.install}>
            <Icon name="download" /> {t('install')}
          </button>
          <button className="btn ghost" onClick={() => set({ checklist: { ...c, hidden: true } })}>
            {t('hide')}
          </button>
        </div>
      </aside>
    );
  }

  // Teléfono: sin pasos (compact), sin instalar ni ejemplo solo quedaría un «Ocultar» suelto.
  if (compact && !inst.can && !isSample) return null;

  const steps: [boolean, string][] = [
    [c.moved, t('step1')],
    [c.added, t('step2')],
    [c.printed, t('step3')],
  ];
  return (
    <aside className={'onboard' + (compact ? ' compact' : '')} aria-label={t('firstSteps')}>
      {isSample && (
        <p>
          <b>{t('sampleNote')}</b> {t('sampleNote2')}
        </p>
      )}
      {!done && !compact && (
        <ol>
          {steps.map(([ok, text], i) => (
            <li key={i} className={ok ? 'done' : ''}>
              <Icon name={ok ? 'ok' : 'right'} size={18} /> {text} <span className="sr">{ok ? t('doneWord') : t('pendingWord')}</span>
            </li>
          ))}
        </ol>
      )}
      <div className="row-gap">
        {inst.can && (
          <button className="btn primary" onClick={inst.install}>
            <Icon name="download" /> {t('install')}
          </button>
        )}
        {isSample && (
          <button className="btn" onClick={() => replaceAll([], t('sampleCleared'))}>
            <Icon name="trash" /> {t('clearSample')}
          </button>
        )}
        <button className="btn ghost" onClick={() => set({ checklist: { ...c, hidden: true } })}>
          {t('hide')}
        </button>
      </div>
    </aside>
  );
}

export function EmptyState() {
  const t = useT();
  const canEdit = useCanEdit();
  const set = useStore((s) => s.set);
  const replaceAll = useStore((s) => s.replaceAll);

  // Viewer: solo título + texto, sin botones de datos
  if (!canEdit) {
    return (
      <div className="empty-state">
        <h2>{t('emptyTitle')}</h2>
        <p>{t('emptyBody')}</p>
      </div>
    );
  }

  return (
    <div className="empty-state">
      <h2>{t('emptyTitle')}</h2>
      <p>{t('emptyBody')}</p>
      <div className="menu">
        <button className="btn primary big" onClick={() => set({ sheet: { type: 'add' } })}><Icon name="plus" /> {t('addPerson')}</button>
        <button className="btn big" onClick={() => set({ sheet: { type: 'import' } })}><Icon name="upload" /> {t('loadList')}</button>
        <button className="btn big" onClick={() => replaceAll(makeSampleData(), t('sampleLoaded'), true)}><Icon name="users" /> {t('loadSample')}</button>
      </div>
    </div>
  );
}
