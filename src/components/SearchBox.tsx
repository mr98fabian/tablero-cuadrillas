import { useCallback, useMemo, useState } from 'react';
import { search } from '../lib/search';
import { useVoice } from '../lib/voice';
import { useStore, useT } from '../store';
import { useModel } from './hooks';
import { Icon } from './Icon';
import { Sheet } from './Sheet';

/** Campo + resultados. `inline`: los resultados van debajo (hoja del teléfono), no flotando. */
function SearchCore({ inline, onPick, autoFocus }: { inline?: boolean; onPick: (id: string) => void; autoFocus?: boolean }) {
  const t = useT();
  const lang = useStore((s) => s.lang);
  const { tree } = useModel();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const res = useMemo(() => search(tree, q), [tree, q]);
  const onVoice = useCallback((text: string) => {
    setQ(text);
    setOpen(true);
  }, []);
  const voice = useVoice(lang, onVoice);
  const go = (id: string) => {
    onPick(id);
    setOpen(false);
    setQ('');
  };
  const show = (inline || open) && q.trim();
  return (
    <div className={'search' + (inline ? ' inline-results' : '')} onBlur={(e) => !inline && !e.currentTarget.contains(e.relatedTarget as Node) && setOpen(false)}>
      <div className="search-row">
        <label className="search-field">
          <Icon name="search" />
          <span className="sr">{t('search')}</span>
          <input
            type="search"
            inputMode="search"
            enterKeyHint="search"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            value={q}
            data-autofocus={autoFocus || undefined}
            placeholder={t('searchPh')}
            onChange={(e) => {
              setQ(e.target.value);
              setOpen(true);
            }}
            onFocus={() => setOpen(true)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && res.hits[0]) go(res.hits[0].person.id);
              if (e.key === 'Escape') setOpen(false);
            }}
          />
        </label>
        {voice.supported && (
          <button className={'btn' + (voice.listening ? ' on' : '')} onClick={voice.toggle}>
            <Icon name="mic" /> {voice.listening ? t('listening') : t('dictate')}
          </button>
        )}
      </div>
      {show && (
        <div className="search-results" role="listbox" aria-label={t('search')}>
          {res.suggestion && (
            <button className="suggest" onClick={() => setQ(res.suggestion!)}>
              {t('didYouMean')} <b>{res.suggestion}</b>?
            </button>
          )}
          {res.hits.map((h) => (
            <button key={h.person.id} className="result" role="option" aria-selected="false" onClick={() => go(h.person.id)}>
              <span className="name">
                {h.person.name}
                {h.person.nickname ? ` “${h.person.nickname}”` : ''}
              </span>
              <span className="meta">
                {t(`role_${h.person.role}`)} · {h.route || t('bench')}
                {h.person.building ? ` · ${t('bldg')} ${h.person.building}` : ''}
              </span>
            </button>
          ))}
          {!res.hits.length && (
            <div className="empty-note">
              <b>{t('noResults', { q })}</b>
              <span>{t('noResultsHint')}</span>
            </div>
          )}
        </div>
      )}
      {inline && !q.trim() && <p className="hint">{t('searchSheetHint')}</p>}
    </div>
  );
}

export function SearchBox() {
  const reveal = useStore((s) => s.reveal);
  return <SearchCore onPick={reveal} />;
}

/** Teléfono: buscar en una hoja inferior. Con `forMove`, el resultado abre directo "Mover a…". */
export function SearchSheet({ forMove }: { forMove?: boolean }) {
  const t = useT();
  const set = useStore((s) => s.set);
  const reveal = useStore((s) => s.reveal);
  const pick = (id: string) => {
    if (forMove) {
      reveal(id);
      set({ sheet: { type: 'move', id } });
    } else {
      set({ sheet: null });
      reveal(id);
    }
  };
  return (
    <Sheet title={forMove ? t('whoMoves') : t('search')} onClose={() => set({ sheet: null })}>
      <SearchCore inline autoFocus onPick={pick} />
    </Sheet>
  );
}
