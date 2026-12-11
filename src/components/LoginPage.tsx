import { useState, type FormEvent } from 'react';
import { useAuth } from '../lib/auth';
import { useT } from '../store';
import logo from '../assets/mmr-logo-blanco.png';

export function LoginPage() {
  const t = useT();
  const { signIn } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    const err = await signIn(email.trim(), password);
    setLoading(false);
    if (err) setError(err);
  };

  return (
    <div className="login-page">
      <form className="login-card" onSubmit={submit}>
        <img src={logo} alt="MMR" className="login-logo" />
        <h1>{t('appTitle')}</h1>
        <p className="login-sub">Project Frontier</p>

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
            autoComplete="current-password"
          />
        </label>

        {error && <p className="login-error" role="alert">{error}</p>}

        <button className="btn primary big" type="submit" disabled={loading}>
          {loading ? t('loginLoading') : t('loginAction')}
        </button>
      </form>
    </div>
  );
}
