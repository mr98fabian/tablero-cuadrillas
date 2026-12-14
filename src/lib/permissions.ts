/**
 * Reglas de permisos puras (sin dependencias de UI ni de Supabase), para poder probarlas.
 * Una sola fuente de verdad: solo el rol admin activo (Ricardo) puede editar, y con conexión.
 * owner = cuentas/recuperación y lectura; viewer = lectura segura; public = observador sin cuenta.
 */
import type { CacheClass } from './offlineCache';
import type { DataRole } from './supabase';

/** ¿Este rol puede añadir/modificar/borrar personas? Solo admin, y online. */
export function canEditRole(role: DataRole | null | undefined, online: boolean): boolean {
  return role === 'admin' && online;
}

/** Clase de caché offline. El observador público NUNCA comparte caché con editor ni viewer. */
export function roleToCacheClass(role: DataRole | null | undefined): CacheClass {
  if (role === 'public') return 'public';
  return role === 'viewer' ? 'viewer' : 'editor';
}

/** ¿Los datos de este rol llegan sin teléfonos ni badges (RPC segura)? */
export function isSafeRole(role: DataRole | null | undefined): boolean {
  return role === 'viewer' || role === 'public';
}
