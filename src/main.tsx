import '@fontsource-variable/archivo';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { AuthProvider } from './lib/auth';
import './lib/install';
import App from './App';
import './styles.css';

registerSW({ immediate: true });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AuthProvider>
      <App />
    </AuthProvider>
  </StrictMode>,
);

if (import.meta.env.DEV) {
  // Solo en desarrollo: acceso al estado para pruebas manuales desde la consola.
  void import('./store').then((m) => ((window as unknown as { __store: unknown }).__store = m.useStore));
}
