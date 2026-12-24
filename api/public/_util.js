// Shared helpers for the Vercel functions (files starting with "_" are not routes).
export function send(res, fn) {
  return Promise.resolve().then(fn).then(
    (data) => {
      if (data === null) return res.status(404).json({ error: 'Not found' });
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json(data);
    },
    (e) => {
      console.error(e);
      res.status(502).json({ error: `Could not read the Google Sheets right now (${e.message}). Try again in a minute.` });
    },
  );
}
