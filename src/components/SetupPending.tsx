import logo from '../assets/mmr-logo-blanco.png';

export function SetupPending() {
  return (
    <div className="login-page">
      <div className="login-card">
        <img src={logo} alt="MMR" className="login-logo" />
        <h1>CuadrillaOS</h1>
        <p className="login-sub">Project Frontier</p>
        <div className="setup-pending">
          <p><strong>Configuración pendiente</strong></p>
          <p>
            Faltan las variables de entorno de Supabase.
            Revisa <code>VITE_SUPABASE_URL</code> y <code>VITE_SUPABASE_ANON_KEY</code> en
            tu archivo <code>.env</code> o en el panel de Vercel.
          </p>
          <p>
            Consulta <code>supabase/SETUP.md</code> para los pasos completos.
          </p>
        </div>
      </div>
    </div>
  );
}
