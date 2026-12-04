export type Role = 'jefatura' | 'super' | 'gf' | 'foreman' | 'journeyman' | 'apprentice';

export interface Cert {
  type: string;
  /** Fecha ISO (yyyy-mm-dd) o null si no vence. */
  expires: string | null;
}

export interface Person {
  id: string;
  name: string;
  nickname?: string;
  role: Role;
  /** Título del puesto (texto libre). Vacío hasta que se sepa. */
  title?: string;
  parentId: string | null;
  building: string;
  phone?: string;
  certs: Cert[];
  /** Solo foremen: avance de su cuadrilla (circuitos, no dinero). */
  circuitsAssigned?: number;
  circuitsDone?: number;
  /** Puesto sin persona todavía (nodo fantasma). */
  vacant?: boolean;
}

export interface Layers {
  counts: boolean;
  alerts: boolean;
  building: boolean;
  certs: boolean;
}

export const BENCH = '__bench__';
export const ROOT = '__root__';

export const ROLES: Role[] = ['jefatura', 'super', 'gf', 'foreman', 'journeyman', 'apprentice'];

export const PARENT_ROLE: Record<Role, Role | null> = {
  jefatura: null,
  super: 'jefatura',
  gf: 'super',
  foreman: 'gf',
  journeyman: 'foreman',
  apprentice: 'foreman',
};

export const CERT_TYPES = [
  'Badge de sitio',
  'OSHA 10',
  'OSHA 30',
  'NFPA 70E',
  'CPR',
  'Licencia JM',
  'Licencia Master',
  'Qualified Person',
  'Lift',
  'Forklift',
  'Confined Space',
  'LOTO',
  'NCCER',
];

export const isCrew = (r: Role) => r === 'journeyman' || r === 'apprentice';
export const isLeader = (r: Role) => !isCrew(r);

export const uid = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2) + Date.now().toString(36);
