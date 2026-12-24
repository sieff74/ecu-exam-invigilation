import { schedule } from '../../../server/lookup.js';
import { send } from '../_util.js';
// GET /api/public/schedule/<id> → the person's committees, halls and partners, straight from the sheets
export default function handler(req, res) {
  return send(res, () => schedule(req.query.id));
}
