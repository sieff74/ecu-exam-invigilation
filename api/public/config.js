import { links } from '../../server/lookup.js';
export default function handler(req, res) {
  res.status(200).json({ enabled: true, lookupOnly: true, sheetLink: links().public });
}
