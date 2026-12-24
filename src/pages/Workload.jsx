import { useState } from 'react';
import { BarChart3 } from 'lucide-react';
import { useData, Loader, CollegeBadge, Empty } from '../components/ui.jsx';
import { useT } from '../i18n.jsx';

export default function Workload() {
  const t = useT();
  const state = useData('/invigilators', { poll: 30000 });
  const [college, setCollege] = useState('');
  const [sort, setSort] = useState('committees');
  const all = (state.data || []).filter((i) => i.active);
  const list = all.filter((i) => !college || i.abbr === college)
    .sort((a, b) => sort === 'name' ? a.name.localeCompare(b.name) : (b[sort] - a[sort]) || a.name.localeCompare(b.name));
  const max = Math.max(1, ...all.map((i) => i.committees));
  const total = all.reduce((s, i) => s + i.committees, 0);
  const avg = all.length ? total / all.length : 0;
  const min = all.length ? Math.min(...all.map((i) => i.committees)) : 0;
  const maxReal = all.length ? Math.max(...all.map((i) => i.committees)) : 0;
  const colleges = [...new Map(all.map((i) => [i.abbr, i])).values()];

  // Distribution histogram: committees -> number of invigilators
  const hist = {};
  all.forEach((i) => { hist[i.committees] = (hist[i.committees] || 0) + 1; });

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{t("Workload")}</h1>
          <p className="muted">{t("Total committees per invigilator, updated automatically with every change.")}</p>
        </div>
      </div>
      <Loader state={state}>
        {all.length === 0 ? <Empty icon={BarChart3} title={t("No invigilators yet")} /> : (
          <>
            <div className="stats-grid">
              <div className="stat stat-blue"><div><div className="stat-value">{total}</div><div className="stat-label">{t("Total committees")}</div></div></div>
              <div className="stat stat-teal"><div><div className="stat-value">{avg.toFixed(1)}</div><div className="stat-label">{t("Average per invigilator")}</div></div></div>
              <div className="stat stat-violet"><div><div className="stat-value">{min} – {maxReal}</div><div className="stat-label">{t("Min – max")}</div></div></div>
              <div className="stat stat-green">
                <div>
                  <div className="hist">
                    {Object.entries(hist).map(([k, n]) => <span key={k} title={t('{n} invigilators with {k} committees', { n, k })}><b>{n}</b>×{k}</span>)}
                  </div>
                  <div className="stat-label">{t("Distribution (people × committees)")}</div>
                </div>
              </div>
            </div>
            <div className="toolbar">
              <div className="seg wrap">
                <button className={!college ? 'on' : ''} onClick={() => setCollege('')}>{t("All")}</button>
                {colleges.map((c) => (
                  <button key={c.abbr} className={college === c.abbr ? 'on' : ''} onClick={() => setCollege(c.abbr)}>
                    <span className="dot" style={{ background: c.color }} /> {c.abbr}
                  </button>
                ))}
              </div>
              <select value={sort} onChange={(e) => setSort(e.target.value)}>
                <option value="committees">{t("Sort: most committees")}</option>
                <option value="absent">{t("Sort: most absences")}</option>
                <option value="present">{t("Sort: most present")}</option>
                <option value="name">{t("Sort: name")}</option>
              </select>
            </div>
            <div className="card">
              <div className="workload">
                {list.map((i) => (
                  <div key={i.id} className="wl-row">
                    <span className="wl-name" title={i.name}>{i.name}</span>
                    <CollegeBadge abbr={i.abbr} color={i.color} rank={i.rank} />
                    <div className="wl-bar">
                      <div className="wl-fill" style={{ width: `${(i.committees / max) * 100}%`, background: i.color }} />
                    </div>
                    <span className="wl-n"><b>{i.committees}</b></span>
                    <span className="wl-att"><span className="t-green">{i.present}✓</span> <span className="t-red">{i.absent}✗</span></span>
                  </div>
                ))}
              </div>
            </div>
          </>
        )}
      </Loader>
    </>
  );
}
