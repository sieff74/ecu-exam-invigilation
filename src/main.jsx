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

// Vercel Web Analytics (visitor counts in the Vercel dashboard) – only on the Vercel lookup site
if (__LOOKUP_ONLY__) import('@vercel/analytics').then(({ inject }) => inject());

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <PrefsProvider>
      {__LOOKUP_ONLY__ ? <FindSchedule /> : <App />}
    </PrefsProvider>
  </StrictMode>,
);
