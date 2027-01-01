import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // On Vercel (or LOOKUP_ONLY=1) the site is only the public schedule lookup, read straight from the Google Sheets.
  define: { __LOOKUP_ONLY__: JSON.stringify(!!process.env.VERCEL || process.env.LOOKUP_ONLY === '1'), __VERCEL__: JSON.stringify(!!process.env.VERCEL) },
  server: { port: 5173, proxy: { '/api': 'http://localhost:3001' } },
});
