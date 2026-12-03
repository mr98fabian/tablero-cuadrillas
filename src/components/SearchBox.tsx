import { useCallback, useMemo, useState } from 'react';
import { search } from '../lib/search';
import { useVoice } from '../lib/voice';
import { useStore, useT } from '../store';
import { useModel } from './hooks';
import { Icon } from './Icon';

export function SearchBox() {
  const t = useT();
  const lang = useStore((s) => s.lang);
  const reveal = useStore((s) => s.reveal);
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
    reveal(id);
    setOpen(false);
    setQ('');
  };
  return (
    <div className="search" onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setOpen(false)}>
      <label className="search-field">
        <Icon name="search" />
        <span className="sr">{t('search')}</span>
        <input
          type="search"
          value={q}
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
      {open && q.trim() && (
        <div className="search-results" role="listbox">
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
    </div>
  );
}
