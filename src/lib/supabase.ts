import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

/** null cuando faltan las variables de entorno (modo «configuración pendiente»). */
export const supabase: SupabaseClient | null =
  url && key ? createClient(url, key) : null;

export type AppRole = 'owner' | 'admin' | 'viewer';

/** Rol efectivo de datos: los de cuenta más 'public' (observador sin cuenta, solo lectura). */
export type DataRole = AppRole | 'public';

export interface Profile {
  user_id: string;
  nombre: string;
  rol: AppRole;
  activo: boolean;
}
