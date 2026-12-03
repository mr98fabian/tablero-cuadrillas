import type { Cert, Person, Role } from '../lib/types';

/** Datos 100% ficticios para el demo. Las fechas se calculan desde hoy para que los casos sembrados sigan vigentes. */
const FIRST = [
  'Juan', 'Mike', 'Carlos', 'James', 'Luis', 'David', 'Miguel', 'Chris', 'José', 'Brian', 'Pedro', 'Kevin', 'Andrés',
  'Tyler', 'Ramón', 'Josh', 'Héctor', 'Ryan', 'Sergio', 'Marcus', 'Iván', 'Derek', 'Óscar', 'Travis', 'Raúl', 'Sarah', 'María',
];
const LAST = [
  'Pérez', 'Carter', 'Ruiz', 'Miller', 'Gómez', 'Johnson', 'Morales', 'Davis', 'Castillo', 'Brooks', 'Herrera', 'Walker',
  'Mendoza', 'Hayes', 'Vargas', 'Bennett', 'Ríos', 'Foster', 'Delgado', 'Price', 'Navarro', 'Cole', 'Fuentes', 'Reed',
  'Salazar', 'Parker', 'Cruz', 'Sullivan', 'Ortega',
];

const day = (offset: number) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);

export function makeSampleData(): Person[] {
  let i = 0;
  const people: Person[] = [];
  const base = (): Cert[] => [
    { type: 'Badge de sitio', expires: day(300) },
    { type: 'OSHA 10', expires: null },
  ];
  const add = (role: Role, parentId: string | null, building: string, extra: Partial<Person> = {}): Person => {
    const n = i++;
    const p: Person = {
      id: `p${n}`,
      name: `${FIRST[n % FIRST.length]} ${LAST[(n * 7) % LAST.length]}`,
      role,
      parentId,
      building,
      phone: `555-01${String(n).padStart(2, '0')}`,
      certs: base(),
      ...extra,
    };
    people.push(p);
    return p;
  };
  const leaderCerts = (): Cert[] => [
    { type: 'Badge de sitio', expires: day(300) },
    { type: 'OSHA 30', expires: null },
    { type: 'NFPA 70E', expires: day(500) },
  ];

  const supers = [add('super', null, '301', { certs: leaderCerts() }), add('super', null, '302', { certs: leaderCerts() })];
  const gfs = [
    add('gf', supers[0]!.id, '301', { certs: leaderCerts() }),
    add('gf', supers[0]!.id, '301', { certs: leaderCerts() }),
    add('gf', supers[1]!.id, '302', { certs: leaderCerts() }),
    add('gf', supers[1]!.id, '302', { certs: leaderCerts() }),
  ];

  // [gf, tamaño de cuadrilla, circuitos asignados, terminados]
  const plan: [number, number, number, number][] = [
    [0, 13, 48, 30], // span crítico
    [0, 11, 40, 12], // span en aviso + atrasada
    [0, 7, 30, 21],
    [1, 6, 24, 20], // cuadrilla sin CPR
    [1, 6, 28, 15],
    [2, 5, 22, 18],
    [2, 4, 16, 9],
    [2, 3, 12, 10],
    [3, 3, 14, 8],
    [3, 2, 10, 4],
  ];
  plan.forEach(([g, size, assigned, done], f) => {
    const gf = gfs[g]!;
    const noCpr = f === 3;
    const foreman = add('foreman', gf.id, gf.building, {
      circuitsAssigned: assigned,
      circuitsDone: done,
      certs: [...leaderCerts(), ...(noCpr ? [] : [{ type: 'CPR', expires: day(200) }])],
    });
    for (let k = 0; k < size; k++) {
      const role: Role = k % 3 === 2 ? 'apprentice' : 'journeyman';
      const certs = base();
      if (role === 'journeyman') certs.push({ type: 'Licencia JM', expires: day(400 + k * 20) }, { type: 'NFPA 70E', expires: day(350) });
      if (k === 1 && !noCpr) certs.push({ type: 'CPR', expires: day(240) });
      if (k % 4 === 0) certs.push({ type: 'Lift', expires: day(180) });
      add(role, foreman.id, gf.building, { certs });
    }
  });

  // Casos sembrados de certificaciones
  const crew = people.filter((p) => p.role === 'journeyman');
  const setCert = (p: Person, type: string, expires: string) => {
    p.certs = [...p.certs.filter((c) => c.type !== type), { type, expires }];
  };
  setCert(crew[2]!, 'NFPA 70E', day(-20)); // vencida
  setCert(crew[14]!, 'Licencia JM', day(-5)); // vencida
  setCert(crew[5]!, 'NFPA 70E', day(45)); // por vencer (60)
  setCert(crew[20]!, 'Badge de sitio', day(21)); // por vencer (30)
  setCert(crew[27]!, 'Lift', day(5)); // por vencer (7)
  crew[9]!.certs = []; // sin registrar
  crew[9]!.nickname = 'Chato';
  crew[0]!.nickname = 'Juancho';

  // Vacantes (nodos fantasma)
  const fm = people.filter((p) => p.role === 'foreman');
  add('journeyman', fm[7]!.id, fm[7]!.building, { name: 'Vacante', vacant: true, phone: undefined, certs: [] });
  const vacantForeman = add('foreman', gfs[3]!.id, '302', { name: 'Vacante', vacant: true, phone: undefined, certs: [] });
  add('journeyman', vacantForeman.id, '302', { certs: [...base(), { type: 'CPR', expires: day(150) }] });
  add('apprentice', vacantForeman.id, '302');

  // Sin asignar
  add('journeyman', null, '301');
  add('journeyman', null, '302');
  add('apprentice', null, '301');

  return people;
}
