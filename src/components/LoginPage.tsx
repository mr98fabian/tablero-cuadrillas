import { useState, type FormEvent } from 'react';
import { useAuth, type SignInError } from '../lib/auth';
import { resolveLoginId } from '../lib/loginId';
import { useT } from '../store';
import logo from '../assets/mmr-logo-blanco.png';

/** Acceso: usuario o correo + contraseña de cuentas creadas por el responsable; o entrar como observador (sin cuenta). */
export function LoginPage() {
  const t = useT();
  const { signIn, enterPublic } = useAuth();
  const [loginId, setLoginId] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<SignInError | 'format' | null>(null);
  const [loading, setLoading] = useState(false);

  const submitLogin = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    // Formato inválido: se avisa sin consultar nada (no dice si la cuenta existe).
    const id = resolveLoginId(loginId);
    if (!id.ok) return setError('format');
    setLoading(true);
    const err = await signIn(id.email, password);
    setLoading(false);
    if (err) setError(err);
  };

  return (
    <div className="login-page">
      <form className="login-card" onSubmit={submitLogin}>
        <img src={logo} alt="MMR" className="login-logo" />
        <h1>{t('appTitle')}</h1>
        <p className="login-sub">Project Frontier</p>

        <label>
          <span>{t('loginId')}</span>
          <input
            type="text"
            name="username"
            value={loginId}
            onChange={(e) => setLoginId(e.target.value)}
            required
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            inputMode="email"
            enterKeyHint="next"
            maxLength={254}
            aria-invalid={error === 'format' || undefined}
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
            minLength={6}
          />
        </label>

        {error && (
          <p className="login-error" role="alert">
            {t(error === 'format' ? 'loginIdFormat' : error === 'rateLimit' ? 'loginRateLimit' : error === 'invalid' ? 'loginInvalid' : 'loginFailed')}
          </p>
        )}

        <button className="btn primary big" type="submit" disabled={loading}>
          {loading ? t('loginLoading') : t('loginAction')}
        </button>

        <p className="login-info">{t('loginNoSignup')}</p>
        <p className="login-info">{t('loginForgot')}</p>

        <button type="button" className="btn big" onClick={enterPublic}>
          {t('observerEnter')}
        </button>
        <p className="login-info">{t('observerHint')}</p>
      </form>
    </div>
  );
}
