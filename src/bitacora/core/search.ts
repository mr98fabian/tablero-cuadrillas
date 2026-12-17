/** Buscador offline sobre las entradas locales (sin acentos, sin mayúsculas). Más nuevas primero. */
import { etiquetaLugar } from '../../data/f301';
import type { EntryRow, EntryType } from '../shared/protocol';
import { byTime } from './model';

export interface Filtros {
  q?: string;
  from?: string;
  to?: string;
  tipo?: EntryType;
  zone?: string;
  equipment?: string;
  soloProblemas?: boolean;
  soloIdeas?: boolean;
}

export const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export function searchEntries<T extends EntryRow>(entries: T[], f: Filtros): T[] {
  const terms = f.q ? norm(f.q).split(/\s+/).filter(Boolean) : [];
  return entries
    .filter((e) => {
      if (f.from && e.client_day < f.from) return false;
      if (f.to && e.client_day > f.to) return false;
      if (f.tipo && e.tipo !== f.tipo) return false;
      if (f.soloProblemas && e.tipo !== 'problema') return false;
      if (f.soloIdeas && e.tipo !== 'idea') return false;
      if (f.zone && e.zone_key !== f.zone) return false;
      if (f.equipment && e.equipment_key !== f.equipment) return false;
      if (terms.length) {
        const hay = norm([e.texto ?? '', e.transcripcion ?? '', e.chips.join(' '), etiquetaLugar(e.zone_key, e.equipment_key), e.equipment_key ?? '', e.tipo].join(' '));
        if (!terms.every((t) => hay.includes(t))) return false;
      }
      return true;
    })
    .sort(byTime((x) => x.created_at))
    .reverse();
}
