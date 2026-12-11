import { useState, type FormEvent } from 'react';
import { useAuth } from '../lib/auth';
import { supabase } from '../lib/supabase';
import { useT } from '../store';
import logo from '../assets/mmr-logo-blanco.png';

export function LoginPage() {
  const t = useT();
  const { signIn } = useAuth();
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [nombre, setNombre] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const submitLogin = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setLoading(true);
    const err = await signIn(email.trim(), password);
    setLoading(false);
    if (err) setError(err);
  };

  const submitSignup = async (e: FormEvent) => {
    e.preventDefault();
    if (!supabase) return;
    setError(null);
    setInfo(null);
    setLoading(true);
    const { error: err } = await supabase.auth.signUp({
      email: email.trim(),
      password,
      options: {
        data: { nombre: nombre.trim() || email.trim().split('@')[0] },
        emailRedirectTo: location.origin,
      },
    });
    setLoading(false);
    if (err) {
      if (err.message.includes('already registered')) setError(t('signupAlreadyExists'));
      else setError(err.message);
    } else {
      setInfo(t('signupSuccess'));
    }
  };

  return (
    <div className="login-page">
      <form className="login-card" onSubmit={mode === 'login' ? submitLogin : submitSignup}>
        <img src={logo} alt="MMR" className="login-logo" />
        <h1>{t('appTitle')}</h1>
        <p className="login-sub">Project Frontier</p>

        {mode === 'signup' && (
          <label>
            <span>{t('userName')}</span>
            <input
              value={nombre}
              onChange={(e) => setNombre(e.target.value)}
              placeholder={t('signupNamePh')}
              autoComplete="name"
            />
          </label>
        )}

        <label>
          <span>{t('loginEmail')}</span>
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="correo@ejemplo.com"
            required
            autoComplete="email"
            autoFocus
          />
        </label>

        <label>
          <span>{t('loginPassword')}</span>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="••••••••"
            required
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            minLength={6}
          />
        </label>

        {error && <p className="login-error" role="alert">{error}</p>}
        {info && <p className="login-info" role="status">{info}</p>}

        <button className="btn primary big" type="submit" disabled={loading}>
          {loading ? t('loginLoading') : mode === 'login' ? t('loginAction') : t('signupAction')}
        </button>

        <button
          type="button"
          className="btn link"
          onClick={() => { setMode(mode === 'login' ? 'signup' : 'login'); setError(null); setInfo(null); }}
        >
          {mode === 'login' ? t('switchToSignup') : t('switchToLogin')}
        </button>
      </form>
    </div>
  );
}
