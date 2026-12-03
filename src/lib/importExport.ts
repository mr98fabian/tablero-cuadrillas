import { norm } from './search';
import { PARENT_ROLE, uid, type Cert, type Person, type Role } from './types';

export const TEMPLATE_CSV = [
  'nombre,apodo,rol,reporta_a,edificio,telefono,certificaciones',
  'Ana Torres,,super,,301,555-0100,OSHA 30:2027-06-30; Badge de sitio',
  'Luis Ramos,,gf,Ana Torres,301,555-0101,OSHA 30:2027-06-30; Badge de sitio',
  'Pedro Ruiz,Perico,foreman,Luis Ramos,301,555-0102,OSHA 10; Badge de sitio; CPR:2027-01-15',
  'Juan Pérez,,journeyman,Pedro Ruiz,301,555-0103,Licencia JM:2028-03-01; OSHA 10; Badge de sitio',
  'Mike Carter,,apprentice,Pedro Ruiz,301,555-0104,OSHA 10; Badge de sitio',
].join('\n');

export type Field = 'name' | 'nickname' | 'role' | 'boss' | 'building' | 'phone' | 'certs';
export const FIELDS: Field[] = ['name', 'nickname', 'role', 'boss', 'building', 'phone', 'certs'];

const SYN: Record<Field, string[]> = {
  name: ['nombre', 'name', 'nombre completo', 'full name', 'empleado', 'employee', 'trabajador', 'worker'],
  nickname: ['apodo', 'nickname', 'alias'],
  role: ['rol', 'role', 'puesto', 'position', 'clasificacion', 'classification', 'title', 'cargo', 'craft'],
  boss: ['reporta_a', 'reporta a', 'reports to', 'reports_to', 'jefe', 'foreman', 'capataz', 'supervisor', 'boss', 'manager'],
  building: ['edificio', 'building', 'area', 'bldg', 'zona', 'zone'],
  phone: ['telefono', 'phone', 'cel', 'celular', 'mobile', 'tel', 'cell'],
  certs: ['certificaciones', 'certifications', 'certs', 'certificados', 'licencias', 'licenses'],
};

/** Lee CSV o lo pegado desde Excel (tabuladores). Soporta comillas. */
export function parseDelimited(text: string): string[][] {
  const first = text.split(/\r?\n/)[0] ?? '';
  const delim = first.includes('\t') ? '\t' : (first.match(/;/g)?.length ?? 0) > (first.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (q) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === delim) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  row.push(cell);
  rows.push(row);
  return rows.map((r) => r.map((c) => c.trim())).filter((r) => r.some((c) => c));
}

export async function readFile(file: File): Promise<string[][]> {
  if (/\.xlsx$/i.test(file.name)) {
    const mod = await import('read-excel-file');
    const rows = await mod.default(file);
    return (rows as unknown[][])
      .map((r) => r.map((c) => (c == null ? '' : c instanceof Date ? c.toISOString().slice(0, 10) : String(c).trim())))
      .filter((r) => r.some((c) => c));
  }
  return parseDelimited(await file.text());
}

export function suggestMapping(headers: string[]): Record<Field, number> {
  const h = headers.map((x) => norm(x).replace(/[_-]+/g, ' '));
  const map = {} as Record<Field, number>;
  for (const f of FIELDS) {
    const syn = SYN[f].map((s) => s.replace(/_/g, ' '));
    let idx = h.findIndex((x) => syn.includes(x));
    if (idx < 0) idx = h.findIndex((x) => syn.some((s) => x.includes(s)));
    map[f] = idx;
  }
  return map;
}

/** ¿La primera fila parece encabezado? */
export const looksLikeHeader = (row: string[]) => {
  const m = suggestMapping(row);
  return m.name >= 0;
};

export function parseRole(raw: string): Role | null {
  const s = norm(raw);
  if (!s) return null;
  if (/^(jefatura|leadership|director|gerente)/.test(s)) return 'jefatura';
  if (/^(super|superintendent|superintendente)/.test(s)) return 'super';
  if (/^(gf|general foreman|capataz general|general)/.test(s)) return 'gf';
  if (/^(foreman|fm|capataz|cabo)/.test(s)) return 'foreman';
  if (/^(apr|apprentice|aprendiz|ayudante|helper)/.test(s)) return 'apprentice';
  if (/^(jm|jw|journeyman|oficial|electricista|electrician|wireman)/.test(s)) return 'journeyman';
  return null;
}

function parseDate(s: string): string | null {
  const t = s.trim();
  let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return `${m[1]}-${m[2]!.padStart(2, '0')}-${m[3]!.padStart(2, '0')}`;
  m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (m) return `${m[3]!.length === 2 ? '20' + m[3] : m[3]}-${m[1]!.padStart(2, '0')}-${m[2]!.padStart(2, '0')}`;
  return null;
}

/** "CPR:2027-01-31; OSHA 10" → certificaciones */
export function parseCerts(raw: string): Cert[] {
  return raw
    .split(/[;|]/)
    .map((x) => x.trim())
    .filter(Boolean)
    .map((x) => {
      const i = x.lastIndexOf(':');
      const d = i > 0 ? parseDate(x.slice(i + 1)) : null;
      return d ? { type: x.slice(0, i).trim(), expires: d } : { type: x, expires: null };
    });
}

export interface Row {
  name: string;
  nickname: string;
  role: string;
  boss: string;
  building: string;
  phone: string;
  certs: string;
}

export function toRows(data: string[][], map: Record<Field, number>): Row[] {
  return data.map((r) => {
    const row = {} as Row;
    for (const f of FIELDS) row[f] = map[f] >= 0 ? (r[map[f]] ?? '') : '';
    return row;
  });
}

export type Issue = 'noName' | 'badRole' | 'bossNotFound' | 'bossWrongLevel';

/** Errores (impiden importar la fila) y avisos (se importa, con ajuste). */
export function checkRows(rows: Row[], existing: Person[]): { error: Issue | null; warn: Issue | null }[] {
  const roleByName = new Map<string, Role>();
  for (const p of existing) roleByName.set(norm(p.name), p.role);
  for (const r of rows) if (r.name.trim()) roleByName.set(norm(r.name), parseRole(r.role) ?? 'journeyman');
  return rows.map((r) => {
    if (!r.name.trim()) return { error: 'noName', warn: null };
    const role = parseRole(r.role);
    if (r.role.trim() && !role) return { error: null, warn: 'badRole' };
    const eff = role ?? 'journeyman';
    if (r.boss.trim()) {
      const br = roleByName.get(norm(r.boss));
      if (!br) return { error: null, warn: 'bossNotFound' };
      if (br !== PARENT_ROLE[eff]) return { error: null, warn: 'bossWrongLevel' };
    }
    return { error: null, warn: null };
  });
}

export function buildPeople(rows: Row[], existing: Person[]): Person[] {
  const created: Person[] = rows.map((r) => ({
    id: uid(),
    name: r.name.trim(),
    nickname: r.nickname.trim() || undefined,
    role: parseRole(r.role) ?? 'journeyman',
    parentId: null,
    building: r.building.trim(),
    phone: r.phone.trim() || undefined,
    certs: parseCerts(r.certs),
  }));
  const byName = new Map<string, Person>();
  for (const p of existing) byName.set(norm(p.name), p);
  for (const p of created) byName.set(norm(p.name), p);
  rows.forEach((r, i) => {
    const boss = r.boss.trim() ? byName.get(norm(r.boss)) : undefined;
    const me = created[i]!;
    if (boss && boss.id !== me.id) {
      me.parentId = boss.id;
      if (!me.building) me.building = boss.building;
    }
  });
  return created;
}

export function parseBackup(text: string): Person[] | null {
  try {
    const data = JSON.parse(text);
    const list = Array.isArray(data) ? data : data?.people;
    if (!Array.isArray(list)) return null;
    const ok = list.every((p) => p && typeof p.id === 'string' && typeof p.name === 'string' && typeof p.role === 'string');
    return ok ? (list.map((p) => ({ certs: [], building: '', parentId: null, ...p })) as Person[]) : null;
  } catch {
    return null;
  }
}

export function download(filename: string, text: string, mime: string) {
  const url = URL.createObjectURL(new Blob(['\ufeff' + text], { type: mime + ';charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
