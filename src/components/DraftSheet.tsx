import { useMemo } from 'react';
import { alertsByForeman, computeAlerts } from '../lib/alerts';
import { buildTree, kidsOf } from '../lib/counts';
import { BENCH } from '../lib/types';
import { draftChanges, useStore, useT } from '../store';
import { SpanBadge, St } from './Badges';
import { Sheet } from './Sheet';

export function DraftSheet() {
  const t = useT();
  const people = useStore((s) => s.people);
  const draft = useStore((s) => s.draft);
  const set = useStore((s) => s.set);
  const apply = useStore((s) => s.applyDraft);
  const discard = useStore((s) => s.discardDraft);

  const diff = useMemo(() => {
    if (!draft) return null;
    const tb = buildTree(people);
    const ta = buildTree(draft);
    const ab = alertsByForeman(tb, computeAlerts(tb));
    const aa = alertsByForeman(ta, computeAlerts(ta));
    const size = (tr: typeof tb, id: string) => kidsOf(tr, id).filter((p) => !p.vacant).length;
    const ids = new Set([...tb.byId.values(), ...ta.byId.values()].filter((p) => p.role === 'foreman').map((p) => p.id));
    const rows = [...ids]
      .map((id) => {
        const f = ta.byId.get(id) ?? tb.byId.get(id)!;
        const before = tb.byId.has(id) ? size(tb, id) : 0;
        const after = ta.byId.has(id) ? size(ta, id) : 0;
        const sb = ab.get(id) ?? new Set<string>();
        const sa = aa.get(id) ?? new Set<string>();
        const added = [...sa].filter((k) => !sb.has(k)).length;
        const resolved = [...sb].filter((k) => !sa.has(k)).length;
        return { id, name: f.vacant ? t('vacant') : f.name, before, after, added, resolved };
      })
      .filter((r) => r.before !== r.after || r.added || r.resolved)
      .sort((a, b) => a.name.localeCompare(b.name));
    return {
      rows,
      benchBefore: size(tb, BENCH),
      benchAfter: size(ta, BENCH),
      totalBefore: people.filter((p) => !p.vacant).length,
      totalAfter: draft.filter((p) => !p.vacant).length,
      added: rows.reduce((s, r) => s + r.added, 0),
      resolved: rows.reduce((s, r) => s + r.resolved, 0),
      changes: draftChanges(people, draft),
    };
  }, [people, draft, t]);
  if (!diff) return null;

  const onApply = () =>
    diff.changes > 10
      ? set({ confirm: { title: t('applyTitle'), body: t('applyBody', { n: diff.changes }), ok: t('applyDraft'), onOk: apply } })
      : apply();

  return (
    <Sheet
      wide
      title={t('draftTitle')}
      onClose={() => set({ sheet: null })}
      footer={
        <>
          <button className="btn big" onClick={discard}>{t('discardDraft')}</button>
          <button className="btn primary big" onClick={onApply}>{t('applyDraft')} ({diff.changes})</button>
        </>
      }
    >
      <div className="stats">
        <div><b className="num">{diff.changes}</b><span>{t('peopleChanged')}</span></div>
        <div><b className="num">{diff.totalBefore} → {diff.totalAfter}</b><span>{t('people')}</span></div>
        <div><b className="num">{diff.benchBefore} → {diff.benchAfter}</b><span>{t('bench')}</span></div>
        <div><b className="num">+{diff.added} / −{diff.resolved}</b><span>{t('alertsNewResolved')}</span></div>
      </div>
      {diff.rows.length ? (
        <ul className="diff-grid">
          {diff.rows.map((r) => (
            <li key={r.id} className="diff-card">
              <b className="name">{r.name}</b>
              <div className="ba" aria-label={t('beforeAfter')}>
                <div><span>{t('before')}</span><b className="num">{r.before}</b></div>
                <div><span>{t('after')}</span><b className="num">{r.after}</b><em className="num">({r.after - r.before >= 0 ? '+' : '−'}{Math.abs(r.after - r.before)})</em></div>
              </div>
              <SpanBadge n={r.after} />
              <span className="row-gap">
                {r.added > 0 && <St level="warn">{t('nNew', { n: r.added })}</St>}
                {r.resolved > 0 && <St level="ok">{t('nResolved', { n: r.resolved })}</St>}
                {!r.added && !r.resolved && <St level="ok">{t('noAlerts')}</St>}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="empty-note"><b>{t('draftEmpty')}</b><span>{t('draftEmptyHint')}</span></p>
      )}
    </Sheet>
  );
}
