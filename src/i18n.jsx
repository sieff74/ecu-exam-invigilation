// Language (Arabic / English) and theme (light / dark) preferences, kept in the browser.
import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { Moon, Sun, Languages } from 'lucide-react';
import AR from './i18n-ar.js';

let currentLang = localStorage.getItem('lang') || 'ar';
export const getLang = () => currentLang;

/** English text is the key; Arabic comes from the dictionary (falls back to English). {name} = variable. */
export function translate(s, vars) {
  let out = (currentLang === 'ar' && AR[s]) || s;
  if (vars) out = out.replace(/\{(\w+)\}/g, (m, k) => (vars[k] ?? m));
  return out;
}

const Ctx = createContext({ lang: 'ar', t: translate });

export function PrefsProvider({ children }) {
  const [lang, setLang] = useState(currentLang);
  const [theme, setTheme] = useState(() => localStorage.getItem('theme')
    || (window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
  currentLang = lang;
  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    localStorage.setItem('lang', lang);
  }, [lang]);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('theme', theme);
  }, [theme]);
  const t = useCallback((s, v) => translate(s, v), [lang]);
  return <Ctx.Provider value={{ lang, setLang, theme, setTheme, t }}>{children}</Ctx.Provider>;
}

export const usePrefs = () => useContext(Ctx);
export const useT = () => useContext(Ctx).t;

/** Language + light/dark buttons. */
export function PrefToggles() {
  const { lang, setLang, theme, setTheme } = usePrefs();
  return (
    <div className="toggles">
      <button type="button" className="toggle-btn" onClick={() => setLang(lang === 'ar' ? 'en' : 'ar')} title="عربي / English">
        <Languages size={15} /> {lang === 'ar' ? 'English' : 'عربي'}
      </button>
      <button type="button" className="toggle-btn" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
        title={translate(theme === 'dark' ? 'Light mode' : 'Dark mode')}>
        {theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />} {translate(theme === 'dark' ? 'Light' : 'Dark')}
      </button>
    </div>
  );
}
