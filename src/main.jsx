import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import FindSchedule from './pages/FindSchedule.jsx';
import { PrefsProvider } from './i18n.jsx';
import '@fontsource/cairo/400.css';
import '@fontsource/cairo/600.css';
import '@fontsource/cairo/700.css';
import '@fontsource/cairo/800.css';
import './styles.css';

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <PrefsProvider>
      {__LOOKUP_ONLY__ ? <FindSchedule /> : <App />}
    </PrefsProvider>
  </StrictMode>,
);
