import { COLLEGES } from '../../server/lookup.js';
export default function handler(req, res) {
  res.setHeader('Cache-Control', 'public, s-maxage=3600');
  res.status(200).json(COLLEGES.map(({ id, abbr, name, color }) => ({ id, abbr, name, color })));
}
