/** Bitácora del día (timeline con sello de sync), tarjeta de entrada, cierre de turno y vista del resumen. */
import { useEffect, useMemo, useState } from 'react';
import { ZONAS, etiquetaLugar } from '../../data/f301';
import { hora, TITULOS, type Secciones } from '../core/compact';
import { byTime, type Local } from '../core/model';
import { ideaEstado, problemOpen, type IdeaEstado } from '../core/status';
import { mediaUrl } from '../net';
import type { EntryRow, EntryType } from '../shared/protocol';
import { repo, useFb } from '../store';
import { Hoja } from './Equipo';

const ICON: Record<EntryType, string> = { hecho: '✅', problema: '⚠️', idea: '💡', foto: '📷', voz: '🎤' };
const SELLO = { pending: '⏳ pendiente', synced: '✅ sincronizada', rejected: '⚠️ rechazada' } as const;

function MediaView({ entryId }: { entryId: string }) {
  const all = useFb((s) => s.data.media); // selector estable (Zustand v5): filtrar fuera del selector
  const media = useMemo(() => all.filter((m) => m.entry_id === entryId), [all, entryId]);
  const [urls, setUrls] = useState<Record<string, string>>({});
  useEffect(() => {
    let alive = true;
    const made: string[] = [];
    void (async () => {
      for (const m of media) {
        const b = await repo.localBlob(m.id);
        if (b) { const u = URL.createObjectURL(b); made.push(u); if (alive) setUrls((x) => ({ ...x, [m.id]: u })); }
      }
    })();
    return () => { alive = false; made.forEach((u) => URL.revokeObjectURL(u)); };
  }, [media.map((m) => m.id).join()]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      {media.map((m) => {
        const u = urls[m.id];
        if (!u) {
          return m._sync === 'synced'
            ? <button key={m.id} className="fb-btn-link" onClick={async () => { const x = await mediaUrl(m.id); if (x) setUrls((y) => ({ ...y, [m.id]: x })); }}>{m.kind === 'foto' ? '📷 Ver foto (del servidor)' : '🎤 Oír audio (del servidor)'}</button>
            : <span key={m.id} className="fb-sub">Archivo no disponible en este teléfono</span>;
        }
        return m.kind === 'foto' ? <img key={m.id} className="fb-foto" src={u} alt="Foto de la entrada" loading="lazy" /> : <audio key={m.id} controls src={u} />;
      })}
    </>
  );
}

export function EntryCard({ e, highlight }: { e: Local<EntryRow>; highlight?: boolean }) {
  const s = useFb();
  const abierto = e.tipo === 'problema' && problemOpen(e, s.data.events);
  const ie = e.tipo === 'idea' ? ideaEstado(e, s.data.events) : null;
  return (
    <article id={`e-${e.id}`} className={`fb-entry t-${e.tipo} ${highlight ? 'fb-hl' : ''}`} data-testid="entrada" data-tipo={e.tipo} data-sync={e._sync}>
      <header>
        <span className="fb-entry-tipo">{ICON[e.tipo]} {e.tipo.toUpperCase()}{e.auto ? ' · auto' : ''}</span>
        <time>{hora(e.created_at)}</time>
        <span className={`fb-sello s-${e._sync}`} title={e._err}>{SELLO[e._sync]}</span>
      </header>
      <div className="fb-entry-lugar">{etiquetaLugar(e.zone_key, e.equipment_key)}</div>
      {e.texto && <p className="fb-entry-texto">{e.texto}</p>}
      {e.chips.length > 0 && <div className="fb-chips-mini">{e.chips.map((c) => <span key={c}>{c}</span>)}</div>}
      {(e.tipo === 'foto' || e.tipo === 'voz') && <MediaView entryId={e.id} />}
      {e._sync === 'rejected' && <p className="fb-error">Rechazada: {e._err}</p>}
      {e.tipo === 'problema' && (
        <div className="fb-entry-acc">
          <span className={abierto ? 'fb-abierto' : 'fb-resuelto'}>{abierto ? 'ABIERTO' : 'RESUELTO'}</span>
          {abierto
            ? <button className="fb-btn-ok" onClick={() => void s.event('problema', e.id, 'problema_resuelto')}>✅ Problema resuelto</button>
            : <button className="fb-btn-link" onClick={() => void s.event('problema', e.id, 'problema_reabierto')}>Reabrir</button>}
        </div>
      )}
      {ie && <IdeaEstados id={e.id} estado={ie} />}
    </article>
  );
}

export function IdeaEstados({ id, estado }: { id: string; estado: IdeaEstado }) {
  const ev = useFb((s) => s.event);
  const ops: { k: IdeaEstado; l: string }[] = [{ k: 'vista', l: '👀 vista' }, { k: 'planeada', l: '📋 planeada' }, { k: 'hecha', l: '✅ hecha' }];
  return (
    <div className="fb-entry-acc" role="group" aria-label="Estado de la idea">
      {ops.map((o) => (
        <button key={o.k} className={`fb-chip ${estado === o.k ? 'on' : ''}`} aria-pressed={estado === o.k}
          onClick={() => void ev('idea', id, `idea_${o.k}` as 'idea_vista')}>{o.l}</button>
      ))}
    </div>
  );
}

export function Timeline({ entries, highlight }: { entries: Local<EntryRow>[]; highlight?: string }) {
  const grupos = useMemo(() => {
    const sorted = [...entries].sort(byTime((x) => x.created_at)).reverse();
    const out: { h: string; es: Local<EntryRow>[] }[] = [];
    for (const e of sorted) {
      const h = `${hora(e.created_at).slice(0, 2)}:00`;
      if (out.at(-1)?.h !== h) out.push({ h, es: [] });
      out.at(-1)!.es.push(e);
    }
    return out;
  }, [entries]);
  useEffect(() => {
    if (highlight) document.getElementById(`e-${highlight}`)?.scrollIntoView({ block: 'center' });
  }, [highlight]);
  if (!entries.length) return <p className="fb-vacio">Nada registrado todavía. Toca <b>＋ Registrar</b>.</p>;
  return (
    <div className="fb-timeline">
      {grupos.map((g) => (
        <section key={g.h}><h4 className="fb-hora">{g.h}</h4>{g.es.map((e) => <EntryCard key={e.id} e={e} highlight={e.id === highlight} />)}</section>
      ))}
    </div>
  );
}

export function BitacoraHoy() {
  const s = useFb();
  const [tipo, setTipo] = useState<EntryType | ''>('');
  const [zona, setZona] = useState('');
  const hoy = s.data.entries.filter((e) => e.client_day === s.today && (!tipo || e.tipo === tipo) && (!zona || e.zone_key === zona));
  const resumenes = s.data.summaries.filter((x) => x.day === s.today).sort(byTime((x) => x.generated_at));
  const total = s.data.entries.filter((e) => e.client_day === s.today).length;
  return (
    <div className="fb-page">
      <h2 className="fb-h2">Bitácora de hoy · {s.today} <small>({total})</small></h2>
      <div className="fb-chips fb-scroll" role="group" aria-label="Filtrar por tipo">
        {(['', 'hecho', 'problema', 'idea', 'foto', 'voz'] as const).map((t) => (
          <button key={t || 'todo'} className={`fb-chip ${tipo === t ? 'on' : ''}`} onClick={() => setTipo(t)}>{t ? `${ICON[t]} ${t}` : 'Todo'}</button>
        ))}
      </div>
      <div className="fb-chips fb-scroll" role="group" aria-label="Filtrar por zona">
        <button className={`fb-chip ${!zona ? 'on' : ''}`} onClick={() => setZona('')}>Todas las zonas</button>
        {ZONAS.map((z) => <button key={z.key} className={`fb-chip ${zona === z.key ? 'on' : ''}`} onClick={() => setZona(z.key)}>{z.nombre}</button>)}
      </div>
      <Timeline entries={hoy} />
      <section className="fb-cierre">
        {resumenes.map((r) => (
          <button key={r.id} className="fb-btn" onClick={() => s.open({ kind: 'resumen', id: r.id })}>📋 Ver resumen v{r.version} ({hora(r.generated_at)})</button>
        ))}
        <button className="fb-btn fb-btn-grande fb-cerrar-turno" data-testid="cerrar-turno" onClick={async () => { const id = await s.closeShift(); s.open({ kind: 'resumen', id }); }}>
          {resumenes.length ? '🔁 Cerrar turno otra vez (nueva versión)' : '🌙 Cerrar turno'}
        </button>
        <p className="fb-sub">Cerrar turno crea el resumen del día. No borra nada: el detalle queda en Historial.</p>
      </section>
    </div>
  );
}

export function ResumenSheet({ id }: { id: string }) {
  const s = useFb();
  const r = s.data.summaries.find((x) => x.id === id);
  const [copiado, setCopiado] = useState(false);
  if (!r) return null;
  const sec = r.secciones as Secciones;
  async function copiar() {
    try {
      await navigator.clipboard.writeText(r!.texto);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = r!.texto;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    setCopiado(true);
  }
  return (
    <Hoja title={`Resumen ${r.day} · v${r.version}`} onClose={() => s.open(null)} sub={<span className="fb-sub">{r.entry_count} entradas · {hora(r.generated_at)}{r.by_name ? ` · ${r.by_name}` : ''}</span>}>
      <button className="fb-btn fb-btn-grande" data-testid="copiar-resumen" onClick={() => void copiar()}>{copiado ? '✓ Copiado' : '📋 Copiar resumen'}</button>
      <div className="fb-resumen" data-testid="resumen">
        {(Object.keys(TITULOS) as (keyof Secciones)[]).map((k) => (
          <section key={k}>
            <h3>{TITULOS[k]}</h3>
            {(sec[k] ?? []).length === 0 && <p className="fb-sub">(nada registrado)</p>}
            <ul>
              {(sec[k] ?? []).map((l, i) => (
                <li key={i}>
                  {l.ref?.t === 'entries'
                    ? <button className="fb-linea" data-ref={l.ref.id} onClick={() => s.open({ kind: 'dia', day: s.data.entries.find((e) => e.id === l.ref!.id)?.client_day ?? r.day, highlight: l.ref!.id })}>{l.texto}</button>
                    : <span>{l.texto}</span>}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      <p className="fb-aviso-mini">Cada línea enlaza a su entrada cruda. El detalle completo sigue en Historial.</p>
    </Hoja>
  );
}
