// Schedule lookup as a small always-on Node server (for hosts like Render): the same pages and answers as the
// Vercel version – search, schedules, control rooms – read straight from the two Google Sheets, no database.
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { allData, search, schedule, links, COLLEGES, getLookup } from './lookup.js';

const app = express();
const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
app.use(express.json({ limit: '20kb' }));

const send = (res, fn) => Promise.resolve().then(fn).then(
  (d) => (d === null ? res.status(404).json({ error: 'Not found' }) : res.json(d)),
  (e) => { console.error(e.message); res.status(502).json({ error: `Could not read the Google Sheets right now (${e.message}). Try again in a minute.` }); },
);
app.get('/api/public/config', (req, res) => res.json({ enabled: true, lookupOnly: true, sheetLink: links().public }));
app.get('/api/public/colleges', (req, res) => res.json(COLLEGES.map(({ id, abbr, name, color }) => ({ id, abbr, name, color }))));
app.get('/api/public/data', (req, res) => { res.set('Cache-Control', 'public, max-age=30'); send(res, allData); });
app.post('/api/public/search', (req, res) => send(res, () => search(req.body?.q, req.body?.college_id)));
app.get('/api/public/schedule/:id', (req, res) => send(res, () => schedule(req.params.id)));
app.get('/healthz', (req, res) => res.send('ok'));

app.use(express.static(dist, { maxAge: '1h', index: false }));
app.get(/^(?!\/api\/).*/, (req, res) => res.sendFile(path.join(dist, 'index.html')));

const port = Number(process.env.PORT) || 3000;
app.listen(port, () => {
  console.log(`Schedule lookup on port ${port}`);
  getLookup().then((l) => console.log(`sheets read: ${l.list.length} people`)).catch((e) => console.error('first read failed:', e.message));
});
