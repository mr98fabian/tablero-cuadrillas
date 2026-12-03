import QRCode from 'qrcode';
import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import logo from '../assets/mmr-logo-color.png';
import { headcount, kidsOf, pathTo } from '../lib/counts';
import { BENCH, type Person } from '../lib/types';
import { useStore, useT } from '../store';
import { useModel } from './hooks';
import { Icon } from './Icon';
import { Sheet } from './Sheet';

function Poster({ qr, url }: { qr: string; url: string }) {
  const t = useT();
  const lang = useStore((s) => s.lang);
  const scopeId = useStore((s) => s.scopeId);
  const draft = useStore((s) => !!s.draft);
  const orient = useStore((s) => s.orient);
  const { tree } = useModel();
  const now = useMemo(() => new Date().toLocaleString(lang === 'es' ? 'es-US' : 'en-US', { dateStyle: 'full', timeStyle: 'short' }), [lang]);
  const scope = scopeId && scopeId !== BENCH ? tree.byId.get(scopeId) : undefined;
  const inScope = (p: Person) => !scopeId || p.id === scopeId || pathTo(tree, p.id).some((a) => a.id === scopeId);
  const foremen = scopeId === BENCH ? [] : [...tree.byId.values()].filter((p) => p.role === 'foreman' && inScope(p));
  const byGf = new Map<string, Person[]>();
  for (const f of foremen) {
    const gf = pathTo(tree, f.id).pop();
    const k = gf ? gf.id : '';
    byGf.set(k, [...(byGf.get(k) ?? []), f]);
  }
  const bench = !scopeId || scopeId === BENCH ? kidsOf(tree, BENCH).filter((p) => !p.vacant) : [];
  const nm = (p: Person) => (p.vacant ? t('vacant') : p.name);

  return (
    <div className={'poster' + (orient === 'h' ? ' h' : '')}>
      <div className="poster-head">
        <img src={logo} alt="MMR" />
        <div className="grow">
          <h1>{t('appTitle')}</h1>
          <p>Project Frontier · {scope ? `${t(`role_${scope.role}`)} ${nm(scope)}` : scopeId === BENCH ? t('bench') : t('everyone')}</p>
          <p className="stamp">{t('printedOn')} {now}{draft ? ` · ${t('draftBanner')}` : ''}</p>
        </div>
        {qr && (
          <div className="qr">
            <img src={qr} alt={t('qrAlt')} />
            <span>{t('qrCaption')}</span>
            <span className="url">{url}</span>
          </div>
        )}
      </div>
      {[...byGf.entries()].map(([gfId, list]) => {
        const gf = tree.byId.get(gfId);
        const sup = gf ? pathTo(tree, gf.id).pop() : undefined;
        return (
          <section key={gfId} className="poster-gf">
            <h2>
              {gf ? `GF ${nm(gf)}` : t('bench')}
              {sup && <small> · Super {nm(sup)}</small>}
              {gf && <small> · {t('nPeople', { n: headcount(tree, gf.id) })}</small>}
            </h2>
            <div className="poster-grid">
              {list.map((f) => (
                <div key={f.id} className="poster-crew">
                  <h3>
                    <span>{nm(f)}</span>
                    <b>{headcount(tree, f.id)}</b>
                  </h3>
                  <p className="pmeta">{t('role_foreman')}{f.building ? ` · ${t('bldg')} ${f.building}` : ''}</p>
                  <ul>
                    {kidsOf(tree, f.id).map((c) => (
                      <li key={c.id} className={c.vacant ? 'vac' : ''}>
                        <span>{nm(c)}</span>
                        <em>{c.role === 'apprentice' ? 'APR' : 'JM'}</em>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </section>
        );
      })}
      {bench.length > 0 && (
        <section className="poster-gf">
          <h2>{t('bench')} <small>· {bench.length}</small></h2>
          <ul className="poster-bench">{bench.map((p) => <li key={p.id}>{p.name} <em>{t(`role_${p.role}`)}</em></li>)}</ul>
        </section>
      )}
    </div>
  );
}

export function PosterSheet() {
  const t = useT();
  const set = useStore((s) => s.set);
  const scopeId = useStore((s) => s.scopeId);
  const checklist = useStore((s) => s.checklist);
  const [qr, setQr] = useState('');
  const url = location.origin + location.pathname + (scopeId ? `?rama=${encodeURIComponent(scopeId)}` : '');
  useEffect(() => {
    QRCode.toDataURL(url, { margin: 1, width: 220, color: { dark: '#000000', light: '#ffffff' } }).then(setQr, () => setQr(''));
  }, [url]);
  const print = () => {
    set({ checklist: { ...checklist, printed: true } });
    window.print();
  };
  return (
    <Sheet
      wide
      title={t('posterTitle')}
      onClose={() => set({ sheet: null })}
      footer={
        <button className="btn primary big" data-autofocus onClick={print}>
          <Icon name="print" /> {t('printNow')}
        </button>
      }
    >
      <p className="hint">{t('posterHint')}</p>
      <div className="poster-preview"><Poster qr={qr} url={url} /></div>
      {createPortal(<div className="poster-print"><Poster qr={qr} url={url} /></div>, document.body)}
    </Sheet>
  );
}
