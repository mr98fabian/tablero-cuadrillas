/** Ajustes mínimos (DISENO §4.6 + investigación §2b): nombre, sync, instalar, almacenamiento, avisos, piel. */
import { useEffect, useState } from 'react';
import { AVISO_FICTICIO } from '../core/compact';
import { useFb } from '../store';

// ─── Pieles del blueprint ───
export type Piel = 'azul' | 'blanco' | 'negro';
const PIELES: { key: Piel; label: string }[] = [
  { key: 'azul', label: 'Azul' },
  { key: 'blanco', label: 'Blanco' },
  { key: 'negro', label: 'Negro' },
];
const PIEL_KEY = 'fb-piel';

export function getPiel(): Piel {
  if (typeof localStorage === 'undefined') return 'azul';
  const v = localStorage.getItem(PIEL_KEY);
  return (v === 'azul' || v === 'blanco' || v === 'negro') ? v : 'azul';
}

export function setPiel(p: Piel) {
  localStorage.setItem(PIEL_KEY, p);
  document.documentElement.setAttribute('data-piel', p);
}

export function initPiel() {
  document.documentElement.setAttribute('data-piel', getPiel());
}

export const AYUDA_SYNC = 'Se sincroniza solo cuando agarra el WiFi: al abrir la app, al volver a ella, después de guardar y cada rato mientras está abierta. Sin señal, todo se guarda en el teléfono y nada se pierde.';
export const AVISO_BORRAR = 'Si borras la app de la pantalla de inicio con pendientes de sync, se pierden.';

const mb = (n: number | null) => (n === null ? '—' : `${(n / 1024 / 1024).toFixed(1)} MB`);

type BIP = Event & { prompt(): Promise<void> };
let deferred: BIP | null = null;
if (typeof window !== 'undefined') window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e as BIP; });

export const isInstalled = () =>
  window.matchMedia?.('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone === true;

export function Ajustes() {
  const s = useFb();
  const [nombre, setNombre] = useState(s.byName);
  const [disp, setDisp] = useState(s.deviceName);
  const [guardado, setGuardado] = useState(false);
  const [canPrompt, setCanPrompt] = useState(!!deferred);
  const [piel, setPielLocal] = useState<Piel>(getPiel());
  useEffect(() => { void s.refreshStorage(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const cambiarPiel = (p: Piel) => {
    setPiel(p);
    setPielLocal(p);
  };

  return (
    <div className="fb-page fb-ajustes">
      <h2 className="fb-h2">Ajustes</h2>

      <section className="fb-card">
        <h3>Piel del plano</h3>
        <p className="fb-sub">Aspecto visual del mapa y la interfaz.</p>
        <div className="fb-piel-selector" role="radiogroup" aria-label="Seleccionar piel">
          {PIELES.map((p) => (
            <button
              key={p.key}
              className={`fb-piel-btn ${piel === p.key ? 'activa' : ''}`}
              data-p={p.key}
              role="radio"
              aria-checked={piel === p.key}
              onClick={() => cambiarPiel(p.key)}
            >
              {p.label}
            </button>
          ))}
        </div>
      </section>

      <section className="fb-card">
        <h3>Mi nombre</h3>
        <p className="fb-sub">Firma pasos y entradas en este teléfono.</p>
        <input className="fb-input" value={nombre} maxLength={80} onChange={(e) => { setNombre(e.target.value); setGuardado(false); }} placeholder="Ej. Foreman Demo" aria-label="Mi nombre" />
        <input className="fb-input" value={disp} maxLength={80} onChange={(e) => { setDisp(e.target.value); setGuardado(false); }} placeholder="Nombre del teléfono (opcional)" aria-label="Nombre del teléfono" />
        <button className="fb-btn" onClick={async () => { await s.setNames(nombre, disp); setGuardado(true); }}>{guardado ? '✓ Guardado' : 'Guardar'}</button>
      </section>

      <section className="fb-card" data-testid="estado-sync">
        <h3>Sincronización</h3>
        <p><b>{s.conn === 'en-linea' ? '🟢 En línea' : s.conn === 'sin-senal' ? '🔴 Sin señal' : '⚪ Comprobando…'}</b> · Pendientes: <b data-testid="pendientes">{s.pending}</b>{s.rejected.length ? ` · Rechazados: ${s.rejected.length}` : ''}</p>
        <p className="fb-sub">Última sync: {s.lastSync ? new Date(s.lastSync).toLocaleString() : 'nunca'}{s.lastError ? ` · Último error: ${s.lastError}` : ''}</p>
        <button className="fb-btn fb-btn-grande" disabled={s.syncing} onClick={() => void s.syncNow('manual')}>{s.syncing ? 'Sincronizando…' : '🔄 Sincronizar ahora'}</button>
        <p className="fb-ayuda">{AYUDA_SYNC}</p>
        <p className="fb-aviso">⚠️ {AVISO_BORRAR}</p>
        {s.rejected.length > 0 && (
          <details>
            <summary>Ver rechazados ({s.rejected.length})</summary>
            <ul>{s.rejected.map((r) => <li key={r.id}>{r.t} · {r.lastError}</li>)}</ul>
          </details>
        )}
      </section>

      <section className="fb-card">
        <h3>Almacenamiento del teléfono</h3>
        <p>Almacenamiento persistente: <b data-testid="persist">{s.storage.persisted === null ? 'no disponible' : s.storage.persisted ? 'concedido ✅' : 'no concedido (el navegador decide)'}</b></p>
        <p>Uso / cuota: <b>{mb(s.storage.usage)} / {mb(s.storage.quota)}</b></p>
        <button className="fb-btn-sec" onClick={async () => { try { await navigator.storage?.persist?.(); } catch { /* */ } await s.refreshStorage(); }}>Pedir almacenamiento persistente</button>
      </section>

      <section className="fb-card">
        <h3>Instalar la app</h3>
        <p>Estado: <b>{isInstalled() ? 'instalada ✅' : 'NO instalada'}</b></p>
        {canPrompt && <button className="fb-btn" onClick={async () => { await deferred?.prompt(); deferred = null; setCanPrompt(false); }}>📲 Instalar ahora</button>}
        <p><b>Android (Chrome):</b> menú ⋮ → «Instalar app» o «Agregar a pantalla principal».</p>
        <p><b>iPhone (Safari):</b> botón Compartir → «Agregar a inicio». Instala primero y registra después.</p>
      </section>

      <section className="fb-card">
        <h3>Info</h3>
        <p>{AVISO_FICTICIO}</p>
        {s.updateReady && <button className="fb-btn" onClick={() => s.updateReady?.()}>⬆️ Actualizar a la versión nueva</button>}
      </section>
    </div>
  );
}
