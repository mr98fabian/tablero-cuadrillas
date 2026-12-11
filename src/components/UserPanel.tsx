import { useEffect, useState } from 'react';
import { supabase, type AppRole, type Profile } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { useT } from '../store';
import { Icon } from './Icon';
import { Sheet } from './Sheet';

interface AuditEntry {
  id: number;
  accion: string;
  entidad: string;
  entidad_id: string | null;
  antes: Record<string, unknown> | null;
  despues: Record<string, unknown> | null;
  created_at: string;
}

export function UserPanel({ onClose }: { onClose: () => void }) {
  const t = useT();
  const { role } = useAuth();
  if (role !== 'owner') return null;

  return (
    <Sheet title={t('userPanelTitle')} onClose={onClose}>
      <UserManager />
      <AuditLog />
    </Sheet>
  );
}

function UserManager() {
  const t = useT();
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [loading, setLoading] = useState(false);

  const load = async () => {
    if (!supabase) return;
    const { data } = await supabase.from('profiles').select('*').order('created_at');
    if (data) setProfiles(data as Profile[]);
  };

  useEffect(() => { load(); }, []);

  const activateAs = async (p: Profile, rol: AppRole) => {
    if (!supabase) return;
    setLoading(true);
    await supabase.from('profiles').update({ rol, activo: true }).eq('user_id', p.user_id);
    setLoading(false);
    load();
  };

  const deactivate = async (p: Profile) => {
    if (!supabase) return;
    setLoading(true);
    await supabase.from('profiles').update({ activo: false }).eq('user_id', p.user_id);
    setLoading(false);
    load();
  };

  const changeRole = async (p: Profile, rol: AppRole) => {
    if (!supabase) return;
    await supabase.from('profiles').update({ rol }).eq('user_id', p.user_id);
    load();
  };

  const pending = profiles.filter((p) => !p.activo);
  const active = profiles.filter((p) => p.activo);

  return (
    <section>
      <h3>{t('userManage')}</h3>
      <p className="user-guide">{t('userGuide')}</p>

      {pending.length > 0 && (
        <>
          <h4>{t('userPending')}</h4>
          <div className="user-list">
            {pending.map((p) => (
              <div key={p.user_id} className="user-row inactive">
                <span className="user-name">{p.nombre}</span>
                <div className="user-actions">
                  <button className="btn small primary" onClick={() => activateAs(p, 'viewer')} disabled={loading}>
                    {t('activateAsViewer')}
                  </button>
                  <button className="btn small" onClick={() => activateAs(p, 'admin')} disabled={loading}>
                    {t('activateAsAdmin')}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      {active.length > 0 && (
        <>
          <h4>{t('userActive')}</h4>
          <div className="user-list">
            {active.map((p) => (
              <div key={p.user_id} className="user-row">
                <span className="user-name">{p.nombre}</span>
                <select value={p.rol} onChange={(e) => changeRole(p, e.target.value as AppRole)}>
                  <option value="owner">Owner</option>
                  <option value="admin">Admin</option>
                  <option value="viewer">Viewer</option>
                </select>
                <button className="btn small" onClick={() => deactivate(p)} disabled={loading}>
                  {t('userDeactivate')}
                </button>
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

function AuditLog() {
  const t = useT();
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!supabase) return;
    setLoading(true);
    supabase
      .from('audit_log')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(50)
      .then(({ data }) => {
        if (data) setEntries(data as AuditEntry[]);
        setLoading(false);
      });
  }, []);

  const fmtDate = (iso: string) => {
    const d = new Date(iso);
    return d.toLocaleDateString('es-MX', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  };

  return (
    <section>
      <h3>{t('auditTitle')}</h3>
      {loading ? (
        <p>{t('loginLoading')}</p>
      ) : entries.length === 0 ? (
        <p>{t('auditEmpty')}</p>
      ) : (
        <div className="audit-list">
          {entries.map((e) => (
            <div key={e.id} className="audit-row">
              <span className="audit-date">{fmtDate(e.created_at)}</span>
              <span className={'audit-action a-' + e.accion}>{e.accion}</span>
              <span className="audit-entity">{e.entidad}</span>
              <span className="audit-name">
                {(e.despues?.name as string) ?? (e.antes?.name as string) ?? e.entidad_id ?? ''}
              </span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

/** Botón de exportar respaldo completo (owner). */
export function BackupButton() {
  const t = useT();
  const { role } = useAuth();
  if (role !== 'owner') return null;

  const download = async () => {
    if (!supabase) return;
    const [{ data: people }, { data: profiles }] = await Promise.all([
      supabase.from('people').select('*'),
      supabase.from('profiles').select('user_id, nombre, rol, activo'),
    ]);
    const blob = new Blob(
      [JSON.stringify({ people, profiles, exported_at: new Date().toISOString() }, null, 2)],
      { type: 'application/json' },
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `cuadrillas-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <button className="btn big" onClick={download}>
      <Icon name="download" /> {t('backupExport')}
    </button>
  );
}
