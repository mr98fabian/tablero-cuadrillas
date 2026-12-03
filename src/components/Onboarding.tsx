import { makeSampleData } from '../data/sampleData';
import { useStore, useT } from '../store';
import { Icon } from './Icon';

/** Primer uso: aviso de datos de ejemplo + 3 pasos que se marcan solos. Sin tour. */
export function Onboarding() {
  const t = useT();
  const isSample = useStore((s) => s.isSample);
  const c = useStore((s) => s.checklist);
  const n = useStore((s) => s.people.length);
  const set = useStore((s) => s.set);
  const replaceAll = useStore((s) => s.replaceAll);
  const done = c.moved && c.added && c.printed;
  if (c.hidden || !n || (done && !isSample)) return null;
  const steps: [boolean, string][] = [
    [c.moved, t('step1')],
    [c.added, t('step2')],
    [c.printed, t('step3')],
  ];
  return (
    <aside className="onboard" aria-label={t('firstSteps')}>
      {isSample && (
        <p>
          <b>{t('sampleNote')}</b> {t('sampleNote2')}
        </p>
      )}
      {!done && (
        <ol>
          {steps.map(([ok, text], i) => (
            <li key={i} className={ok ? 'done' : ''}>
              <Icon name={ok ? 'ok' : 'right'} size={18} /> {text} <span className="sr">{ok ? t('doneWord') : t('pendingWord')}</span>
            </li>
          ))}
        </ol>
      )}
      <div className="row-gap">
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
  const set = useStore((s) => s.set);
  const replaceAll = useStore((s) => s.replaceAll);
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
