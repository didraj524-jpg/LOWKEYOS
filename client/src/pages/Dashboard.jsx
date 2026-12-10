import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { dueLabel, timeRange, todayIndex } from '../format.js';
import { usePageActivation } from '../components/usePageActivation.js';
import Icon from '../components/Icon.jsx';

const dashboardCache = new Map();
const timeToMinutes = (value) => {
  const [hours, minutes] = String(value || '').slice(0, 5).split(':').map(Number);
  return Number.isFinite(hours) && Number.isFinite(minutes) ? hours * 60 + minutes : 0;
};

export default function Dashboard() {
  const { user } = useAuth();
  const [clockMs, setClockMs] = useState(() => Date.now());
  const now = new Date(clockMs);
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
  usePageActivation('/', () => {
    setClockMs(Date.now());
    refresh();
  });

  useEffect(() => {
    const updateClock = () => setClockMs(Date.now());
    let minuteTicks;
    const firstTick = setTimeout(() => {
      updateClock();
      minuteTicks = setInterval(updateClock, 60_000);
    }, 60_000 - (Date.now() % 60_000));
    const updateWhenVisible = () => {
      if (!document.hidden) updateClock();
    };
    window.addEventListener('focus', updateClock);
    document.addEventListener('visibilitychange', updateWhenVisible);
    return () => {
      clearTimeout(firstTick);
      if (minuteTicks) clearInterval(minuteTicks);
      window.removeEventListener('focus', updateClock);
      document.removeEventListener('visibilitychange', updateWhenVisible);
    };
  }, []);

  const hour = now.getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const dateText = now.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' });

  if (error && !data) return <p className="error" role="alert">{error}</p>;
  if (!data) return <p className="muted">Loading…</p>;

  const { today_slots: slots, official_today_slots: officialSlots, next_deadlines: personalDeadlines, official_next_deadlines: officialDeadlines, counts } = data;
  const deadlines = [
    ...personalDeadlines.map((d) => ({ ...d, source: 'Personal' })),
    ...officialDeadlines.map((d) => ({ ...d, source: 'Official' })),
  ].sort((a, b) => (a.due_date || '9999-12-31').localeCompare(b.due_date || '9999-12-31')).slice(0, 5);
  const totalOpenDeadlines = counts.open_deadlines + counts.official_open_deadlines;
  const todaySlots = [...(slots.length ? slots : officialSlots)]
    .sort((a, b) => timeToMinutes(a.start_time) - timeToMinutes(b.start_time));
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const currentClass = todaySlots.find((slot) => timeToMinutes(slot.start_time) <= nowMinutes
    && timeToMinutes(slot.end_time) > nowMinutes);
  const nextClass = currentClass || todaySlots.find((slot) => timeToMinutes(slot.start_time) > nowMinutes);
  const quickTools = [
    { to: '/notes', icon: 'notes', title: 'My notes', detail: `${counts.notes} saved on this device` },
    { to: '/library', icon: 'library', title: 'PYQs', detail: 'Past papers and shared notes' },
    { to: '/questions', icon: 'question', title: 'Course Q&A', detail: 'Ask or explain a problem' },
    { to: '/courses', icon: 'courses', title: 'My courses', detail: 'Find resources by subject' },
  ];

  return (
    <div className="dashboard-page">
      <header className="dashboard-heading">
        <div>
          <h1>{greeting}, {user.name.split(' ')[0]}</h1>
          <p className="muted">{dateText} <span aria-hidden="true">·</span> Here’s your day at a glance.</p>
        </div>
        <div className="dashboard-day-summary" aria-label={`${todaySlots.length} classes and ${totalOpenDeadlines} open deadlines`}>
          <span>{todaySlots.length} {todaySlots.length === 1 ? 'class' : 'classes'}</span>
          <span aria-hidden="true">·</span>
          <span>{totalOpenDeadlines} {totalOpenDeadlines === 1 ? 'deadline' : 'deadlines'}</span>
        </div>
      </header>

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

      <div className="dashboard-overview-grid">
        <section className="dashboard-next-class" aria-labelledby="next-class-title">
          {nextClass ? <>
            <div className="dashboard-eyebrow">{currentClass ? 'IN PROGRESS' : 'UP NEXT'} <span aria-hidden="true">·</span> TODAY</div>
            <h2 id="next-class-title">{nextClass.subject}</h2>
            <div className="dashboard-class-meta">
              <span className="dashboard-class-time"><Icon name="timetable" size={17} />{timeRange(nextClass.start_time, nextClass.end_time)}</span>
              {nextClass.room && <span>{nextClass.room}</span>}
              {nextClass.kind && <span className="dashboard-class-kind">{nextClass.kind}</span>}
            </div>
            <p>{currentClass ? 'This class is happening now.' : slots.length ? 'Your personal timetable' : 'From the official timetable'}</p>
            <Link className="btn" to="/timetable">Open timetable <span aria-hidden="true">→</span></Link>
          </> : <>
            <div className="dashboard-eyebrow">{todaySlots.length ? 'DONE FOR TODAY' : 'TODAY'}</div>
            <h2 id="next-class-title">{todaySlots.length ? 'No more classes today' : 'No classes scheduled'}</h2>
            <p>{todaySlots.length ? 'You’ve finished your scheduled classes for today.' : 'Use the quiet time to review notes or plan your week.'}</p>
            <Link className="btn" to="/timetable">View timetable <span aria-hidden="true">→</span></Link>
          </>}
        </section>

        <section className="card dashboard-deadlines" aria-labelledby="dashboard-deadlines-title">
          <div className="dashboard-section-heading">
            <div><h2 id="dashboard-deadlines-title">Due next</h2><p className="muted small">A clear heads-up, without the clutter.</p></div>
            <Link className="text-link" to="/deadlines">See all <span aria-hidden="true">→</span></Link>
          </div>
          {deadlines.length === 0 ? <p className="empty">Nothing due soon. Enjoy it while it lasts.</p> : deadlines.slice(0, 3).map((d) => {
            const due = dueLabel(d.due_date);
            return <div className="dashboard-deadline-row" key={d.id}>
              <span className={`dashboard-deadline-dot ${due.tone || ''}`} aria-hidden="true" />
              <div className="dashboard-deadline-copy"><strong>{d.title}</strong><span>{d.subject || d.source} · {due.text}</span></div>
            </div>;
          })}
        </section>
      </div>

      <section className="dashboard-tools" aria-labelledby="study-tools-title">
        <div className="dashboard-section-heading dashboard-tools-heading">
          <div><h2 id="study-tools-title">Your study tools</h2><p className="muted small">Pick up where you left off</p></div>
        </div>
        <div className="dashboard-tool-grid">
          {quickTools.map((tool) => <Link className="dashboard-tool" to={tool.to} key={tool.to}>
            <span className="dashboard-tool-icon"><Icon name={tool.icon} size={19} /></span>
            <span className="dashboard-tool-copy"><strong>{tool.title}</strong><small>{tool.detail}</small></span>
            <span className="dashboard-tool-arrow" aria-hidden="true">↗</span>
          </Link>)}
        </div>
      </section>

      <div className="dashboard-lower-grid">
        <section className="card dashboard-schedule" aria-labelledby="dashboard-schedule-title">
          <div className="dashboard-section-heading">
            <div><h2 id="dashboard-schedule-title">Next in your timetable</h2><p className="muted small">Your classes today</p></div>
            <Link className="text-link" to="/timetable">Full timetable <span aria-hidden="true">→</span></Link>
          </div>
          {todaySlots.length === 0 ? <p className="empty">No classes are on today’s timetable.</p> : todaySlots.slice(0, 4).map((c) => <div className="dashboard-class-row" key={`${c.id}-${c.start_time}`}>
            <span className="dashboard-calendar-icon"><Icon name="timetable" size={16} /></span>
            <span className="dashboard-row-time">{timeRange(c.start_time, c.end_time)}</span>
            <span className="dashboard-row-subject"><strong>{c.subject}</strong><small>{c.room || (slots.length ? 'My timetable' : 'Official timetable')}</small></span>
            {c.kind && <span className="dashboard-class-kind">{c.kind}</span>}
          </div>)}
        </section>

        <section className="card dashboard-activity" aria-labelledby="dashboard-activity-title">
          <div className="dashboard-section-heading"><div><h2 id="dashboard-activity-title">Campus shortcuts</h2><p className="muted small">Stay close to what’s happening</p></div></div>
          <Link className="dashboard-activity-link" to="/board"><span className="dashboard-tool-icon"><Icon name="board" size={18} /></span><span><strong>Campus board</strong><small>Posts and student discussions</small></span><span aria-hidden="true">→</span></Link>
          <Link className="dashboard-activity-link" to="/polls"><span className="dashboard-tool-icon"><Icon name="polls" size={18} /></span><span><strong>Polls</strong><small>Share your vote</small></span><span aria-hidden="true">→</span></Link>
          <Link className="dashboard-activity-link" to={user.isAdmin ? '/admin' : '/support'}><span className="dashboard-tool-icon"><Icon name="support" size={18} /></span><span><strong>{user.isAdmin ? 'Student support' : 'Message admin'}</strong><small>Get help or respond to students</small></span><span aria-hidden="true">→</span></Link>
        </section>
      </div>
    </div>
  );
}
