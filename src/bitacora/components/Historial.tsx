/** Historial: días con su resumen y conteos, buscador offline con filtros, bandeja de ideas. */
import { useMemo, useState } from 'react';
import { EQUIPOS, ZONAS } from '../../data/f301';
import { hora } from '../core/compact';
import { byTime } from '../core/model';
import { searchEntries, type Filtros } from '../core/search';
import { ideaEstado } from '../core/status';
import type { EntryType } from '../shared/protocol';
import { useFb } from '../store';
import { EntryCard, Timeline } from './Bitacora';
import { Hoja } from './Equipo';

export function Historial() {
  const [vista, setVista] = useState<'dias' | 'buscar' | 'ideas'>('dias');
  return (
    <div className="fb-page">
      <div className="fb-seg" role="tablist">
        <button role="tab" aria-selected={vista === 'dias'} onClick={() => setVista('dias')}>📅 Días</button>
        <button role="tab" aria-selected={vista === 'buscar'} onClick={() => setVista('buscar')}>🔎 Buscar</button>
        <button role="tab" aria-selected={vista === 'ideas'} onClick={() => setVista('ideas')}>💡 Ideas</button>
      </div>
      {vista === 'dias' && <Dias />}
      {vista === 'buscar' && <Buscar />}
      {vista === 'ideas' && <Ideas />}
    </div>
  );
}

function Dias() {
  const s = useFb();
  const dias = useMemo(() => {
    const m = new Map<string, Record<string, number>>();
    for (const e of s.data.entries) {
      const c = m.get(e.client_day) ?? {};
      c[e.tipo] = (c[e.tipo] ?? 0) + 1;
      c.total = (c.total ?? 0) + 1;
      m.set(e.client_day, c);
    }
    for (const r of s.data.summaries) if (!m.has(r.day)) m.set(r.day, { total: 0 });
    return [...m.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }, [s.data]);
  if (!dias.length) return <p className="fb-vacio">Todavía no hay días registrados.</p>;
  return (
    <ul className="fb-dias">
      {dias.map(([d, c]) => {
        const res = s.data.summaries.filter((r) => r.day === d).sort(byTime((x) => x.generated_at)).at(-1);
        return (
          <li key={d}>
            <button className="fb-dia" onClick={() => s.open({ kind: 'dia', day: d })}>
              <b>{d}</b> · {c.total ?? 0} entradas
              <small>✅{c.hecho ?? 0} ⚠️{c.problema ?? 0} 💡{c.idea ?? 0} 📷{c.foto ?? 0} 🎤{c.voz ?? 0}</small>
              <small>{res ? `📋 Resumen v${res.version} (${hora(res.generated_at)})` : 'Sin cerrar turno'}</small>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

export function DiaSheet({ day, highlight }: { day: string; highlight?: string }) {
  const s = useFb();
  const es = s.data.entries.filter((e) => e.client_day === day);
  const res = s.data.summaries.filter((r) => r.day === day).sort(byTime((x) => x.generated_at));
  return (
    <Hoja title={`Día ${day}`} onClose={() => s.open(null)} sub={<span className="fb-sub">{es.length} entradas (detalle crudo completo)</span>}>
      {res.map((r) => <button key={r.id} className="fb-btn" onClick={() => s.open({ kind: 'resumen', id: r.id })}>📋 Resumen v{r.version} · {hora(r.generated_at)}</button>)}
      <Timeline entries={es} highlight={highlight} />
    </Hoja>
  );
}

function Buscar() {
  const s = useFb();
  const [f, setF] = useState<Filtros>({});
  const res = useMemo(() => searchEntries(s.data.entries, f), [s.data.entries, f]);
  const resum = useMemo(() => {
    if (!f.q?.trim()) return [];
    const q = f.q.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    return s.data.summaries.filter((r) => r.texto.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().includes(q));
  }, [s.data.summaries, f.q]);
  const up = (p: Partial<Filtros>) => setF((x) => ({ ...x, ...p }));
  return (
    <div>
      <input className="fb-input" type="search" placeholder="Buscar en la bitácora (funciona sin señal)" value={f.q ?? ''} onChange={(e) => up({ q: e.target.value })} aria-label="Buscar" />
      <div className="fb-filtros">
        <label>Desde<input className="fb-input" type="date" value={f.from ?? ''} onChange={(e) => up({ from: e.target.value || undefined })} /></label>
        <label>Hasta<input className="fb-input" type="date" value={f.to ?? ''} onChange={(e) => up({ to: e.target.value || undefined })} /></label>
        <label>Tipo<select className="fb-input" value={f.tipo ?? ''} onChange={(e) => up({ tipo: (e.target.value || undefined) as EntryType | undefined })}>
          <option value="">Todos</option>{['hecho', 'problema', 'idea', 'foto', 'voz'].map((t) => <option key={t}>{t}</option>)}</select></label>
        <label>Zona<select className="fb-input" value={f.zone ?? ''} onChange={(e) => up({ zone: e.target.value || undefined })}>
          <option value="">Todas</option>{ZONAS.map((z) => <option key={z.key} value={z.key}>{z.nombre}</option>)}</select></label>
        <label>Equipo<select className="fb-input" value={f.equipment ?? ''} onChange={(e) => up({ equipment: e.target.value || undefined })}>
          <option value="">Todos</option>{EQUIPOS.map((x) => <option key={x.key} value={x.key}>{x.corto}</option>)}</select></label>
      </div>
      <div className="fb-chips">
        <button className={`fb-chip ${f.soloProblemas ? 'on' : ''}`} aria-pressed={!!f.soloProblemas} onClick={() => up({ soloProblemas: !f.soloProblemas })}>Solo problemas</button>
        <button className={`fb-chip ${f.soloIdeas ? 'on' : ''}`} aria-pressed={!!f.soloIdeas} onClick={() => up({ soloIdeas: !f.soloIdeas })}>Solo ideas</button>
        <button className="fb-chip" onClick={() => setF({})}>Limpiar</button>
      </div>
      <p className="fb-sub" data-testid="n-resultados">{res.length} resultado(s)</p>
      {resum.map((r) => <button key={r.id} className="fb-btn" onClick={() => s.open({ kind: 'resumen', id: r.id })}>📋 En resumen del {r.day} (v{r.version})</button>)}
      {res.slice(0, 200).map((e) => (
        <div key={e.id} onClick={() => s.open({ kind: 'dia', day: e.client_day, highlight: e.id })} className="fb-res">
          <small>{e.client_day}</small>
          <EntryCard e={e} />
        </div>
      ))}
    </div>
  );
}

function Ideas() {
  const s = useFb();
  const ideas = s.data.entries.filter((e) => e.tipo === 'idea').sort(byTime((x) => x.created_at)).reverse();
  const [f, setF] = useState<'' | 'nueva' | 'vista' | 'planeada' | 'hecha'>('');
  const lista = ideas.filter((e) => !f || ideaEstado(e, s.data.events) === f);
  return (
    <div>
      <div className="fb-chips">
        {(['', 'nueva', 'vista', 'planeada', 'hecha'] as const).map((k) => <button key={k || 'todas'} className={`fb-chip ${f === k ? 'on' : ''}`} onClick={() => setF(k)}>{k || 'Todas'}</button>)}
      </div>
      {lista.length === 0 && <p className="fb-vacio">Sin ideas en esta bandeja.</p>}
      {lista.map((e) => <div key={e.id} className="fb-res"><small>{e.client_day}</small><EntryCard e={e} /></div>)}
    </div>
  );
}
