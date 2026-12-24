import { allData } from '../../server/lookup.js';
// GET → everyone's schedule in one file. Kept on Vercel's network for a minute; after that people still get the
// saved copy at once while Vercel reads the sheets again in the background – nobody waits for Google.
export default async function handler(req, res) {
  try {
    const data = await allData();
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=60, stale-while-revalidate=86400');
    res.status(200).json(data);
  } catch (e) {
    console.error(e);
    res.setHeader('Cache-Control', 'no-store');
    res.status(502).json({ error: `Could not read the Google Sheets right now (${e.message}). Try again in a minute.` });
  }
}
