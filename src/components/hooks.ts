import { useEffect, useMemo, useState } from 'react';
import { computeAlerts, rollup } from '../lib/alerts';
import { buildTree } from '../lib/counts';
import { useActive } from '../store';

export function useIsMobile() {
  const q = '(max-width: 760px)';
  const [m, setM] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const mq = window.matchMedia(q);
    const on = () => setM(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return m;
}

/** Árbol + alertas de la lista activa (borrador si hay). */
export function useModel() {
  const people = useActive();
  return useMemo(() => {
    const tree = buildTree(people);
    const alerts = computeAlerts(tree);
    return { people, tree, alerts, roll: rollup(tree, alerts) };
  }, [people]);
}

const OKABE = ['#56B4E9', '#009E73', '#CC79A7', '#F0E442', '#0072B2', '#999999'];
export function buildingColor(all: string[], b: string) {
  const i = all.indexOf(b);
  return OKABE[(i < 0 ? 0 : i) % OKABE.length]!;
}
export const buildingsOf = (people: { building: string }[]) => [...new Set(people.map((p) => p.building).filter(Boolean))].sort();
