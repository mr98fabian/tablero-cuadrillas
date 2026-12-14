import { useCallback, useState } from 'react';
import { pathTo } from '../lib/counts';
import { useVoice } from '../lib/voice';
import { BENCH, PARENT_ROLE, ROLES, isCrew, type Role } from '../lib/types';
import { useStore, useT } from '../store';
import { useModel } from './hooks';
import { Icon } from './Icon';
import { Sheet } from './Sheet';

export function AddSheet({ parentId }: { parentId?: string }) {
  const t = useT();
  const lang = useStore((s) => s.lang);
  const { tree } = useModel();
  const add = useStore((s) => s.addPeople);
  const set = useStore((s) => s.set);
  const selectedId = useStore((s) => s.selectedId);
  const scopeId = useStore((s) => s.scopeId);

  // Contexto: donde está parado el usuario decide foreman, rol y edificio.
  // Si tocaste a alguien (o "Agregar aquí"), la persona nueva va con esa gente.
  // Si solo estás viendo una rama, lo más común es un journeyman: entra a Sin asignar y eliges foreman abajo.
  const picked = parentId ?? selectedId;
  const ctx = (() => {
    if (!picked || picked === BENCH) return null;
    const p = tree.byId.get(picked);
    if (!p) return null;
    return isCrew(p.role) ? (pathTo(tree, p.id).pop() ?? null) : p;
  })();
  const scopeBuilding = scopeId && scopeId !== BENCH ? (tree.byId.get(scopeId)?.building ?? '') : '';
  const childRole = (r?: Role): Role => (r === 'jefatura' ? 'super' : r === 'super' ? 'gf' : r === 'gf' ? 'foreman' : 'journeyman');

  const [name, setName] = useState('');
  const [many, setMany] = useState(false);
  const [role, setRole] = useState<Role>(childRole(ctx?.role));
  const [boss, setBoss] = useState<string>(ctx?.id ?? '');
  const [building, setBuilding] = useState(ctx?.building ?? scopeBuilding);
  const onVoice = useCallback((text: string) => setName((v) => (v ? v + '\n' : '') + text.replace(/\b\w/g, (c) => c.toUpperCase())), []);
  const voice = useVoice(lang, onVoice);

  const bosses = [...tree.byId.values()].filter((x) => x.role === PARENT_ROLE[role]).sort((a, b) => a.name.localeCompare(b.name));
  // Un super nuevo cuelga de la jefatura aunque no se elija (no existe super en Sin asignar).
  const bossOk = bosses.some((b) => b.id === boss) ? boss : role === 'super' ? (bosses[0]?.id ?? '') : '';
  const names = (many ? name.split('\n') : [name.replace(/\n/g, ' ')]).map((x) => x.trim()).filter(Boolean);
  const save = () => {
    if (!names.length) return;
    const b = bossOk ? tree.byId.get(bossOk) : undefined;
    add(names, { parentId: b ? b.id : null, role, building: building.trim() || b?.building || '' });
  };

  return (
    <Sheet
      full
      title={many ? t('addMany') : t('addPerson')}
      onClose={() => set({ sheet: null })}
      footer={
        <button className="btn primary big" disabled={!names.length} onClick={save}>
          <Icon name="plus" /> {names.length > 1 ? t('saveN', { n: names.length }) : t('savePerson')}
        </button>
      }
    >
      <div className="fields one">
        <label>
          <span>{many ? t('f_names') : t('f_name')}</span>
          {many ? (
            <textarea rows={6} value={name} autoCapitalize="words" autoCorrect="off" spellCheck={false} data-autofocus placeholder={t('namesPh')} onChange={(e) => setName(e.target.value)} />
          ) : (
            <input value={name} data-autofocus placeholder={t('namePh')} autoComplete="off" autoCapitalize="words" autoCorrect="off" spellCheck={false} enterKeyHint="done" onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && save()} />
          )}
        </label>
        <div className="row-gap">
          {voice.supported && (
            <button className={'btn' + (voice.listening ? ' on' : '')} onClick={voice.toggle}>
              <Icon name="mic" /> {voice.listening ? t('listening') : t('dictate')}
            </button>
          )}
          <button className="btn" onClick={() => setMany(!many)}>
            <Icon name="users" /> {many ? t('addOne') : t('addMany')}
          </button>
        </div>
      </div>
      <p className="hint">{t('addHint')}</p>
      <div className="fields">
        <label>
          <span>{t('f_role')}</span>
          <select value={role} onChange={(e) => setRole(e.target.value as Role)}>
            {ROLES.filter((x) => x !== 'jefatura').map((x) => <option key={x} value={x}>{t(`role_${x}`)}</option>)}
          </select>
        </label>
        {role !== 'jefatura' && (
          <label>
            <span>{t('f_boss')}</span>
            <select value={bossOk} onChange={(e) => { setBoss(e.target.value); const b = tree.byId.get(e.target.value); if (b?.building) setBuilding(b.building); }}>
              <option value="">{t('bench')}</option>
              {bosses.map((b) => <option key={b.id} value={b.id}>{b.vacant ? t('vacant') : b.name}{b.building ? ` · ${t('bldg')} ${b.building}` : ''}</option>)}
            </select>
          </label>
        )}
        <label>
          <span>{t('f_building')}</span>
          <input value={building} onChange={(e) => setBuilding(e.target.value)} />
        </label>
      </div>
    </Sheet>
  );
}
