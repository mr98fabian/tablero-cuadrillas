import type { Cert, Person, Role } from '../lib/types';

/**
 * Datos 100 % ficticios para el demo: 4 supers, 8 GF, 16 foremen, 73 de cuadrilla,
 * 4 en Sin asignar y 3 vacantes. Las fechas se calculan desde hoy para que los casos
 * sembrados (vencidas, por vencer) sigan disparando alertas sin importar cuándo se abra.
 */
const FIRST = [
  'Juan', 'Mike', 'Carlos', 'James', 'Luis', 'David', 'Miguel', 'Chris', 'José', 'Brian', 'Pedro', 'Kevin', 'Andrés', 'Tyler',
  'Ramón', 'Josh', 'Héctor', 'Ryan', 'Sergio', 'Marcus', 'Iván', 'Derek', 'Óscar', 'Travis', 'Raúl', 'Sarah', 'María', 'Ana',
  'Jake', 'Rubén', 'Cody', 'Emilio',
];
const LAST = [
  'Pérez', 'Carter', 'Ruiz', 'Miller', 'Gómez', 'Johnson', 'Morales', 'Davis', 'Castillo', 'Brooks', 'Herrera', 'Walker',
  'Mendoza', 'Hayes', 'Vargas', 'Bennett', 'Ríos', 'Foster', 'Delgado', 'Price', 'Navarro', 'Cole', 'Fuentes', 'Reed',
  'Salazar', 'Parker', 'Cruz', 'Sullivan', 'Ortega', 'Lawson', 'Ibarra',
];
const NICKS = ['Juancho', 'Chato', 'Güero', 'Flaco', 'Tex', 'Moe'];

const day = (offset: number) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);

type Ratio = '3:1' | '2:1' | '1:1' | 'none';
const isApr = (r: Ratio, k: number) => (r === '3:1' ? k % 4 === 3 : r === '2:1' ? k % 3 === 2 : r === '1:1' ? k % 2 === 1 : false);

/** [GF, personas en la cuadrilla, ratio JM:APR, circuitos asignados, terminados, edificio propio] */
const CREWS: [number, number, Ratio, number, number, string?][] = [
  [0, 13, '3:1', 60, 40], //  F0  span crítico (13)
  [0, 3, '1:1', 18, 12], //   F1
  [1, 12, '2:1', 50, 38], //  F2  span en aviso (12)
  [1, 3, '1:1', 10, 2], //    F3  cuadrilla chica, 20 %
  [2, 11, '2:1', 44, 18], //  F4  span en aviso (11) + atrasada (41 % con 44 circuitos)
  [2, 4, '1:1', 16, 12], //   F5  cuadrilla sin nadie con CPR
  [3, 2, '1:1', 8, 1], //     F6  cuadrilla chica, 12 %
  [3, 3, 'none', 24, 22], //  F7  sin aprendices, 92 %
  [4, 2, '1:1', 14, 9], //    F8
  [4, 3, '2:1', 20, 19], //   F9  95 %
  [5, 2, '1:1', 12, 7], //    F10
  [5, 3, '2:1', 22, 13], //   F11 59 %
  [6, 3, '2:1', 18, 6], //    F12 33 % (pocos circuitos: no cuenta como atrasada)
  [6, 3, '1:1', 26, 20], //   F13
  [7, 3, '2:1', 30, 24, '301'], // F14 en el 301 aunque su GF está en el 302
  [7, 3, '1:1', 16, 10], //   F15
];
const NO_CPR = 5;
const VACANT_IN = [6, 10, 14]; // vacantes en ramas distintas (GF3, GF5, GF7)

export function makeSampleData(): Person[] {
  const people: Person[] = [];
  const used = new Set<string>();
  let n = 0;
  let nameSeed = 0;
  const nextName = () => {
    for (;;) {
      const i = nameSeed++;
      const name = `${FIRST[i % FIRST.length]} ${LAST[(i * 7 + Math.floor(i / FIRST.length)) % LAST.length]}`;
      if (!used.has(name)) {
        used.add(name);
        return name;
      }
    }
  };
  const phone = (i: number) => `(325) 555-${String(100 + i).padStart(4, '0')}`;
  const add = (role: Role, parentId: string | null, building: string, certs: Cert[], extra: Partial<Person> = {}): Person => {
    const i = n++;
    const p: Person = { id: `p${i}`, name: nextName(), role, parentId, building, phone: phone(i), certs, ...extra };
    people.push(p);
    return p;
  };

  const badge = (k: number): Cert => ({ type: 'Badge de sitio', expires: day(200 + ((k * 37) % 300)) });
  const leader = (k: number, extra: Cert[] = []): Cert[] => [
    badge(k),
    { type: 'OSHA 30', expires: null },
    { type: 'NFPA 70E', expires: day(300 + ((k * 53) % 600)) },
    ...extra,
  ];

  // Supers y GF. Super C tiene un GF en cada edificio.
  const supBldg = ['301', '302', '301', '302'];
  // Raíz: el único jefe de los supers. Solo nombre de pila; el título se llena después en su ficha.
  const root: Person = { id: 'p-root', name: 'Héctor', role: 'jefatura', parentId: null, building: '', certs: [] };
  people.push(root);
  const supers = supBldg.map((b, k) => add('super', root.id, b, leader(k, [{ type: 'Licencia Master', expires: day(700 + k * 90) }])));
  const gfBldg = ['301', '301', '302', '302', '301', '302', '302', '302'];
  const gfs = gfBldg.map((b, g) => add('gf', supers[Math.floor(g / 2)]!.id, b, leader(g + 4, [{ type: 'Qualified Person', expires: null }])));

  const EXTRA = ['Lift', 'LOTO', 'Forklift', 'Confined Space', 'NCCER', 'Qualified Person'];
  const crewOf: Person[][] = [];
  CREWS.forEach(([g, size, ratio, assigned, done, bldg], f) => {
    const gf = gfs[g]!;
    const building = bldg ?? gf.building;
    const noCpr = f === NO_CPR;
    const foreman = add('foreman', gf.id, building, leader(f + 12, noCpr ? [{ type: 'Licencia JM', expires: day(500 + f * 20) }] : [{ type: 'CPR', expires: day(150 + f * 11) }]), {
      circuitsAssigned: assigned,
      circuitsDone: done,
    });
    const crew: Person[] = [];
    for (let k = 0; k < size; k++) {
      const apr = isApr(ratio, k);
      const s = f * 20 + k;
      const certs: Cert[] = [badge(s), { type: 'OSHA 10', expires: null }];
      if (!apr) certs.push({ type: 'Licencia JM', expires: day(380 + ((s * 41) % 700)) }, { type: 'NFPA 70E', expires: day(320 + ((s * 29) % 650)) });
      if (k === 1 && !noCpr) certs.push({ type: 'CPR', expires: day(180 + ((s * 17) % 400)) });
      else if (certs.length < 5 && k % 3 === 0) certs.push({ type: EXTRA[s % EXTRA.length]!, expires: day(200 + ((s * 23) % 500)) });
      crew.push(add(apr ? 'apprentice' : 'journeyman', foreman.id, building, certs));
    }
    crewOf.push(crew);
  });

  // Casos sembrados de certificaciones, repartidos entre ramas (siempre sobre una cert que la persona ya tiene).
  const jm = (f: number, nth = 0) => crewOf[f]!.filter((p) => p.role === 'journeyman')[nth]!;
  const setCert = (p: Person, type: string, offset: number) => {
    p.certs = p.certs.map((c) => (c.type === type ? { type, expires: day(offset) } : c));
  };
  setCert(jm(0, 2), 'NFPA 70E', -40); //       vencida
  setCert(jm(5, 0), 'Licencia JM', -10); //    vencida
  setCert(jm(12, 0), 'NFPA 70E', -120); //     vencida
  setCert(jm(2, 1), 'Badge de sitio', 12); //  ≤ 30 días
  setCert(jm(9, 0), 'NFPA 70E', 25); //        ≤ 30 días
  setCert(jm(7, 1), 'Licencia JM', 28); //     ≤ 30 días
  setCert(jm(14, 0), 'Badge de sitio', 6); //  ≤ 7 días
  setCert(jm(1, 0), 'NFPA 70E', 45); //        ≤ 60 días
  setCert(jm(11, 0), 'Licencia JM', 52); //    ≤ 60 días
  setCert(jm(15, 0), 'Badge de sitio', 38); // ≤ 60 días

  // Apodos para probar la búsqueda.
  [jm(0, 0), jm(4, 1), jm(2, 3), jm(13, 0), jm(8, 0), jm(10, 0)].forEach((p, i) => (p.nickname = NICKS[i]));

  // Vacantes (nodos fantasma) en ramas distintas.
  for (const f of VACANT_IN) {
    const fm = people.find((p) => p.id === crewOf[f]![0]!.parentId)!;
    people.push({ id: `v${f}`, name: 'Vacante', role: 'journeyman', parentId: fm.id, building: fm.building, certs: [], vacant: true });
  }

  // Sin asignar: 2 journeymen y 2 aprendices.
  const loose = (role: Role, b: string, k: number) =>
    add(role, null, b, [badge(900 + k), { type: 'OSHA 10', expires: null }, ...(role === 'journeyman' ? [{ type: 'Licencia JM', expires: day(600 + k * 30) }] : [])]);
  loose('journeyman', '301', 0);
  loose('journeyman', '302', 1);
  loose('apprentice', '301', 2);
  loose('apprentice', '302', 3);

  return people;
}
