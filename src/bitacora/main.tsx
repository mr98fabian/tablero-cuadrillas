import '@fontsource-variable/archivo';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App';
import { initPiel } from './components/Ajustes';
import { useFb } from './store';
import './styles.css';
import './temas.css';

// Inicializar piel antes del primer render
initPiel();

// SW propio con scope /f/ y registerType 'prompt': nunca recarga sola a mitad de una captura (C13).
const update = registerSW({
  immediate: true,
  onNeedRefresh() {
    useFb.setState({ updateReady: () => void update(true) });
  },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
