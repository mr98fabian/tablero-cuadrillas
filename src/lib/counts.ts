import { BENCH, PARENT_ROLE, ROOT, isCrew, type Person } from './types.js';

export interface Tree {
  byId: Map<string, Person>;
  kids: Map<string, Person[]>;
}

const rank = (p: Person) => (p.vacant ? 9 : p.role === 'apprentice' ? 2 : 1);

/** Dónde cuelga cada persona. Nadie desaparece: sin jefe válido → Sin asignar. */
export function parentKey(byId: Map<string, Person>, p: Person): string {
  if (PARENT_ROLE[p.role] === null) return ROOT;
  const par = p.parentId ? byId.get(p.parentId) : undefined;
  return par && par.role === PARENT_ROLE[p.role] ? par.id : BENCH;
}

export function buildTree(people: Person[]): Tree {
  const byId = new Map(people.map((p) => [p.id, p]));
  const kids = new Map<string, Person[]>();
  for (const p of people) {
    const k = parentKey(byId, p);
    const list = kids.get(k);
    if (list) list.push(p);
    else kids.set(k, [p]);
  }
  for (const l of kids.values()) l.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  return { byId, kids };
}

export const kidsOf = (t: Tree, id: string) => t.kids.get(id) ?? [];

export function descendants(t: Tree, id: string): Person[] {
  const out: Person[] = [];
  const walk = (k: string) => {
    for (const c of kidsOf(t, k)) {
      out.push(c);
      walk(c.id);
    }
  };
  walk(id);
  return out;
}

/** Personas reales debajo (las vacantes no cuentan). */
export const headcount = (t: Tree, id: string) => descendants(t, id).filter((p) => !p.vacant).length;

export function ratio(t: Tree, id: string) {
  const crew = kidsOf(t, id).filter((p) => !p.vacant);
  return {
    jm: crew.filter((p) => p.role === 'journeyman').length,
    apr: crew.filter((p) => p.role === 'apprentice').length,
  };
}

/** Ruta desde arriba hasta el jefe directo (sin incluir a la persona). */
export function pathTo(t: Tree, id: string): Person[] {
  const out: Person[] = [];
  let cur = t.byId.get(id);
  while (cur) {
    const k = parentKey(t.byId, cur);
    cur = k === ROOT || k === BENCH ? undefined : t.byId.get(k);
    if (cur) out.unshift(cur);
  }
  return out;
}

export const inBench = (t: Tree, p: Person) => {
  const top = pathTo(t, p.id)[0] ?? p;
  return parentKey(t.byId, top) === BENCH;
};

/** La "rama" de alguien: su cuadrilla si es de cuadrilla; si no, él y todo lo de abajo. Más sus jefes. */
export function branchSet(t: Tree, id: string): Set<string> {
  const set = new Set<string>();
  if (id === BENCH) {
    set.add(BENCH);
    descendants(t, BENCH).forEach((p) => set.add(p.id));
    return set;
  }
  const p = t.byId.get(id);
  if (!p) return set;
  const path = pathTo(t, id);
  const base = isCrew(p.role) && path.length ? path[path.length - 1] : p;
  path.forEach((a) => set.add(a.id));
  set.add(base.id);
  descendants(t, base.id).forEach((d) => set.add(d.id));
  if (inBench(t, p)) set.add(BENCH);
  return set;
}

/** Dado dónde se soltó, a quién le reportaría. null = destino no válido. */
export function resolveTarget(t: Tree, person: Person, hitId: string): string | null {
  // La jefatura no se mueve; un super solo cuelga de la jefatura (nunca va a Sin asignar).
  if (person.role === 'jefatura') return null;
  if (hitId === BENCH) return person.role === 'super' ? null : BENCH;
  const want = PARENT_ROLE[person.role];
  if (!want) return null;
  let cur = t.byId.get(hitId);
  while (cur) {
    if (cur.role === want && cur.id !== person.id) return cur.id;
    const k = parentKey(t.byId, cur);
    cur = k === ROOT || k === BENCH ? undefined : t.byId.get(k);
  }
  return null;
}

export function validTargets(t: Tree, person: Person): Person[] {
  const want = PARENT_ROLE[person.role];
  if (!want) return [];
  return [...t.byId.values()].filter((p) => p.role === want && p.id !== person.id);
}

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');

export const lastName = (name: string) => {
  const parts = name.trim().split(/\s+/);
  return parts.length > 1 ? parts[parts.length - 1]! : name;
};

/** La rama de GF donde vive alguien (o Sin asignar). Es la rama que se abre en el teléfono. */
export function gfScopeOf(t: Tree, id: string): string | null {
  const p = t.byId.get(id);
  if (!p) return null;
  if (inBench(t, p) && p.role !== 'jefatura') return BENCH;
  const chain = [...pathTo(t, id), p];
  return chain.find((x) => x.role === 'gf')?.id ?? chain[0]?.id ?? null;
}

/** Primer super de la jefatura (la rama con la que abre el teléfono). */
export function firstSuper(t: Tree): string | null {
  const heads = kidsOf(t, ROOT);
  for (const h of heads) {
    if (h.role === 'super') return h.id;
    const s = kidsOf(t, h.id).find((k) => k.role === 'super');
    if (s) return s.id;
  }
  return null;
}

/** El super de la rama donde vive alguien (o él mismo si es super). */
export function superOf(t: Tree, id: string): string | null {
  const p = t.byId.get(id);
  if (!p) return null;
  return [...pathTo(t, id), p].find((x) => x.role === 'super')?.id ?? null;
}
