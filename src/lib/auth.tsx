import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { supabase, type DataRole, type Profile } from './supabase';
import { clearAllCache, clearPublicCache } from './offlineCache';
import type { Session, User } from '@supabase/supabase-js';

/**
 * Errores de acceso, a propósito genéricos: «invalid» cubre usuario/correo inexistente,
 * contraseña mala y cuenta sin confirmar (no se revela qué cuentas existen).
 */
export type SignInError = 'invalid' | 'rateLimit' | 'failed';

interface AuthState {
  loading: boolean;
  session: Session | null;
  user: User | null;
  profile: Profile | null;
  /** Rol efectivo: el del perfil activo, o 'public' si es observador sin cuenta. */
  role: DataRole | null;
  /** Observador sin cuenta (solo lectura, datos sin teléfonos ni badges). */
  isPublic: boolean;
  enterPublic: () => void;
  exitPublic: () => Promise<void>;
  /** Devuelve null si entró; si no, un código genérico (nunca el mensaje crudo de Supabase). */
  signIn: (email: string, password: string) => Promise<SignInError | null>;
  signOut: () => Promise<void>;
}

const Ctx = createContext<AuthState>({
  loading: true,
  session: null,
  user: null,
  profile: null,
  role: null,
  isPublic: false,
  enterPublic: () => {},
  exitPublic: async () => {},
  signIn: async () => null,
  signOut: async () => {},
});

export const useAuth = () => useContext(Ctx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [publicMode, setPublicMode] = useState(false);

  // Fetch profile for a user
  const fetchProfile = async (userId: string) => {
    if (!supabase) return null;
    const { data } = await supabase
      .from('profiles')
      .select('*')
      .eq('user_id', userId)
      .single();
    return data as Profile | null;
  };

  useEffect(() => {
    if (!supabase) {
      setLoading(false);
      return;
    }

    // Get initial session
    supabase.auth.getSession().then(async ({ data: { session: s } }) => {
      setSession(s);
      if (s?.user) {
        const p = await fetchProfile(s.user.id);
        setProfile(p);
      }
      setLoading(false);
    });

    // Listen for auth changes
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      async (_event, s) => {
        setSession(s);
        if (s?.user) {
          const p = await fetchProfile(s.user.id);
          setProfile(p);
        } else {
          setProfile(null);
        }
      },
    );

    return () => subscription.unsubscribe();
  }, []);

  const signIn = async (email: string, password: string): Promise<SignInError | null> => {
    if (!supabase) return 'failed';
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (!error) return null;
    if (error.status === 429) return 'rateLimit';
    if (error.status && error.status >= 400 && error.status < 500) return 'invalid';
    return 'failed';
  };

  const enterPublic = () => setPublicMode(true);

  const exitPublic = async () => {
    setPublicMode(false);
    await clearPublicCache();
  };

  const signOut = async () => {
    if (!supabase) return;
    await supabase.auth.signOut();
    setSession(null);
    setProfile(null);
    setPublicMode(false);
    // Limpiar caché de people (ambas clases) + IDB legacy
    await clearAllCache();
  };

  const value: AuthState = {
    loading,
    session,
    user: session?.user ?? null,
    profile,
    // Con sesión manda el perfil; el modo observador solo aplica sin sesión
    role: session ? (profile?.rol ?? null) : publicMode ? 'public' : null,
    isPublic: !session && publicMode,
    enterPublic,
    exitPublic,
    signIn,
    signOut,
  };

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
