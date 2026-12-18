/** Shell de la Bitácora: barra superior (conexión + pendientes), contenido, barra inferior de pulgar. */
import { useEffect } from 'react';
import { EDIFICIO } from '../data/f301';
import { Ajustes, AVISO_BORRAR, AYUDA_SYNC, isInstalled } from './components/Ajustes';
import { BitacoraHoy, ResumenSheet } from './components/Bitacora';
import { EquipoSheet, ZonaSheet } from './components/Equipo';
import { DiaSheet, Historial } from './components/Historial';
import { Leyenda, Plano } from './components/Plano';
import { RegistrarSheet } from './components/Registrar';
import { AVISO_FICTICIO } from './core/compact';
import { byTime } from './core/model';
import { repo, useFb } from './store';

function useSyncTriggers() {
  const syncNow = useFb((s) => s.syncNow);
  useEffect(() => {
    void syncNow('apertura');
    const vis = () => { if (document.visibilityState === 'visible') void syncNow('visible'); };
    const online = () => void syncNow('online'); // se verifica con ping real dentro de drain
    document.addEventListener('visibilitychange', vis);
    window.addEventListener('online', online);
    // Con el WiFi del sitio: mientras la app está abierta, reintenta seguido si hay pendientes.
    const tick = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      const { pending, conn } = useFb.getState();
      if (pending > 0 || conn !== 'en-linea') void syncNow('intervalo');
    }, 30_000);
    const slow = setInterval(() => { if (document.visibilityState === 'visible') void syncNow('pull'); }, 120_000);
    return () => { document.removeEventListener('visibilitychange', vis); window.removeEventListener('online', online); clearInterval(tick); clearInterval(slow); };
  }, [syncNow]);
}

function Revocada() {
  const r = useFb((s) => s.revoked)!;
  async function copiarPendientes() {
    const d = await repo.loadAll();
    const txt = d.entries.filter((e) => e._sync !== 'synced').sort(byTime((x) => x.created_at))
      .map((e) => `${e.created_at} [${e.tipo}] ${e.texto ?? ''}`).join('\n');
    try { await navigator.clipboard.writeText(txt || '(sin entradas pendientes de texto)'); } catch { /* */ }
  }
  return (
    <div className="fb-revocada" role="alertdialog" aria-label="Sesión revocada">
      <h2>🔒 Sesión revocada</h2>
      {r.wiped
        ? <p>El link de esta bitácora cambió. Todo lo de este teléfono ya estaba en el servidor, así que se borró la copia local. Pide el link nuevo, ábrelo y vuelve a instalar la app.</p>
        : <>
            <p>El link de esta bitácora cambió. Este teléfono tiene <b>{r.pending} registro(s) sin sincronizar</b>: <b>NO se borraron</b> (todavía no existen en el servidor).</p>
            <p>Pide el link nuevo y ábrelo en este mismo teléfono (mismo navegador) para que se suban. No borres la app.</p>
            <button className="fb-btn" onClick={() => void copiarPendientes()}>📋 Copiar mis pendientes como texto</button>
          </>}
    </div>
  );
}

const fecha = () => new Date().toLocaleDateString('es', { weekday: 'short', day: 'numeric', month: 'short' });

export default function App() {
  const s = useFb();
  useEffect(() => { void s.init(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useSyncTriggers();
  useEffect(() => {
    if (!s.toast) return;
    const t = setTimeout(() => s.say(null), 3500);
    return () => clearTimeout(t);
  }, [s.toast]); // eslint-disable-line react-hooks/exhaustive-deps

  if (s.revoked) return <Revocada />;
  const resumenHoy = s.data.summaries.filter((x) => x.day === s.today).length;
  const sheet = s.sheet;

  return (
    <div className="fb-app">
      <header className="fb-top">
        <div className="fb-top-tit"><b>{EDIFICIO.nombre}</b> <span>{fecha()}</span></div>
        <button className={`fb-conn c-${s.conn}`} onClick={() => s.go('ajustes')} data-testid="conexion"
          title={AYUDA_SYNC} aria-label={`${s.conn === 'en-linea' ? 'En línea' : s.conn === 'sin-senal' ? 'Sin señal' : 'Comprobando'}; ${s.pending} pendientes`}>
          {s.conn === 'en-linea' ? '🟢 En línea' : s.conn === 'sin-senal' ? '🔴 Sin señal' : '⚪ …'}
          {s.pending > 0 && <span className="fb-pend" data-testid="contador-pendientes">⏳ {s.pending}</span>}
        </button>
        <button className="fb-icon" onClick={() => s.go('ajustes')} aria-label="Ajustes">⚙️</button>
      </header>
      {s.pending > 0 && <div className="fb-banner fb-banner-warn">⏳ {s.pending} pendiente(s) de sync. {AVISO_BORRAR}</div>}
      {!isInstalled() && <div className="fb-banner" data-testid="no-instalada">📲 App NO instalada: instálala para que el navegador no borre tus datos. <button className="fb-btn-link" onClick={() => s.go('ajustes')}>Cómo</button></div>}
      {s.updateReady && <div className="fb-banner">⬆️ Hay versión nueva. <button className="fb-btn-link" onClick={() => s.updateReady?.()}>Actualizar</button> (termina lo que estés grabando primero)</div>}

      <main className="fb-main">
        {s.tab === 'plano' && (
          <div className="fb-plano-page">
            <Leyenda />
            {s.ready && <Plano />}
            <p className="fb-aviso-mini fb-pie">{AVISO_FICTICIO}{resumenHoy ? ` · Turno cerrado ${resumenHoy}×` : ''}</p>
          </div>
        )}
        {s.tab === 'bitacora' && <BitacoraHoy />}
        {s.tab === 'historial' && <Historial />}
        {s.tab === 'ajustes' && <Ajustes />}
      </main>

      <nav className="fb-bottom" aria-label="Navegación">
        <button aria-current={s.tab === 'plano'} onClick={() => s.go('plano')}>🗺️<span>Plano</span></button>
        <button aria-current={s.tab === 'bitacora'} onClick={() => s.go('bitacora')}>📓<span>Bitácora</span></button>
        <button className="fb-mas" data-testid="registrar" onClick={() => s.open({ kind: 'registrar' })} aria-label="Registrar">＋<span>Registrar</span></button>
        <button aria-current={s.tab === 'historial'} onClick={() => s.go('historial')}>🗂️<span>Historial</span></button>
        <button aria-current={s.tab === 'ajustes'} onClick={() => s.go('ajustes')}>⚙️<span>Ajustes</span></button>
      </nav>

      {sheet?.kind === 'equipo' && <EquipoSheet key={sheet.key} k={sheet.key} />}
      {sheet?.kind === 'zona' && <ZonaSheet k={sheet.key} />}
      {sheet?.kind === 'registrar' && <RegistrarSheet tipo={sheet.tipo} zone={sheet.zone} equipment={sheet.equipment} />}
      {sheet?.kind === 'resumen' && <ResumenSheet id={sheet.id} />}
      {sheet?.kind === 'dia' && <DiaSheet day={sheet.day} highlight={sheet.highlight} />}
      {s.toast && <div className="fb-toast" role="status">{s.toast}</div>}
    </div>
  );
}
