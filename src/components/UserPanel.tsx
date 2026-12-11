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
  const [email, setEmail] = useState('');
  const [nombre, setNombre] = useState('');
  const [newRole, setNewRole] = useState<AppRole>('viewer');
  const [msg, setMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = async () => {
    if (!supabase) return;
    const { data } = await supabase.from('profiles').select('*').order('created_at');
    if (data) setProfiles(data as Profile[]);
  };

  useEffect(() => { load(); }, []);

  const invite = async () => {
    if (!supabase || !email.trim() || !nombre.trim()) return;
    setLoading(true);
    setMsg(null);

    // Crear usuario con contraseña temporal
    const tempPw = crypto.randomUUID().slice(0, 12);
    const { data, error } = await supabase.auth.admin.createUser({
      email: email.trim(),
      password: tempPw,
      email_confirm: true,
    });

    if (error) {
      // Fallback: invitar por email (si admin API no está disponible desde el cliente)
      const { data: invData, error: invErr } = await supabase.auth.admin.inviteUserByEmail(email.trim());
      if (invErr) {
        setMsg(`Error: ${invErr.message}. Crea el usuario manualmente en Supabase Auth.`);
        setLoading(false);
        return;
      }
      if (invData.user) {
        await supabase.from('profiles').insert({
          user_id: invData.user.id,
          nombre: nombre.trim(),
          rol: newRole,
        });
        setMsg(`Invitación enviada a ${email.trim()}. Rol: ${newRole}.`);
      }
    } else if (data.user) {
      await supabase.from('profiles').insert({
        user_id: data.user.id,
        nombre: nombre.trim(),
        rol: newRole,
      });
      setMsg(`Usuario creado. Contraseña temporal: ${tempPw} — el usuario debe cambiarla al entrar.`);
    }

    setEmail('');
    setNombre('');
    setLoading(false);
    load();
  };

  const toggleActive = async (p: Profile) => {
    if (!supabase) return;
    await supabase.from('profiles').update({ activo: !p.activo }).eq('user_id', p.user_id);
    load();
  };

  const changeRole = async (p: Profile, rol: AppRole) => {
    if (!supabase) return;
    await supabase.from('profiles').update({ rol }).eq('user_id', p.user_id);
    load();
  };

  return (
    <section>
      <h3>{t('userManage')}</h3>
      <div className="user-list">
        {profiles.map((p) => (
          <div key={p.user_id} className={'user-row' + (p.activo ? '' : ' inactive')}>
            <span className="user-name">{p.nombre}</span>
            <select value={p.rol} onChange={(e) => changeRole(p, e.target.value as AppRole)}>
              <option value="owner">Owner</option>
              <option value="admin">Admin</option>
              <option value="viewer">Viewer</option>
            </select>
            <button className="btn small" onClick={() => toggleActive(p)}>
              {p.activo ? t('userDeactivate') : t('userActivate')}
            </button>
          </div>
        ))}
      </div>
      <div className="user-invite">
        <h4>{t('userInvite')}</h4>
        <div className="fields">
          <label>
            <span>{t('loginEmail')}</span>
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="correo@ejemplo.com" />
          </label>
          <label>
            <span>{t('userName')}</span>
            <input value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder="Nombre completo" />
          </label>
          <label>
            <span>{t('userRole')}</span>
            <select value={newRole} onChange={(e) => setNewRole(e.target.value as AppRole)}>
              <option value="viewer">Viewer</option>
              <option value="admin">Admin</option>
            </select>
          </label>
        </div>
        <button className="btn primary" onClick={invite} disabled={loading || !email.trim() || !nombre.trim()}>
          <Icon name="plus" /> {t('userCreate')}
        </button>
        {msg && <p className="user-msg">{msg}</p>}
      </div>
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
