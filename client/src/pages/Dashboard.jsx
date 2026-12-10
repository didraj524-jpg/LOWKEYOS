import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { dueLabel, timeRange, todayIndex } from '../format.js';
import { usePageActivation } from '../components/usePageActivation.js';

const dashboardCache = new Map();

export default function Dashboard() {
  const { user } = useAuth();
  const day = todayIndex();
  const cacheKey = `${user.id}:${day}`;
  const [data, setData] = useState(() => dashboardCache.get(cacheKey) || null);
  const [error, setError] = useState('');
  const guideKey = `campusos_quick_guide_${user.id}`;
  const [showGuide, setShowGuide] = useState(() => localStorage.getItem(guideKey) !== 'dismissed');

  const refresh = () => {
    api.get(`/dashboard?day=${day}`)
      .then((freshData) => {
        dashboardCache.set(cacheKey, freshData);
        setData(freshData);
        setError('');
      })
      .catch((e) => setError(e.message));
  };

  useEffect(() => { refresh(); }, [cacheKey, day]);
  usePageActivation('/', refresh);

  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const dateText = new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' });

  if (error && !data) return <p className="error" role="alert">{error}</p>;
  if (!data) return <p className="muted">Loading…</p>;

  const { today_slots: slots, official_today_slots: officialSlots, next_deadlines: personalDeadlines, official_next_deadlines: officialDeadlines, counts } = data;
  const deadlines = [
    ...personalDeadlines.map((d) => ({ ...d, source: 'Personal' })),
    ...officialDeadlines.map((d) => ({ ...d, source: 'Official' })),
  ].sort((a, b) => (a.due_date || '9999-12-31').localeCompare(b.due_date || '9999-12-31')).slice(0, 5);
  const totalOpenDeadlines = counts.open_deadlines + counts.official_open_deadlines;
  const stats = [
    { label: 'My classes today', value: slots.length },
    { label: 'Official classes', value: officialSlots.length },
    { label: 'My open deadlines', value: counts.open_deadlines },
    { label: 'Overdue', value: counts.overdue, late: counts.overdue > 0 },
    { label: 'Notes', value: counts.notes },
    { label: 'Saved files', value: counts.saved },
  ];

  return (
    <>
      <div>
        <h1>{greeting}, {user.name.split(' ')[0]}</h1>
        <div className="muted">{dateText}</div>
      </div>

      {!user.isAdmin && (
        <section className="card first-use-guide" aria-labelledby="quick-guide-title">
          <div className="first-use-guide-heading">
            <div>
              <h2 id="quick-guide-title">{showGuide ? 'Your CampusOS quick start' : 'New to CampusOS?'}</h2>
              {showGuide && <p className="muted small">Jump straight to the tools students use most.</p>}
            </div>
            {showGuide ? (
              <button className="ghost" type="button" onClick={() => {
                localStorage.setItem(guideKey, 'dismissed');
                setShowGuide(false);
              }}>Got it</button>
            ) : (
              <button className="ghost" type="button" onClick={() => setShowGuide(true)}>Show guide</button>
            )}
          </div>
          {showGuide && (
            <div className="first-use-guide-links">
              <Link className="first-use-guide-link" to="/timetable">
                <strong>Timetable</strong><span>View official classes or set up your own schedule.</span>
              </Link>
              <Link className="first-use-guide-link" to="/notes">
                <strong>My notes</strong><span>Write personal notes saved in this browser.</span>
              </Link>
              <Link className="first-use-guide-link" to="/library">
                <strong>PYQs and shared notes</strong><span>Browse past papers and files shared by students.</span>
              </Link>
              <Link className="first-use-guide-link" to="/support">
                <strong>Message admin</strong><span>Ask an admin for help or report an issue.</span>
              </Link>
            </div>
          )}
        </section>
      )}

      {error && <p className="muted small" role="status">Couldn’t refresh the dashboard. Showing the last loaded data.</p>}

      <div className="stats">
        {stats.map((s) => (
          <div className="card stat" key={s.label}>
            <div className={`stat-value${s.late ? ' late' : ''}`}>{s.value}</div>
            <div className="muted small">{s.label}</div>
          </div>
        ))}
      </div>

      <div className="two-col">
        <section className="card">
          <h2>My classes today</h2>
          {slots.length === 0 && (
            <p className="empty">No classes today. <Link to="/timetable" style={{ color: 'var(--accent-text)', fontWeight: 500 }}>Set up your timetable</Link></p>
          )}
          {slots.map((c) => (
            <div className="row" key={c.id}>
              <div className="row-time">{timeRange(c.start_time, c.end_time)}</div>
              <div className="row-main">
                <div className="row-title">{c.subject}</div>
                {c.room && <div className="muted small">{c.room}</div>}
              </div>
              <span className="tag">{c.kind}</span>
            </div>
          ))}
        </section>

        <section className="card">
          <h2>Official classes today</h2>
          {officialSlots.length === 0 && <p className="empty">No official classes scheduled today. <Link to="/timetable" style={{ color: 'var(--accent-text)', fontWeight: 500 }}>View official timetable</Link></p>}
          {officialSlots.map((c) => (
            <div className="row" key={c.id}>
              <div className="row-time">{timeRange(c.start_time, c.end_time)}</div>
              <div className="row-main">
                <div className="row-title">{c.subject}</div>
                {c.room && <div className="muted small">{c.room}</div>}
              </div>
              <span className="tag">{c.kind}</span>
            </div>
          ))}
          <div style={{ paddingTop: 14 }}><Link className="ghost" to="/timetable">Open timetable</Link></div>
        </section>

        <section className="card">
          <h2>Next deadlines <span className="muted small">({totalOpenDeadlines} open total)</span></h2>
          {deadlines.length === 0 && <p className="empty">Nothing due. Enjoy it while it lasts.</p>}
          {deadlines.map((d) => {
            const due = dueLabel(d.due_date);
            return (
              <div className="row" key={d.id}>
                <div className="row-main">
                  <div className="row-title">{d.title}</div>
                  {d.subject && <div className="muted small">{d.subject}</div>}
                </div>
                <span className="tag">{d.source}</span>
                <span className={`tag ${due.tone}`}>{due.text}</span>
              </div>
            );
          })}
          <div style={{ paddingTop: 14 }}><Link className="ghost" to="/deadlines">See all deadlines</Link></div>
        </section>
      </div>
    </>
  );
}
