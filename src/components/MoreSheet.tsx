import { useRef } from 'react';
import { useAuth } from '../lib/auth';
import { makeSampleData } from '../data/sampleData';
import { download, parseBackup } from '../lib/importExport';
import { useInstall } from '../lib/install';
import { isOnline as repoOnline } from '../lib/repository';
import { useIsMobile } from './hooks';
import { useStore, useT } from '../store';
import { useCanEdit, LayerSwitches } from './Chrome';
import { BackupButton } from './UserPanel';
import { Icon } from './Icon';
import { Sheet } from './Sheet';

export function MoreSheet() {
  const t = useT();
  const s = useStore();
  const fileRef = useRef<HTMLInputElement>(null);
  const inst = useInstall();
  const mobile = useIsMobile();
  const canEdit = useCanEdit();
  const { role } = useAuth();
  const close = () => s.set({ sheet: null });
  const openBackup = async (file?: File) => {
    if (!file) return;
    const list = parseBackup(await file.text());
    if (!list) return s.set({ toast: { id: Date.now(), text: t('backupBad'), undo: false } });
    s.replaceAll(list, t('backupOpened', { n: list.length }));
  };
  const wipe = () =>
    s.set({
      confirm: {
        title: t('wipeTitle'),
        body: t('wipeBody', { n: s.people.length }),
        ok: t('wipeOk'),
        onOk: () => s.replaceAll([], t('wiped')),
      },
    });

  return (
    <Sheet title={t('more')} onClose={close}>
      {inst.can && (
        <section>
          <button className="btn primary big" onClick={inst.install}>
            <Icon name="download" /> {mobile ? t('install') : t('installPc')}
          </button>
          <p className="hint">{t('installHint')}</p>
        </section>
      )}
      <section>
        <h3>{t('layers')}</h3>
        <LayerSwitches big />
      </section>
      <section>
        <h3>{t('display')}</h3>
        <div className="menu">
          <button className="btn big" onClick={() => s.set({ lang: s.lang === 'es' ? 'en' : 'es' })}>
            <Icon name="globe" /> {s.lang === 'es' ? 'Switch to English' : 'Cambiar a español'}
          </button>
          <button className={'btn big' + (s.theme === 'sun' ? ' on' : '')} aria-pressed={s.theme === 'sun'} onClick={() => s.set({ theme: s.theme === 'sun' ? 'dark' : 'sun' })}>
            <Icon name="sun" /> {s.theme === 'sun' ? t('sunOff') : t('sunOn')}
          </button>
        </div>
      </section>
      {canEdit && (
        <section>
          <h3>{t('planning')}</h3>
          <div className="menu">
            {s.draft ? (
              <button className="btn big" onClick={() => s.set({ sheet: { type: 'draft' } })}><Icon name="draft" /> {t('reviewChanges')}</button>
            ) : (
              <button className="btn big" onClick={() => { s.startDraft(); close(); }}><Icon name="draft" /> {t('tryChanges')}</button>
            )}
          </div>
          <p className="hint">{t('draftExplain')}</p>
        </section>
      )}
      {canEdit && (
        <section>
          <h3>{t('yourList')}</h3>
          <div className="menu">
            <button className="btn big" onClick={() => s.set({ sheet: { type: 'import' } })}><Icon name="upload" /> {t('loadList')}</button>
            <button className="btn big" onClick={() => download(`cuadrillas-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify({ people: s.people }, null, 2), 'application/json')}>
              <Icon name="download" /> {t('saveBackup')}
            </button>
            <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={(e) => openBackup(e.target.files?.[0])} />
            <button className="btn big" onClick={() => fileRef.current?.click()}><Icon name="upload" /> {t('openBackup')}</button>
          </div>
        </section>
      )}
      {role === 'owner' && (
        <section>
          <h3>{t('backupExport')}</h3>
          <div className="menu"><BackupButton /></div>
        </section>
      )}
      <section className="help">
        <h3>{t('help')}</h3>
        <ul className="plain">
          <li>{t('help1')}</li>
          <li>{t('help2')}</li>
          <li>{t('help3')}</li>
        </ul>
      </section>
      {canEdit && (
        <section className="danger-zone">
          {s.isSample && s.people.length > 0 ? (
            <button className="btn big danger" onClick={() => s.replaceAll([], t('sampleCleared'))}><Icon name="trash" /> {t('clearSample')}</button>
          ) : s.people.length > 0 ? (
            <button className="btn big danger" onClick={wipe}><Icon name="trash" /> {t('wipeAll')}</button>
          ) : (
            <button className="btn big" onClick={() => s.replaceAll(makeSampleData(), t('sampleLoaded'), true)}><Icon name="users" /> {t('loadSample')}</button>
          )}
        </section>
      )}
    </Sheet>
  );
}
