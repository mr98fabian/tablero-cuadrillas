/**
 * Registrar (botón ＋): 5 botones enormes. Mínimo = tipo + (texto | foto | audio); todo lo demás opcional.
 * Meta: ≤ 5 toques y < 60 s. Guardar = 1 toque; se guarda en el teléfono al instante (con o sin señal).
 */
import { useEffect, useRef, useState } from 'react';
import { EQUIPOS, ZONAS, etiquetaLugar } from '../../data/f301';
import { NO_TOCAR } from '../core/compact';
import { compressPhoto, MAX_VOZ_MS, startRecording, type Grabacion } from '../media';
import type { EntryType } from '../shared/protocol';
import { useFb } from '../store';
import { Hoja } from './Equipo';

const TIPOS: { t: EntryType; label: string; ayuda: string }[] = [
  { t: 'hecho', label: '✅ Hecho', ayuda: 'Algo que se terminó o avanzó' },
  { t: 'problema', label: '⚠️ Problema', ayuda: 'Algo salió mal o bloquea' },
  { t: 'idea', label: '💡 Idea', ayuda: 'Mejora o posible solución' },
  { t: 'foto', label: '📷 Foto', ayuda: 'Cámara directo, con hora' },
  { t: 'voz', label: '🎤 Voz', ayuda: 'Nota de voz (máx. 3 min)' },
];
const CHIPS_PROBLEMA = ['Falta material', 'Equipo dañado', 'Falla de prueba', 'Esperando a otro gremio', 'Seguridad', 'Falta info / planos', NO_TOCAR];

export function RegistrarSheet({ tipo: tipo0, zone: zone0, equipment: eq0 }: { tipo?: EntryType; zone?: string | null; equipment?: string | null }) {
  const s = useFb();
  const [tipo, setTipo] = useState<EntryType | undefined>(tipo0);
  const [texto, setTexto] = useState('');
  const [chips, setChips] = useState<string[]>([]);
  const [lugar, setLugar] = useState<string>(eq0 ? `eq:${eq0}` : zone0 ? `z:${zone0}` : '');
  const [foto, setFoto] = useState<{ blob: Blob; url: string } | null>(null);
  const [voz, setVoz] = useState<(Grabacion & { url: string }) | null>(null);
  const [grabando, setGrabando] = useState<null | { stop(): Promise<Grabacion>; cancel(): void; t0: number }>(null);
  const [seg, setSeg] = useState(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!grabando) return;
    const i = setInterval(() => setSeg(Math.floor((performance.now() - grabando.t0) / 1000)), 250);
    return () => clearInterval(i);
  }, [grabando]);
  useEffect(() => () => grabando?.cancel(), [grabando]);

  const elegir = (t: EntryType) => {
    setTipo(t);
    setErr(null);
    if (t === 'foto') setTimeout(() => fileRef.current?.click(), 0); // cámara directo
  };

  async function onFoto(f: File | undefined) {
    if (!f) return;
    setBusy(true);
    try {
      const blob = await compressPhoto(f);
      setFoto({ blob, url: URL.createObjectURL(blob) });
    } catch (e) {
      setErr(`No se pudo procesar la foto: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  async function grabar() {
    setErr(null);
    try {
      let stopRef: (() => void) | null = null;
      const r = await startRecording(() => stopRef?.());
      const g = { ...r, t0: performance.now() };
      stopRef = () => void parar(g);
      setGrabando(g);
    } catch (e) {
      setErr(`No se pudo grabar: ${(e as Error).message}. Revisa el permiso de micrófono.`);
    }
  }
  async function parar(g = grabando) {
    if (!g) return;
    const r = await g.stop();
    setGrabando(null);
    setVoz({ ...r, url: URL.createObjectURL(r.blob) });
  }

  const zone = lugar.startsWith('z:') ? lugar.slice(2) : null;
  const equipment = lugar.startsWith('eq:') ? lugar.slice(3) : null;
  const puede = !!tipo && !busy && !grabando && (
    tipo === 'foto' ? !!foto : tipo === 'voz' ? !!voz : texto.trim().length > 0
  );

  async function guardar() {
    if (!tipo || !puede) return;
    setBusy(true);
    try {
      await s.addEntry({
        tipo, texto, chips, zone, equipment,
        media: tipo === 'foto' && foto ? { blob: foto.blob, mime: 'image/jpeg', kind: 'foto' }
          : tipo === 'voz' && voz ? { blob: voz.blob, mime: voz.mime, kind: 'audio', ms: voz.ms } : undefined,
      });
      s.say('Guardado ✓ en el teléfono — se sube solo cuando agarra el WiFi');
      s.open(null);
    } catch {
      setBusy(false); // el aviso (p. ej. sin espacio) ya lo mostró el store
    }
  }

  return (
    <Hoja title={tipo ? TIPOS.find((x) => x.t === tipo)!.label : 'Registrar'} onClose={() => s.open(null)}
      sub={<span className="fb-sub">📍 {lugar ? etiquetaLugar(zone, equipment) : 'Sin lugar'}</span>}>
      {!tipo && (
        <div className="fb-tipos fb-tipos-grandes">
          {TIPOS.map((x) => (
            <button key={x.t} className={`fb-tipo t-${x.t}`} onClick={() => elegir(x.t)}>
              <span>{x.label}</span><small>{x.ayuda}</small>
            </button>
          ))}
        </div>
      )}
      <input ref={fileRef} type="file" accept="image/*" capture="environment" hidden data-testid="foto-input" onChange={(e) => void onFoto(e.target.files?.[0])} />
      {tipo && (
        <div className="fb-form">
          {tipo === 'problema' && (
            <div className="fb-chips" role="group" aria-label="¿Qué pasó? ¿Qué lo frena?">
              {CHIPS_PROBLEMA.map((c) => (
                <button key={c} className={`fb-chip ${chips.includes(c) ? 'on' : ''} ${c === NO_TOCAR ? 'no-tocar' : ''}`} aria-pressed={chips.includes(c)}
                  onClick={() => setChips((x) => (x.includes(c) ? x.filter((y) => y !== c) : [...x, c]))}>{c}</button>
              ))}
            </div>
          )}
          {tipo === 'foto' && (
            foto
              ? <img className="fb-foto-prev" src={foto.url} alt="Vista previa de la foto" />
              : <button className="fb-btn fb-btn-grande" onClick={() => fileRef.current?.click()} disabled={busy}>{busy ? 'Procesando…' : '📷 Tomar foto'}</button>
          )}
          {tipo === 'voz' && (
            <div className="fb-voz">
              {!grabando && !voz && <button className="fb-btn fb-btn-grande t-voz" onClick={() => void grabar()}>🎤 Grabar</button>}
              {grabando && (
                <button className="fb-btn fb-btn-grande fb-grabando" onClick={() => void parar()}>
                  ⏹ Parar · {Math.floor(seg / 60)}:{String(seg % 60).padStart(2, '0')} / {MAX_VOZ_MS / 60000}:00
                </button>
              )}
              {voz && <audio controls src={voz.url} />}
            </div>
          )}
          <textarea className="fb-input fb-texto" autoFocus={tipo !== 'foto' && tipo !== 'voz'} rows={3} maxLength={4000} value={texto} onChange={(e) => setTexto(e.target.value)}
            placeholder={tipo === 'foto' ? 'Pie de foto (opcional)' : tipo === 'voz' ? 'Nota escrita (opcional)' : tipo === 'problema' ? '¿Qué pasó? ¿Qué lo frena?' : tipo === 'idea' ? '¿Qué se podría mejorar?' : '¿Qué se hizo?'} />
          <label className="fb-label">Lugar (opcional)
            <select className="fb-input" value={lugar} onChange={(e) => setLugar(e.target.value)}>
              <option value="">Sin lugar</option>
              {ZONAS.map((z) => (
                <optgroup key={z.key} label={z.nombre}>
                  <option value={`z:${z.key}`}>{z.nombre} (zona)</option>
                  {EQUIPOS.filter((e) => e.zone === z.key).map((e) => <option key={e.key} value={`eq:${e.key}`}>{e.corto} — {e.nombre}</option>)}
                </optgroup>
              ))}
            </select>
          </label>
          {err && <p className="fb-error" role="alert">{err}</p>}
          <button className="fb-guardar" disabled={!puede} onClick={() => void guardar()}>Guardar</button>
          {!tipo0 && <button className="fb-btn-link" onClick={() => { setTipo(undefined); setFoto(null); setVoz(null); }}>Cambiar tipo</button>}
        </div>
      )}
    </Hoja>
  );
}
