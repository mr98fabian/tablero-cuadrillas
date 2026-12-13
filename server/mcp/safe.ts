/**
 * Saneado de datos del MCP: teléfonos y badges NUNCA salen.
 * Tres capas: (1) la lectura no pide la columna phone; (2) recordToPerson copia campos explícitos
 * y quita certs de badge; (3) scrubOut barre toda respuesta antes de enviarla.
 */
import { isBadge } from '../../src/lib/alerts.js';
import { ROLES, type Cert, type Person, type Role } from '../../src/lib/types.js';
import type { PersonRecord } from './db.js';

const str = (v: unknown, max = 200): string | undefined =>
  typeof v === 'string' && v.trim() ? v.slice(0, max) : undefined;

function safeCerts(v: unknown): Cert[] {
  if (!Array.isArray(v)) return [];
  const out: Cert[] = [];
  for (const c of v) {
    if (!c || typeof c !== 'object') continue;
    const type = (c as { type?: unknown }).type;
    const expires = (c as { expires?: unknown }).expires;
    if (typeof type !== 'string' || !type || isBadge(type)) continue;
    out.push({ type: type.slice(0, 80), expires: typeof expires === 'string' ? expires.slice(0, 10) : null });
  }
  return out;
}

/** Fila → Person SIN phone y SIN badges, aunque la fila los traiga. */
export function recordToPerson(r: PersonRecord): Person {
  const role = (ROLES as string[]).includes(r.role) ? (r.role as Role) : 'journeyman';
  const p: Person = {
    id: String(r.id),
    name: str(r.name) ?? '',
    role,
    parentId: typeof r.parent_id === 'string' ? r.parent_id : null,
    building: str(r.building, 40) ?? '',
    certs: safeCerts(r.certs),
  };
  const nick = str(r.nickname, 80);
  if (nick) p.nickname = nick;
  const title = str(r.title, 120);
  if (title) p.title = title;
  if (typeof r.circuits_assigned === 'number') p.circuitsAssigned = r.circuits_assigned;
  if (typeof r.circuits_done === 'number') p.circuitsDone = r.circuits_done;
  if (r.vacant === true) p.vacant = true;
  return p;
}

const SENSITIVE_KEY = /^(phone|tel[eé]fono|telefonos|tel[eé]fonos|celular|movil|m[oó]vil)$/i;

/** Barrido final defensivo: quita claves de teléfono y cualquier objeto/cadena de badge. */
export function scrubOut<T>(v: T): T {
  const walk = (x: unknown): unknown => {
    if (Array.isArray(x)) {
      return x
        .filter((e) => !(e && typeof e === 'object' && typeof (e as { type?: unknown }).type === 'string' && isBadge((e as { type: string }).type)))
        .map(walk);
    }
    if (x && typeof x === 'object') {
      const o: Record<string, unknown> = {};
      for (const [k, val] of Object.entries(x)) {
        if (SENSITIVE_KEY.test(k)) continue;
        o[k] = walk(val);
      }
      return o;
    }
    return x;
  };
  return walk(v) as T;
}
