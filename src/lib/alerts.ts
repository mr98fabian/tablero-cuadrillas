import { kidsOf, parentKey, type Tree } from './counts.js';
import { BENCH, ROOT, isCrew, type Cert, type Person } from './types.js';

export type Level = 'ok' | 'warn' | 'crit';
export type AlertKind = 'span' | 'certExpired' | 'certSoon' | 'noCpr' | 'noForeman' | 'behind' | 'missingReq';

export interface Alert {
  key: string;
  personId: string;
  level: 'warn' | 'crit';
  kind: AlertKind;
  n?: number;
  cert?: string;
  days?: number;
}

const DAY = 86400000;
export const SPAN = { idealMin: 6, idealMax: 10, warn: 11, crit: 13 };
export const BEHIND_MIN_CIRCUITS = 20;

export function daysUntil(iso: string, now = Date.now()) {
  return Math.ceil((new Date(iso + 'T23:59:59').getTime() - now) / DAY);
}

export function certStatus(c: Cert, now = Date.now()): { level: Level; days: number | null } {
  if (!c.expires) return { level: 'ok', days: null };
  const d = daysUntil(c.expires, now);
  if (d < 0) return { level: 'crit', days: d };
  if (d <= 7) return { level: 'crit', days: d };
  if (d <= 60) return { level: 'warn', days: d };
  return { level: 'ok', days: d };
}

export const hasValid = (p: Person, test: (type: string) => boolean, now = Date.now()) =>
  p.certs.some((c) => test(c.type) && (!c.expires || daysUntil(c.expires, now) >= 0));

export const isBadge = (s: string) => /badge|gafete/i.test(s);
const isOsha = (s: string) => /osha/i.test(s);
const isCpr = (s: string) => /cpr|rcp/i.test(s);

/** Lo mínimo para trabajar en el sitio: badge y OSHA vigentes. */
export function missingRequired(p: Person, now = Date.now(), checkBadge = true): string[] {
  if (p.vacant || p.role === 'jefatura' || p.role === 'super' || p.role === 'gf') return [];
  const out: string[] = [];
  // Sin acceso a badges (observador/viewer) no se puede afirmar que falte: no se alerta.
  if (checkBadge && !hasValid(p, isBadge, now)) out.push('Badge de sitio');
  if (!hasValid(p, isOsha, now)) out.push('OSHA 10/30');
  return out;
}

export function spanLevel(n: number): Level {
  return n >= SPAN.crit ? 'crit' : n >= SPAN.warn ? 'warn' : 'ok';
}

export function computeAlerts(t: Tree, now = Date.now(), checkBadge = true): Alert[] {
  const out: Alert[] = [];
  for (const p of t.byId.values()) {
    if (p.role === 'foreman') {
      const crew = kidsOf(t, p.id).filter((c) => !c.vacant);
      const n = crew.length;
      const lvl = spanLevel(n);
      if (lvl !== 'ok') out.push({ key: `span:${p.id}`, personId: p.id, level: lvl, kind: 'span', n });
      if (p.vacant && n > 0) out.push({ key: `noForeman:${p.id}`, personId: p.id, level: 'crit', kind: 'noForeman', n });
      if (n > 0 && ![p, ...crew].some((x) => !x.vacant && hasValid(x, isCpr, now)))
        out.push({ key: `noCpr:${p.id}`, personId: p.id, level: 'crit', kind: 'noCpr' });
      const a = p.circuitsAssigned ?? 0;
      if (!p.vacant && a >= BEHIND_MIN_CIRCUITS && (p.circuitsDone ?? 0) / a < 0.5)
        out.push({ key: `behind:${p.id}`, personId: p.id, level: 'warn', kind: 'behind', n: Math.round(((p.circuitsDone ?? 0) / a) * 100) });
    }
    // La jefatura no lleva alertas (ni de tamaño ni de certificaciones).
    if (p.vacant || p.role === 'jefatura') continue;
    for (const c of p.certs) {
      const s = certStatus(c, now);
      if (s.days !== null && s.days < 0)
        out.push({ key: `exp:${p.id}:${c.type}`, personId: p.id, level: 'crit', kind: 'certExpired', cert: c.type, days: -s.days });
      else if (s.level !== 'ok')
        out.push({ key: `soon:${p.id}:${c.type}`, personId: p.id, level: s.level, kind: 'certSoon', cert: c.type, days: s.days ?? 0 });
    }
    for (const m of missingRequired(p, now, checkBadge))
      out.push({ key: `req:${p.id}:${m}`, personId: p.id, level: 'warn', kind: 'missingReq', cert: m });
  }
  return out;
}

export interface Tally {
  warn: number;
  crit: number;
}

/** Alertas propias + las de todos los de abajo, por nodo. */
export function rollup(t: Tree, alerts: Alert[]): Map<string, Tally> {
  const map = new Map<string, Tally>();
  const add = (id: string, lvl: 'warn' | 'crit') => {
    const x = map.get(id) ?? { warn: 0, crit: 0 };
    x[lvl]++;
    map.set(id, x);
  };
  for (const a of alerts) {
    let cur = t.byId.get(a.personId);
    while (cur) {
      add(cur.id, a.level);
      const k = parentKey(t.byId, cur);
      if (k === BENCH) add(BENCH, a.level);
      cur = k === ROOT || k === BENCH ? undefined : t.byId.get(k);
    }
  }
  return map;
}

/** Alertas agrupadas por foreman (las suyas y las de su cuadrilla). */
export function alertsByForeman(t: Tree, alerts: Alert[]): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>();
  for (const a of alerts) {
    const p = t.byId.get(a.personId);
    if (!p) continue;
    const owner = p.role === 'foreman' ? p.id : isCrew(p.role) ? parentKey(t.byId, p) : null;
    if (!owner || owner === ROOT) continue;
    const set = map.get(owner) ?? new Set<string>();
    set.add(a.key);
    map.set(owner, set);
  }
  return map;
}
