/** Panel de equipo: frente 2D (RPP o equipo) + su secuencia en modo MOP estricto (DISENO §4.2), y panel de zona. */
import { useState } from 'react';
import { EQUIPO_POR_KEY, EQUIPOS, ZONA_POR_KEY, type ZoneKey } from '../../data/f301';
import { SECUENCIA_POR_KEY } from '../../data/secuencias-f301';
import { hora } from '../core/compact';
import { byTime } from '../core/model';
import { canUnmark, latestRunDe, runProgress, runState } from '../core/sequence';
import { equipmentStatus, problemOpen, zoneStatus } from '../core/status';
import type { EntryType } from '../shared/protocol';
import { useFb } from '../store';
import { EntryCard } from './Bitacora';
import { FrenteEquipo } from './FrenteEquipo';
import { FrenteRpp } from './FrenteRpp';
import { COLOR_TXT, FILL } from './Plano';

export function Hoja({ title, children, onClose, sub }: { title: string; sub?: React.ReactNode; children: React.ReactNode; onClose: () => void }) {
  return (
    <div className="fb-hoja" role="dialog" aria-modal="true" aria-label={title}>
      <header className="fb-hoja-top">
        <button className="fb-volver" onClick={onClose} aria-label="Cerrar">‹ Volver</button>
        <div className="fb-hoja-tit"><h2>{title}</h2>{sub}</div>
      </header>
      <div className="fb-hoja-body">{children}</div>
    </div>
  );
}

export function EquipoSheet({ k }: { k: string }) {
  const s = useFb();
  const eq = EQUIPO_POR_KEY[k]!;
  const st = equipmentStatus(k, s.data, s.today);
  const [queHace, setQueHace] = useState(false);
  const [aborto, setAborto] = useState(false);
  const [nota, setNota] = useState('');
  const [conNota, setConNota] = useState(false);
  const close = () => s.open(null);

  const seq = eq.secuencia ? SECUENCIA_POR_KEY[eq.secuencia] : undefined;
  // Solo la corrida de ESTA vía (secuencia MOP): nunca la del frente del mismo equipo.
  const run = seq ? latestRunDe(s.data.runs, k, seq.key) : undefined;
  const marks = run ? s.data.marks.filter((m) => m.run_id === run.id) : [];
  const prog = seq ? runProgress(seq, marks) : undefined;
  const estado = seq && run ? runState(seq, run, marks, s.data.events) : undefined;
  const problemas = s.data.entries.filter((e) => e.equipment_key === k && problemOpen(e, s.data.events));
  const recientes = s.data.entries.filter((e) => e.equipment_key === k).sort(byTime((x) => x.created_at)).reverse().slice(0, 5);

  return (
    <Hoja title={`${eq.corto} · ${eq.nombre}`} onClose={close}
      sub={<span className="fb-chip-estado" style={{ background: FILL[st.color] }} data-testid="estado-equipo">{COLOR_TXT[st.color]}{st.novedad ? ' · 🔵 novedad hoy' : ''}</span>}>
      {estado === 'abierta' && (
        <button className="fb-abortar" onClick={() => setAborto(true)}>⛔ ABORTAR / ECHAR PARA ATRÁS</button>
      )}
      <button className="fb-btn-sec" onClick={() => setQueHace((x) => !x)} aria-expanded={queHace}>❓ ¿Qué hace este equipo?</button>
      {queHace && <p className="fb-quehace">{eq.queHace}</p>}

      {problemas.length > 0 && (
        <section className="fb-card fb-card-rojo">
          <h3>⚠️ Problemas abiertos ({problemas.length})</h3>
          {problemas.map((p) => (
            <div key={p.id} className="fb-prob">
              <span>{hora(p.created_at)} — {p.texto}</span>
              <button className="fb-btn-ok" onClick={() => void s.event('problema', p.id, 'problema_resuelto')}>✅ Problema resuelto</button>
            </div>
          ))}
        </section>
      )}

      {eq.via && (
        <section className="fb-card">
          <p>Este banco se energiza <b>dentro de la secuencia de {EQUIPO_POR_KEY[eq.via]!.corto}</b>; su color combina esa corrida con su propio frente (interconexiones).</p>
          <button className="fb-btn" onClick={() => s.open({ kind: 'equipo', key: eq.via! })}>Abrir {EQUIPO_POR_KEY[eq.via]!.corto}</button>
        </section>
      )}

      {eq.cables && <FrenteRpp k={k} />}

      {eq.frente && <FrenteEquipo k={k} />}

      {seq && (
        <section className="fb-seq" aria-label={seq.nombre}>
          <h3>{seq.nombre} <small>rev. {seq.revision}</small></h3>
          <p className="fb-aviso-mini">Plantilla genérica de práctica. El trabajo real sigue el MOP oficial del sitio.</p>
          {seq.aguasArriba && <p className="fb-aguas">Aguas arriba: {seq.aguasArriba}.</p>}
          {(!run || estado !== 'abierta') && (
            <div className="fb-card">
              {estado === 'completada' && <p>✅ Completada {hora(marks.at(-1)?.done_at ?? run!.started_at)}{run?.lead_name ? ` · ${run.lead_name}` : ''}.</p>}
              {estado === 'abortada' && <p>⛔ Corrida abortada con {prog!.marcados.length} de {prog!.total} pasos.</p>}
              <button className="fb-btn fb-btn-grande" onClick={() => void s.startRun(k)}>
                {run ? '▶ Empezar corrida nueva' : '▶ Empezar secuencia'}
              </button>
            </div>
          )}
          {run && prog && estado === 'abierta' && (
            <>
              <div className="fb-progreso" aria-label={`Paso ${prog.marcados.length} de ${prog.total}`}>
                <div style={{ width: `${(prog.marcados.length / prog.total) * 100}%` }} />
                <span>Paso {prog.marcados.length} de {prog.total}</span>
              </div>
              <ol className="fb-pasos">
                {seq.pasos.map((p) => {
                  const m = prog.porOrden.get(p.orden);
                  const next = prog.siguiente === p.orden;
                  return (
                    <li key={p.orden} className={`fb-paso ${m ? 'hecho' : next ? 'siguiente' : 'bloqueado'}`} data-orden={p.orden}>
                      <div className="fb-paso-num">{m ? '✓' : p.orden}</div>
                      <div className="fb-paso-body">
                        <div className="fb-paso-tags">
                          {p.fase === 'H0' && <span className="tag h0">H0 prerrequisito</span>}
                          {p.fase === 'cierre' && <span className="tag">Cierre</span>}
                          {p.hold && <span className="tag hold">HOLD</span>}
                        </div>
                        {p.hold && !m && <div className="fb-hold">ALTO — verifica antes de seguir</div>}
                        <p className="fb-accion">{p.accion}</p>
                        <p className="fb-esperado"><b>Resultado esperado:</b> {p.esperado}</p>
                        {m && <p className="fb-marca">✅ {m.by_name ?? 'sin nombre'} · {hora(m.done_at)}{m.nota ? ` · «${m.nota}»` : ''}</p>}
                        {next && (
                          <>
                            {conNota && <input className="fb-input" placeholder="Nota corta (opcional)" value={nota} maxLength={300} onChange={(e) => setNota(e.target.value)} />}
                            <div className="fb-paso-acciones">
                              <button className="fb-hecho" data-testid={`hecho-${p.orden}`} onClick={() => { void s.markStep(run.id, p.orden, conNota ? nota : null); setNota(''); setConNota(false); }}>
                                HECHO{p.hold ? ' — verificado' : ''}
                              </button>
                              {!conNota && <button className="fb-btn-sec" onClick={() => setConNota(true)}>＋ nota</button>}
                            </div>
                          </>
                        )}
                        {!m && !next && <button className="fb-hecho" disabled data-testid={`hecho-${p.orden}`} aria-disabled="true">🔒 Primero el paso {prog.siguiente}</button>}
                        {m && canUnmark(prog, p.orden) && (
                          <button className="fb-btn-link" onClick={() => { if (confirm(`¿Desmarcar el paso ${p.orden}? Queda registrado como corrección.`)) void s.unmarkStep(run.id, p.orden); }}>
                            Desmarcar este paso
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ol>
            </>
          )}
        </section>
      )}

      <button className="fb-btn fb-btn-grande" onClick={() => s.open({ kind: 'registrar', equipment: k, zone: eq.zone })}>＋ Registrar en {eq.corto}</button>
      {recientes.length > 0 && (
        <section>
          <h3>Últimas entradas de {eq.corto}</h3>
          {recientes.map((e) => <EntryCard key={e.id} e={e} />)}
        </section>
      )}

      {aborto && seq && run && (
        <div className="fb-modal" role="alertdialog" aria-label="Abortar secuencia">
          <div className="fb-modal-box">
            <h3>⛔ Abortar {seq.nombre}</h3>
            <h4>Condiciones de paro</h4>
            <ul>{seq.abortar.condiciones.map((c) => <li key={c}>{c}</li>)}</ul>
            <h4>Plan de regreso</h4>
            <ol>{seq.abortar.regreso.map((c) => <li key={c}>{c}</li>)}</ol>
            <button className="fb-abortar" onClick={() => { void s.abortRun(run.id); setAborto(false); }}>Confirmar ABORTAR</button>
            <button className="fb-btn-sec" onClick={() => setAborto(false)}>Seguir con la secuencia</button>
          </div>
        </div>
      )}
    </Hoja>
  );
}

const TIPOS: { t: EntryType; label: string }[] = [
  { t: 'hecho', label: '✅ Hecho' }, { t: 'problema', label: '⚠️ Problema' }, { t: 'idea', label: '💡 Idea' }, { t: 'foto', label: '📷 Foto' }, { t: 'voz', label: '🎤 Voz' },
];

export function ZonaSheet({ k }: { k: string }) {
  const s = useFb();
  const z = ZONA_POR_KEY[k as ZoneKey]!;
  const st = zoneStatus(k, s.data, s.today);
  const eqs = EQUIPOS.filter((e) => e.zone === k);
  const problemas = s.data.entries.filter((e) => e.zone_key === k && !e.equipment_key && problemOpen(e, s.data.events));
  return (
    <Hoja title={z.nombre} onClose={() => s.open(null)} sub={<span className="fb-chip-estado" style={{ background: FILL[st.color] }}>{COLOR_TXT[st.color]}</span>}>
      <h3>Registrar entrada en esta zona</h3>
      <div className="fb-tipos">
        {TIPOS.map((x) => <button key={x.t} className={`fb-tipo t-${x.t}`} onClick={() => s.open({ kind: 'registrar', tipo: x.t, zone: k })}>{x.label}</button>)}
      </div>
      {problemas.length > 0 && (
        <section className="fb-card fb-card-rojo">
          <h3>⚠️ Problemas de la zona</h3>
          {problemas.map((p) => (
            <div key={p.id} className="fb-prob"><span>{p.texto}</span>
              <button className="fb-btn-ok" onClick={() => void s.event('problema', p.id, 'problema_resuelto')}>✅ Problema resuelto</button></div>
          ))}
        </section>
      )}
      {eqs.length > 0 && <h3>Equipos</h3>}
      <div className="fb-lista-eq">
        {eqs.map((e) => {
          const es = equipmentStatus(e.key, s.data, s.today);
          return <button key={e.key} className="fb-btn fb-eq-btn" onClick={() => s.open({ kind: 'equipo', key: e.key })}><i style={{ background: FILL[es.color] }} />{e.corto} — {COLOR_TXT[es.color]}</button>;
        })}
      </div>
    </Hoja>
  );
}
