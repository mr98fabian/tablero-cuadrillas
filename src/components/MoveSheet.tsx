import { useMemo, useState } from 'react';
import { missingRequired } from '../lib/alerts';
import { headcount, kidsOf, parentKey, pathTo, validTargets } from '../lib/counts';
import { norm } from '../lib/search';
import { BENCH, isCrew, type Person } from '../lib/types';
import { useStore, useT } from '../store';
import { SpanBadge, St } from './Badges';
import { useModel } from './hooks';
import { Icon } from './Icon';
import { Sheet } from './Sheet';

export function MoveSheet({ id }: { id: string }) {
  const t = useT();
  const { tree } = useModel();
  const recents = useStore((s) => s.recents);
  const freq = useStore((s) => s.freq);
  const move = useStore((s) => s.movePerson);
  const set = useStore((s) => s.set);
  const [q, setQ] = useState('');
  const p = tree.byId.get(id);
  const data = useMemo(() => {
    if (!p) return null;
    const cur = parentKey(tree.byId, p);
    const all = validTargets(tree, p).filter((x) => x.id !== cur);
    const ok = new Set(all.map((x) => x.id));
    const rec = recents.filter((r) => ok.has(r)).map((r) => tree.byId.get(r)!);
    const fr = Object.entries(freq)
      .filter(([k, v]) => ok.has(k) && v > 1 && !rec.some((r) => r.id === k))
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([k]) => tree.byId.get(k)!);
    const groups = new Map<string, Person[]>();
    for (const x of all) {
      const boss = pathTo(tree, x.id).pop();
      const g = boss ? boss.name : x.role === 'super' ? '' : t('bench');
      groups.set(g, [...(groups.get(g) ?? []), x]);
    }
    return { cur, all, rec, fr, groups: [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0])) };
  }, [p, tree, recents, freq, t]);
  if (!p || !data) return null;

  const n = headcount(tree, p.id);
  const miss = missingRequired(p);
  const nq = norm(q);
  const match = (x: Person) => !nq || norm(x.name + ' ' + (x.nickname ?? '') + ' ' + x.building).includes(nq);

  const target = (x: Person) => {
    const size = x.role === 'foreman' ? kidsOf(tree, x.id).filter((k) => !k.vacant).length : headcount(tree, x.id);
    return (
      <button key={x.id} className="target" onClick={() => move(p.id, x.id)}>
        <span className="grow">
          <span className="name">{x.vacant ? `${t('vacant')} (${t(`role_${x.role}`)})` : x.name}</span>
          <span className="meta">
            {x.building ? `${t('bldg')} ${x.building} · ` : ''}
            {t('nPeople', { n: size })}
          </span>
        </span>
        {x.role === 'foreman' && isCrew(p.role) && <SpanBadge n={size + 1} />}
      </button>
    );
  };

  return (
    <Sheet title={t('moveTitle', { name: p.vacant ? t('vacant') : p.name })} onClose={() => set({ sheet: null })}>
      {n > 0 && (
        <p className="callout">
          <Icon name="users" /> {t('movesWith', { n })}
        </p>
      )}
      {miss.length > 0 && (
        <p className="callout">
          <St level="warn">{t('missingWarn', { name: p.name, certs: miss.join(', ') })}</St>
        </p>
      )}
      {!nq && data.rec.length > 0 && (
        <section>
          <h3>{t('recent')}</h3>
          <div className="targets">{data.rec.map(target)}</div>
        </section>
      )}
      {!nq && data.fr.length > 0 && (
        <section>
          <h3>{t('frequent')}</h3>
          <div className="targets">{data.fr.map(target)}</div>
        </section>
      )}
      <label className="search-field block">
        <Icon name="search" />
        <span className="sr">{t('searchDest')}</span>
        <input type="search" value={q} placeholder={t('searchDest')} onChange={(e) => setQ(e.target.value)} data-autofocus={data.all.length > 8 ? true : undefined} />
      </label>
      {data.groups.map(([g, list]) => {
        const shown = list.filter(match);
        if (!shown.length) return null;
        return (
          <section key={g}>
            {g && <h3>{p.role === 'gf' ? g : `${isCrew(p.role) ? 'GF' : 'Super'} ${g}`}</h3>}
            <div className="targets">{shown.map(target)}</div>
          </section>
        );
      })}
      {!data.all.length && <p className="empty-note">{t('noTargets', { role: t(`role_${p.role}`) })}</p>}
      {data.cur !== BENCH && p.role !== 'super' && p.role !== 'jefatura' && (
        <section className="spaced">
          <div className="targets">
            <button className="target ghosty" onClick={() => move(p.id, BENCH)}>
              <span className="grow">
                <span className="name">{t('bench')}</span>
                <span className="meta">{t('benchHint')}</span>
              </span>
            </button>
          </div>
        </section>
      )}
    </Sheet>
  );
}
