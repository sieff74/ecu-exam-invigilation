import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { exec } from 'node:child_process';
import { api } from './api.js';

const app = express();
app.use(express.json({ limit: '2mb' }));
app.use('/api', api);

// Serve the built React app in production
const dist = path.resolve(process.cwd(), 'dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get(/^(?!\/api).*/, (req, res) => res.sendFile(path.join(dist, 'index.html')));
}

const PORT = Number(process.env.PORT) || 3001;
const url = `http://localhost:${PORT}`;

// Addresses other devices on the same Wi-Fi can use (phones of the invigilators).
const lanUrls = () => Object.values(os.networkInterfaces()).flat()
  .filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => `http://${i.address}:${PORT}`);

function openBrowser(link) {
  if (process.env.NO_OPEN === '1') return;
  const cmd = process.platform === 'win32' ? `start "" "${link}"` : process.platform === 'darwin' ? `open "${link}"` : `xdg-open "${link}"`;
  exec(cmd, () => {});
}

const server = app.listen(PORT, (err) => {
  if (err) return; // Express 5 also calls this on failure – handled by the 'error' listener below
  const lan = lanUrls();
  const line = '='.repeat(62);
  console.log(['', line,
    '  ✅ الموقع شغال   /   The website is running',
    '',
    `  👉 افتح اللينك ده في المتصفح:      ${url}`,
    `  🔐 دخول الإدارة:                   ${url}/login`,
    ...(lan.length ? [`  📱 من موبايل على نفس الواي فاي:    ${lan[0]}`] : []),
    '',
    '  سيب النافذة دي مفتوحة – لإيقاف الموقع اضغط Ctrl + C',
    `  Keep this window open. Open ${url} in your browser. Stop with Ctrl + C.`,
    line, ''].join('\n'));
  openBrowser(url);
});
server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    console.log(`\n⚠️  الموقع شغال بالفعل في نافذة تانية – افتح ${url}\n   Already running in another window – open ${url}\n`);
    openBrowser(url);
    process.exit(0);
  }
  throw e;
});
