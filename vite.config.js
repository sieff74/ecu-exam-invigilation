import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // GitHub Pages serves the site from a sub-folder (/ecu-exam-invigilation/): BASE sets it
  base: process.env.BASE || '/',
  // On Vercel (or LOOKUP_ONLY=1) the site is only the public schedule lookup, read straight from the Google Sheets.
  define: { __LOOKUP_ONLY__: JSON.stringify(!!process.env.VERCEL || process.env.LOOKUP_ONLY === '1'), __VERCEL__: JSON.stringify(!!process.env.VERCEL),
    // static hosting (GitHub Pages): everyone's schedule is a file next to the page, rebuilt from the sheets every few minutes
    __DATA_URL__: JSON.stringify(process.env.STATIC_DATA === '1' ? 'data.json' : '/api/public/data') },
  server: { port: 5173, proxy: { '/api': 'http://localhost:3001' } },
});
