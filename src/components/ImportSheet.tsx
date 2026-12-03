import { useMemo, useRef, useState } from 'react';
import {
  FIELDS, TEMPLATE_CSV, buildPeople, checkRows, download, looksLikeHeader, parseDelimited, readFile, suggestMapping, toRows,
  type Field, type Row,
} from '../lib/importExport';
import { useStore, useT } from '../store';
import { St } from './Badges';
import { Icon } from './Icon';
import { Sheet } from './Sheet';

export function ImportSheet() {
  const t = useT();
  const set = useStore((s) => s.set);
  const people = useStore((s) => s.draft ?? s.people);
  const isSample = useStore((s) => s.isSample);
  const replaceAll = useStore((s) => s.replaceAll);
  const appendAll = useStore((s) => s.appendAll);
  const inDraft = useStore((s) => !!s.draft);
  const fileRef = useRef<HTMLInputElement>(null);
  const [paste, setPaste] = useState('');
  const [raw, setRaw] = useState<string[][] | null>(null);
  const [map, setMap] = useState<Record<Field, number> | null>(null);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [replace, setReplace] = useState(isSample && !inDraft);
  const [error, setError] = useState('');

  const load = (data: string[][]) => {
    if (!data.length) return setError(t('importEmpty'));
    setError('');
    const hasHeader = looksLikeHeader(data[0]!);
    const headers = hasHeader ? data[0]! : data[0]!.map((_, i) => `${t('column')} ${i + 1}`);
    const body = hasHeader ? data.slice(1) : data;
    const m = hasHeader ? suggestMapping(headers) : ({ name: 0, nickname: -1, role: -1, boss: -1, building: -1, phone: -1, certs: -1 } as Record<Field, number>);
    setRaw([headers, ...body]);
    setMap(m);
    setRows(toRows(body, m));
  };
  const remap = (f: Field, idx: number) => {
    if (!raw || !map) return;
    const m = { ...map, [f]: idx };
    setMap(m);
    setRows(toRows(raw.slice(1), m));
  };
  const onFile = async (file?: File) => {
    if (!file) return;
    try {
      load(await readFile(file));
    } catch {
      setError(t('importBadFile'));
    }
  };

  const checks = useMemo(() => (rows ? checkRows(rows, replace ? [] : people) : []), [rows, replace, people]);
  const good = rows ? rows.filter((_, i) => !checks[i]!.error) : [];
  const bad = rows ? rows.length - good.length : 0;
  const edit = (i: number, f: Field, v: string) => setRows((rs) => rs!.map((r, j) => (j === i ? { ...r, [f]: v } : r)));
  const doImport = () => {
    const created = buildPeople(good, replace ? [] : people);
    const label = bad ? t('importedPartial', { n: created.length, bad }) : t('imported', { n: created.length });
    if (replace) replaceAll(created, label);
    else appendAll(created, label);
  };

  return (
    <Sheet
      wide
      title={t('importTitle')}
      onClose={() => set({ sheet: null })}
      footer={
        rows ? (
          <>
            <button className="btn big" onClick={() => { setRows(null); setRaw(null); }}>{t('back')}</button>
            <button className="btn primary big" disabled={!good.length} onClick={doImport}>
              <Icon name="upload" /> {t('importN', { n: good.length })}
            </button>
          </>
        ) : undefined
      }
    >
      {!rows && (
        <>
          <ol className="steps">
            <li>
              <b>{t('imp1')}</b>
              <button className="btn" onClick={() => download('plantilla-cuadrillas.csv', TEMPLATE_CSV, 'text/csv')}>
                <Icon name="download" /> {t('downloadTemplate')}
              </button>
            </li>
            <li>
              <b>{t('imp2')}</b>
              <input ref={fileRef} type="file" accept=".csv,.tsv,.txt,.xlsx" hidden onChange={(e) => onFile(e.target.files?.[0])} />
              <button className="btn primary big" data-autofocus onClick={() => fileRef.current?.click()}>
                <Icon name="upload" /> {t('chooseFile')}
              </button>
            </li>
            <li>
              <b>{t('imp3')}</b>
              <textarea rows={5} value={paste} placeholder={t('pastePh')} onChange={(e) => setPaste(e.target.value)} aria-label={t('imp3')} />
              <button className="btn" disabled={!paste.trim()} onClick={() => load(parseDelimited(paste))}>
                {t('usePasted')}
              </button>
            </li>
          </ol>
          {error && <St level="crit">{error}</St>}
          <p className="hint">{t('importPrivacy')}</p>
        </>
      )}

      {rows && raw && map && (
        <>
          <h3>{t('mapTitle')}</h3>
          <div className="fields">
            {FIELDS.map((f) => (
              <label key={f}>
                <span>{t(`f_${f}`)}{f === 'name' ? ' *' : ''}</span>
                <select value={map[f]} onChange={(e) => remap(f, +e.target.value)}>
                  <option value={-1}>{t('notInFile')}</option>
                  {raw[0]!.map((h, i) => <option key={i} value={i}>{h || `${t('column')} ${i + 1}`}</option>)}
                </select>
              </label>
            ))}
          </div>
          <label className="check">
            <input type="checkbox" checked={replace} disabled={inDraft} onChange={(e) => setReplace(e.target.checked)} />
            <span>{t('replaceList', { n: people.length })}</span>
          </label>
          <h3>{t('previewTitle')}</h3>
          <div className="row-gap">
            <St level="ok">{t('rowsOk', { n: good.length })}</St>
            {bad > 0 && <St level="crit">{t('rowsBad', { n: bad })}</St>}
          </div>
          <div className="table-wrap tall">
            <table className="tbl edit">
              <thead>
                <tr>
                  <th>{t('status')}</th>
                  {FIELDS.filter((f) => f === 'name' || map[f] >= 0).map((f) => <th key={f}>{t(`f_${f}`)}</th>)}
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => {
                  const c = checks[i]!;
                  return (
                    <tr key={i} className={c.error ? 'bad' : c.warn ? 'warned' : ''}>
                      <td>
                        {c.error ? <St level="crit">{t(`imp_${c.error}`)}</St> : c.warn ? <St level="warn">{t(`imp_${c.warn}`)}</St> : <St level="ok">{t('ready')}</St>}
                      </td>
                      {FIELDS.filter((f) => f === 'name' || map[f] >= 0).map((f) => (
                        <td key={f}><input value={r[f]} aria-label={`${t(`f_${f}`)} ${i + 1}`} onChange={(e) => edit(i, f, e.target.value)} /></td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Sheet>
  );
}
