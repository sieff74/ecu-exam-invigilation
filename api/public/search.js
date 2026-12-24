import { search } from '../../server/lookup.js';
import { send } from './_util.js';
// POST { q, college_id } → matching names (Arabic-insensitive)
export default function handler(req, res) {
  const b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
  return send(res, () => search(b.q, b.college_id));
}
