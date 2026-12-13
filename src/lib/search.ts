import { pathTo, type Tree } from './counts.js';
import type { Person } from './types.js';

export const norm = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();

function lev(a: string, b: string): number {
  if (a === b) return 0;
  const m = a.length;
  const n = b.length;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++)
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n]!;
}

export interface Hit {
  person: Person;
  score: number;
  fuzzy: boolean;
  route: string;
}

export function routeOf(t: Tree, p: Person) {
  return pathTo(t, p.id)
    .map((a) => a.name)
    .join(' › ');
}

/** Búsqueda tolerante: sin acentos, por nombre/apodo/foreman/edificio/certificación, con 1–2 errores. */
export function search(t: Tree, query: string): { hits: Hit[]; suggestion: string | null } {
  const qs = norm(query).split(/\s+/).filter(Boolean);
  if (!qs.length) return { hits: [], suggestion: null };
  const hits: Hit[] = [];
  for (const p of t.byId.values()) {
    if (p.vacant) continue;
    const boss = pathTo(t, p.id).pop();
    const nameToks = norm(p.name + ' ' + (p.nickname ?? '')).split(/\s+/);
    const otherToks = norm(
      [boss?.name ?? '', boss?.nickname ?? '', p.building, 'edificio ' + p.building, ...p.certs.map((c) => c.type)].join(' '),
    ).split(/\s+/);
    let score = 0;
    let fuzzy = false;
    let ok = true;
    for (const q of qs) {
      let best = 0;
      let bestFuzzy = false;
      for (const tok of nameToks) {
        if (tok.startsWith(q)) best = Math.max(best, 4);
        else if (tok.includes(q)) best = Math.max(best, 3);
      }
      if (best < 3) for (const tok of otherToks) if (tok.includes(q)) best = Math.max(best, 2);
      if (!best && q.length >= 3) {
        const max = q.length <= 4 ? 1 : 2;
        const fuzz = (toks: string[], top: number) => {
          for (const tok of toks) {
            if (!tok) continue;
            const d = Math.min(lev(q, tok), lev(q, tok.slice(0, q.length)));
            if (d <= max) {
              best = Math.max(best, top - d * 0.1);
              bestFuzzy = true;
            }
          }
        };
        fuzz(nameToks, 1); // el nombre propio pesa más que el del foreman o el edificio
        fuzz(otherToks, 0.4);
      }
      if (!best) {
        ok = false;
        break;
      }
      score += best;
      fuzzy = fuzzy || bestFuzzy;
    }
    if (ok) hits.push({ person: p, score, fuzzy, route: routeOf(t, p) });
  }
  hits.sort((a, b) => b.score - a.score || a.person.name.localeCompare(b.person.name));
  const exact = hits.some((h) => !h.fuzzy);
  return { hits: hits.slice(0, 12), suggestion: !exact && hits.length ? hits[0]!.person.name : null };
}
