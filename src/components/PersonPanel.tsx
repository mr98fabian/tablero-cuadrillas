import { useEffect, useRef, useState } from 'react';
import { certStatus, type Alert } from '../lib/alerts';
import { headcount, initials, inBench, ratio } from '../lib/counts';
import { routeOf } from '../lib/search';
import { BENCH, CERT_TYPES, ROLES, isCrew, type Person } from '../lib/types';
import { useStore, useT } from '../store';
import { BuildingDot, SpanBadge, St } from './Badges';
import { useCanEdit } from './Chrome';
import { buildingColor, buildingsOf, useModel } from './hooks';
import { Icon } from './Icon';

export function alertText(t: ReturnType<typeof useT>, a: Alert): string {
  switch (a.kind) {
    case 'span': return a.level === 'crit' ? t('a_spanCrit', { n: a.n ?? 0 }) : t('a_spanWarn', { n: a.n ?? 0 });
    case 'certExpired': return t('a_certExpired', { cert: a.cert ?? '', n: a.days ?? 0 });
    case 'certSoon': return t('a_certSoon', { cert: a.cert ?? '', n: a.days ?? 0 });
    case 'noCpr': return t('a_noCpr');
    case 'noForeman': return t('a_noForeman', { n: a.n ?? 0 });
    case 'behind': return t('a_behind', { n: a.n ?? 0 });
    case 'missingReq': return t('a_missingReq', { cert: a.cert ?? '' });
  }
}

function InlineText({ value, onSave, label, big }: { value: string; onSave: (v: string) => void; label: string; big?: boolean }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  const save = () => {
    const x = v.trim();
    if (x && x !== value) onSave(x);
    else setV(value);
  };
  return (
    <label className={'inline' + (big ? ' big' : '')}>
      <span className="sr">{label}</span>
      <input value={v} aria-label={label} onChange={(e) => setV(e.target.value)} onBlur={save}
        onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') { setV(value); } }} />
    </label>
  );
}

export function PersonPanel() {
  const t = useT();
  const canEdit = useCanEdit();
  const { people, tree, alerts } = useModel();
  const id = useStore((s) => s.selectedId);
  const pinnedId = useStore((s) => s.pinnedId);
  const set = useStore((s) => s.set);
  const update = useStore((s) => s.updatePerson);
  const move = useStore((s) => s.movePerson);
  const del = useStore((s) => s.deletePerson);
  const [certType, setCertType] = useState(CERT_TYPES[0]!);
  const [certDate, setCertDate] = useState('');
  const sheetRef = useRef<HTMLElement>(null);
  const dragStart = (e: React.PointerEvent) => {
    const el = sheetRef.current;
    if (!el) return;
    const y0 = e.clientY;
    let dy = 0;
    const mv = (ev: PointerEvent) => {
      dy = Math.max(0, ev.clientY - y0);
      el.style.transform = `translateY(${dy}px)`;
    };
    const up = () => {
      window.removeEventListener('pointermove', mv);
      window.removeEventListener('pointerup', up);
      el.style.transform = '';
      if (dy > 90) useStore.getState().set({ selectedId: null });
    };
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', up);
  };
  const p: Person | undefined = id && id !== BENCH ? tree.byId.get(id) : undefined;
  if (!p) return null;

  const crew = isCrew(p.role);
  const n = headcount(tree, p.id);
  const r = ratio(tree, p.id);
  const mine = alerts.filter((a) => a.personId === p.id);
  const buildings = buildingsOf(people);
  const pct = p.circuitsAssigned ? Math.round(((p.circuitsDone ?? 0) / p.circuitsAssigned) * 100) : 0;
  const benched = inBench(tree, p) && p.role !== 'jefatura';
  const head = p.role === 'jefatura';
  const close = () => set({ selectedId: null });
  const askDelete = () =>
    set({
      confirm: {
        title: t('deleteTitle', { name: p.vacant ? t('vacant') : p.name }),
        body: n ? t('deleteBodyN', { n }) : t('deleteBody'),
        ok: t('deleteOk'),
        onOk: () => del(p.id),
      },
    });

  return (
    <aside className="panel" aria-label={t('personCard')} ref={sheetRef}>
      <div className="panel-top">
        <div className="grabber" aria-hidden="true" onPointerDown={dragStart} />
        <button className="btn ghost" onClick={close}><Icon name="x" /> {t('close')}</button>
      </div>
      <div className="panel-head">
        <span className={'avatar xl r-' + p.role}>{p.vacant ? '+' : initials(p.name)}</span>
        <div className="grow">
          {p.vacant ? <div className="pname">{t('vacant')}</div> : canEdit ? <InlineText big value={p.name} label={t('f_name')} onSave={(name) => update(p.id, { name })} /> : <div className="pname">{p.name}</div>}
          <div className="p-meta">
            {t(`role_${p.role}`)}
            {p.title ? ` · ${p.title}` : ''}
            {p.role === 'apprentice' && <span className="chip">APR</span>}
            {' · '}
            <BuildingDot color={buildingColor(buildings, p.building)} building={p.building} />
          </div>
          <div className="route">{routeOf(tree, p) || (benched ? t('bench') : t('topLevel'))}</div>
        </div>
      </div>

      <div className="panel-body">
        {canEdit && !head && (
          <button className="btn primary big" data-autofocus onClick={() => set({ sheet: { type: 'move', id: p.id } })}>
            <Icon name="move" /> {t('moveTo')}
          </button>
        )}
        {p.phone && !p.vacant && (
          <div className="contact">
            <a className="btn big" href={`tel:${p.phone}`}><Icon name="phone" /> {t('call')}</a>
            <a className="btn big" href={`sms:${p.phone}`}><Icon name="msg" /> {t('text')}</a>
          </div>
        )}
        {p.role === 'foreman' && (
          <section>
            <h3>{t('crew')}</h3>
            <div className="stats">
              <div><b className="num">{n}</b><span>{t('people')}</span></div>
              <div><b className="num">{r.jm}:{r.apr}</b><span>JM : APR</span></div>
              <div><SpanBadge n={n} /></div>
            </div>
            <div className="progress-head">
              <span>{t('circuits')}</span>
              <span className="num">{p.circuitsDone ?? 0} / {p.circuitsAssigned ?? 0} · {pct}%</span>
            </div>
            <div className="progress" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={t('circuits')}>
              <i style={{ transform: `scaleX(${Math.min(pct, 100) / 100})` }} />
            </div>
            {canEdit && (
              <div className="fields two">
                <label>
                  <span>{t('circuitsDone')}</span>
                  <input type="number" min={0} inputMode="numeric" defaultValue={p.circuitsDone ?? 0} key={'d' + p.id + p.circuitsDone}
                    onBlur={(e) => +e.target.value !== (p.circuitsDone ?? 0) && update(p.id, { circuitsDone: Math.max(0, +e.target.value || 0) })} />
                </label>
                <label>
                  <span>{t('circuitsAssigned')}</span>
                  <input type="number" min={0} inputMode="numeric" defaultValue={p.circuitsAssigned ?? 0} key={'a' + p.id + p.circuitsAssigned}
                    onBlur={(e) => +e.target.value !== (p.circuitsAssigned ?? 0) && update(p.id, { circuitsAssigned: Math.max(0, +e.target.value || 0) })} />
                </label>
              </div>
            )}
          </section>
        )}
        {(p.role === 'super' || p.role === 'gf') && (
          <section>
            <h3>{t('team')}</h3>
            <div className="stats"><div><b className="num">{n}</b><span>{t('people')}</span></div></div>
          </section>
        )}

        {mine.length > 0 && (
          <section>
            <h3>{t('alerts')}</h3>
            <ul className="plain">
              {mine.map((a) => <li key={a.key}><St level={a.level}>{alertText(t, a)}</St></li>)}
            </ul>
          </section>
        )}

        {!p.vacant && !head && (
          <section>
            <h3>{t('certs')}</h3>
            {!p.certs.length && <St level="warn">{t('certsNone')}</St>}
            <ul className="plain certs">
              {p.certs.map((c, i) => {
                const s = certStatus(c);
                const txt = s.days === null ? t('c_noExpiry') : s.days < 0 ? t('c_expired', { n: -s.days }) : s.level === 'ok' ? t('c_validUntil', { d: c.expires! }) : t('c_expiresIn', { n: s.days });
                return (
                  <li key={c.type + i}>
                    <span className="cert-name">{c.type}</span>
                    <St level={s.level}>{txt}</St>
                    {canEdit && (
                      <button className="btn small" onClick={() => update(p.id, { certs: p.certs.filter((_, j) => j !== i) })}>
                        <Icon name="x" size={18} /> {t('remove')}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
            {canEdit && (
              <div className="add-cert">
                <label><span className="sr">{t('certType')}</span>
                  <select value={certType} onChange={(e) => setCertType(e.target.value)}>
                    {CERT_TYPES.map((c) => <option key={c}>{c}</option>)}
                  </select>
                </label>
                <label><span className="sr">{t('certDate')}</span>
                  <input type="date" value={certDate} onChange={(e) => setCertDate(e.target.value)} aria-label={t('certDate')} />
                </label>
                <button className="btn" onClick={() => { update(p.id, { certs: [...p.certs.filter((c) => c.type !== certType), { type: certType, expires: certDate || null }] }); setCertDate(''); }}>
                  <Icon name="plus" /> {t('addCert')}
                </button>
              </div>
            )}
          </section>
        )}

        {canEdit && (
          <section>
            <h3>{t('editData')}</h3>
          <div className="fields">
            {!p.vacant && (
              <label className="span2">
                <span>{t('f_title')}</span>
                <input defaultValue={p.title ?? ''} key={'t' + p.id + (p.title ?? '')} placeholder={t('titlePh')}
                  onBlur={(e) => e.target.value.trim() !== (p.title ?? '') && update(p.id, { title: e.target.value.trim() || undefined })} />
              </label>
            )}
            {!head && (
              <label>
                <span>{t('f_role')}</span>
                <select value={p.role} onChange={(e) => update(p.id, { role: e.target.value as Person['role'] })}>
                  {ROLES.filter((x) => x !== 'jefatura').map((x) => <option key={x} value={x}>{t(`role_${x}`)}</option>)}
                </select>
              </label>
            )}
            <label>
              <span>{t('f_building')}</span>
              <input list="bldgs" defaultValue={p.building} key={p.id + p.building} onBlur={(e) => e.target.value.trim() !== p.building && update(p.id, { building: e.target.value.trim() })} />
              <datalist id="bldgs">{buildings.map((b) => <option key={b} value={b} />)}</datalist>
            </label>
            {!p.vacant && (
              <label>
                <span>{t('f_nickname')}</span>
                <input defaultValue={p.nickname ?? ''} key={p.id + (p.nickname ?? '')} onBlur={(e) => e.target.value.trim() !== (p.nickname ?? '') && update(p.id, { nickname: e.target.value.trim() || undefined })} />
              </label>
            )}
            {!p.vacant && (
              <label>
                <span>{t('f_phone')}</span>
                <input type="tel" defaultValue={p.phone ?? ''} key={p.id + (p.phone ?? '')} onBlur={(e) => e.target.value.trim() !== (p.phone ?? '') && update(p.id, { phone: e.target.value.trim() || undefined })} />
              </label>
            )}
          </div>
          </section>
        )}

        <div className="panel-actions">
          {canEdit && !crew && (
            <button className="btn big" onClick={() => set({ sheet: { type: 'add', parentId: p.id } })}>
              <Icon name="plus" /> {t('addHere')}
            </button>
          )}
          {canEdit && p.vacant && (
            <button className="btn big" onClick={() => update(p.id, { vacant: false, name: t('newPerson') })}>
              <Icon name="users" /> {t('fillVacant')}
            </button>
          )}
          {!p.vacant && (
            <button className={'btn big' + (pinnedId === p.id ? ' on' : '')} aria-pressed={pinnedId === p.id} onClick={() => set({ pinnedId: pinnedId === p.id ? null : p.id })}>
              <Icon name="pin" /> {pinnedId === p.id ? t('unpin') : t('pinMine')}
            </button>
          )}
        </div>

        {canEdit && (
          <div className="danger-zone">
            {p.role !== 'super' && !head && !benched && (
              <button className="btn" onClick={() => move(p.id, BENCH)}>
                <Icon name="users" /> {t('sendToBench')}
              </button>
            )}
            {!head && (
              <button className="btn danger" onClick={askDelete}>
                <Icon name="trash" /> {p.vacant ? t('deleteVacant') : t('deletePerson')}
              </button>
            )}
          </div>
        )}
      </div>
      {/* Teléfono (pantalla completa): «Listo» siempre abajo y sobre el teclado. Al tocarlo, el campo
          activo pierde el foco primero, así que su cambio se guarda antes de cerrar. */}
      <div className="panel-foot">
        <button className="btn primary big" onClick={close}>
          <Icon name="ok" /> {canEdit ? t('doneEditing') : t('close')}
        </button>
      </div>
    </aside>
  );
}
