import { describe, it, expect } from 'vitest';
import { rowToPerson, type PeopleRow } from '../src/lib/repository';
import { buildTree, kidsOf } from '../src/lib/counts';
import type { Person } from '../src/lib/types';
import { ROOT, BENCH } from '../src/lib/types';

/** Fixture: filas snake_case tal como las devuelve to_jsonb(p) desde get_people_safe(). */
function makeSnakeFixture(): PeopleRow[] {
  return [
    {
      id: 'h1', name: 'Ricardo MMR', nickname: null, role: 'jefatura', title: 'Project Manager',
      parent_id: null, building: '', phone: null, certs: [], circuits_assigned: null, circuits_done: null, vacant: false,
    },
    {
      id: 's1', name: 'Super Uno', nickname: 'Supe', role: 'super', title: null,
      parent_id: 'h1', building: '', phone: null,
      certs: [{ type: 'OSHA 30', expires: '2027-01-01' }],
      circuits_assigned: null, circuits_done: null, vacant: false,
    },
    {
      id: 'gf1', name: 'GF Alpha', nickname: null, role: 'gf', title: null,
      parent_id: 's1', building: 'A', phone: null, certs: [], circuits_assigned: null, circuits_done: null, vacant: false,
    },
    {
      id: 'f1', name: 'Foreman Uno', nickname: null, role: 'foreman', title: null,
      parent_id: 'gf1', building: 'A', phone: null,
      certs: [{ type: 'CPR', expires: null }],
      circuits_assigned: 20, circuits_done: 15, vacant: false,
    },
    {
      id: 'jm1', name: 'Juan Pérez', nickname: 'Juancho', role: 'journeyman', title: null,
      parent_id: 'f1', building: 'A', phone: null,
      certs: [{ type: 'OSHA 10', expires: '2027-06-15' }],
      circuits_assigned: null, circuits_done: null, vacant: false,
    },
  ];
}

describe('rowToPerson mapping (snake_case → camelCase)', () => {
  const rows = makeSnakeFixture();
  const people = rows.map(rowToPerson);

  it('maps parent_id → parentId correctly', () => {
    const s1 = people.find((p) => p.id === 's1')!;
    expect(s1.parentId).toBe('h1');
    const h1 = people.find((p) => p.id === 'h1')!;
    expect(h1.parentId).toBeNull();
  });

  it('maps circuits_assigned → circuitsAssigned', () => {
    const f1 = people.find((p) => p.id === 'f1')!;
    expect(f1.circuitsAssigned).toBe(20);
    expect(f1.circuitsDone).toBe(15);
  });

  it('maps nickname when present', () => {
    const jm1 = people.find((p) => p.id === 'jm1')!;
    expect(jm1.nickname).toBe('Juancho');
    const gf1 = people.find((p) => p.id === 'gf1')!;
    expect(gf1.nickname).toBeUndefined();
  });

  it('phone null from safe RPC stays undefined', () => {
    const s1 = people.find((p) => p.id === 's1')!;
    expect(s1.phone).toBeUndefined();
  });

  it('certs mapped correctly', () => {
    const s1 = people.find((p) => p.id === 's1')!;
    expect(s1.certs).toEqual([{ type: 'OSHA 30', expires: '2027-01-01' }]);
  });

  it('omits circuitsAssigned when null', () => {
    const s1 = people.find((p) => p.id === 's1')!;
    expect('circuitsAssigned' in s1).toBe(false);
  });
});

describe('buildTree from mapped Person[]', () => {
  const rows = makeSnakeFixture();
  const people = rows.map(rowToPerson);
  const tree = buildTree(people);

  it('h1 is under ROOT', () => {
    const roots = kidsOf(tree, ROOT);
    expect(roots.map((p) => p.id)).toContain('h1');
  });

  it('hierarchy jefatura → super → gf → foreman → crew', () => {
    expect(kidsOf(tree, 'h1').map((p) => p.id)).toContain('s1');
    expect(kidsOf(tree, 's1').map((p) => p.id)).toContain('gf1');
    expect(kidsOf(tree, 'gf1').map((p) => p.id)).toContain('f1');
    expect(kidsOf(tree, 'f1').map((p) => p.id)).toContain('jm1');
  });

  it('no one in BENCH (all have valid parents)', () => {
    expect(kidsOf(tree, BENCH)).toHaveLength(0);
  });
});
