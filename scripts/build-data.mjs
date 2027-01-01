// GitHub Pages: reads the two Google Sheets and writes everyone's schedule to dist/data.json (what the page searches).
// Run by .github/workflows/pages.yml every few minutes. Fails (and so keeps the last published site) if the sheets can't be read.
import fs from 'node:fs';
import { allData } from '../server/lookup.js';
const out = process.argv[2] || 'dist/data.json';
const data = await allData();
if (!data.people.length) throw new Error('No invigilators found in the sheets – not publishing.');
fs.writeFileSync(out, JSON.stringify(data));
console.log(`wrote ${out}: ${data.people.length} people, ${data.items.reduce((s, l) => s + l.length, 0)} committees, ${(fs.statSync(out).size / 1024).toFixed(0)} KB`);
