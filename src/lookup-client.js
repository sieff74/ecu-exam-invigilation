// Vercel version: everyone's schedule comes in one small file (/api/public/data) and the search runs on the phone itself.
const normName = (s) => String(s ?? '').trim().toLowerCase().replace(/[\u064B-\u065F\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه')
  .replace(/ى/g, 'ي').replace(/\s+/g, ' ').trim();
const KIND = { r: 'room', l: 'lecture', d: 'drawing' };
const todayCairo = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });

let data = null, loadedAt = 0, loading = null;
async function load() {
  // fresh enough → use it; after a minute, read again (Vercel answers at once from its saved copy)
  if (data && Date.now() - loadedAt < 60 * 1000) return data;
  if (!loading) {
    loading = fetch(__DATA_URL__.startsWith('/') ? __DATA_URL__ : `${import.meta.env.BASE_URL}${__DATA_URL__}?t=${Math.floor(Date.now() / 60000)}`).then(async (r) => {
      const d = await r.json().catch(() => null);
      if (!r.ok || !d) throw new Error(d?.error || `Request failed (${r.status})`);
      const college = new Map(d.colleges.map((c) => [c.abbr, c]));
      d.list = d.people.map(([id, name, code, al], i) => ({ i, id, name, code, rank: al ? 'assistant' : null, key: normName(name), college: college.get(code) }));
      d.college = college;
      data = d; loadedAt = Date.now();
      return d;
    }).finally(() => { loading = null; });
  }
  try { return await loading; } catch (e) { if (data) return data; throw e; }
}
const card = (p) => ({ name: p.name, rank: p.rank, abbr: p.code, color: p.college.color });
const person = (p) => ({ id: p.id, name: p.name, rank: p.rank, college_id: p.college.id, abbr: p.code, color: p.college.color, college_name: p.college.name });

export const lookup = {
  load,
  async colleges() { return (await load()).colleges; },
  async search(q, collegeId) {
    const n = normName(q);
    if (n.length < 2) return [];
    const d = await load();
    return d.list.filter((p) => p.key.includes(n) && (!collegeId || p.college.id === Number(collegeId))).slice(0, 15).map(person);
  },
  async schedule(id) {
    const d = await load();
    const p = d.list.find((x) => x.id === id);
    if (!p) throw new Error('Not found');
    return {
      invigilator: person(p), today: todayCairo(), sheetLink: d.sheetLink,
      assignments: d.items[p.i].map(([date, start, end, hall, kind, committee, code, subject, co]) => {
        const c = d.college.get(code);
        return { status: null, date, start_time: start, end_time: end, hall_number: hall, hall_kind: KIND[kind] || 'room', committee: committee || null,
          subject: subject || null, college_abbr: code || null, college_color: c?.color || null, college_name: c?.name || null,
          co: co.filter((x) => x >= 0).map((x) => card(d.list[x])) };
      }),
    };
  },
};
