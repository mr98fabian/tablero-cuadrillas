import { uid, type Person } from './types';

export const ROOT_NAME = 'Héctor';

/**
 * Asegura la raíz del organigrama (rol "jefatura"). Si los datos guardados son de una
 * versión anterior y no la tienen, la crea y cuelga de ella a todo super sin jefe.
 * Nadie desaparece: solo cambia el jefe de los supers sueltos; Sin asignar queda igual.
 * Devuelve la misma lista si no hubo que cambiar nada.
 */
export function ensureRoot(list: Person[]): Person[] {
  if (!list.length) return list;
  let root = list.find((p) => p.role === 'jefatura');
  let out = list;
  if (!root) {
    root = { id: 'root-' + uid(), name: ROOT_NAME, role: 'jefatura', parentId: null, building: '', certs: [] };
    out = [root, ...list];
  }
  const heads = new Set(out.filter((p) => p.role === 'jefatura').map((p) => p.id));
  let changed = out !== list;
  const fixed = out.map((p) => {
    if (p.role !== 'super' || (p.parentId && heads.has(p.parentId))) return p;
    changed = true;
    return { ...p, parentId: root!.id };
  });
  return changed ? fixed : list;
}
