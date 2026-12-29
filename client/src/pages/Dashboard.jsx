import WidgetGesture from '../components/WidgetGesture.jsx';
import DashboardEditor from '../components/DashboardEditor.jsx';
import { loadLayout, saveLayout, hasSavedLayout, clearLayout, phoneDefaultLayout, dimensions, WIDGETS, DEFAULT_LAYOUT, cleanLayout, intersects, GRID_COLUMNS, MAX_GRID_ROWS, fitLayout } from '../dashboardLayout.js';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { dueLabel, timeRange, todayIndex } from '../format.js';
import { usePageActivation } from '../components/usePageActivation.js';
import Icon from '../components/Icon.jsx';
import LoadingSkeleton from '../components/LoadingSkeleton.jsx';
import { sendQuickAction } from '../components/useQuickAction.js';

const dashboardCache = new Map();
const phoneLayoutQuery = '(max-width: 600px), (pointer: coarse) and (max-width: 900px)';
const timeToMinutes = (value) => {
  const [hours, minutes] = String(value || '').slice(0, 5).split(':').map(Number);
  return Number.isFinite(hours) && Number.isFinite(minutes) ? hours * 60 + minutes : 0;
};

export default function Dashboard() {
  const { user } = useAuth();
  const [layout, setLayout] = useState(() => loadLayout(user.id));
  const [usesDefault, setUsesDefault] = useState(() => !hasSavedLayout(user.id));
  const [draftIsDefault, setDraftIsDefault] = useState(false);
  const [customizing, setCustomizing] = useState(false);
  const [draft, setDraft] = useState(null);
  const [selectedWidget, setSelectedWidget] = useState(null);
  const gestureLayout = useRef(null);
  const gesturePositions = useRef(null);
  const swapTarget = useRef(null);
  const preferredPositions = useRef(new Map());
  const [mobileGrid, setMobileGrid] = useState(() => window.matchMedia(phoneLayoutQuery).matches);
  useEffect(() => {
    if (mobileGrid) {
      setCustomizing(false);
      setDraft(null);
      setSelectedWidget(null);
    }
  }, [mobileGrid]);
  useEffect(() => {
    const query = window.matchMedia(phoneLayoutQuery);
    const update = () => setMobileGrid(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  // Keep coordinates stable while editing. Fit content only for the viewing layout.
  const displayedLayout = customizing && draft ? draft : usesDefault && mobileGrid
    ? phoneDefaultLayout() : fitLayout(layout, {}, mobileGrid);
  const beginEditing = (id = null) => {
    if (!customizing) {
      setDraft(displayedLayout.map((item) => ({ ...item })));
      setDraftIsDefault(usesDefault);
      preferredPositions.current = new Map(displayedLayout.map(({ id, x, y }) => [id, { x, y }]));
    }
    setSelectedWidget(id);
    setCustomizing(true);
  };
  const beginGesture = () => {
    swapTarget.current = null;
    gestureLayout.current = draft?.map((item) => ({ ...item })) || null;
    gesturePositions.current = new Map(preferredPositions.current);
  };
  const endGesture = () => { gestureLayout.current = null; gesturePositions.current = null; swapTarget.current = null; };
  const changeWidget = (id, patch, mode, pointer) => {
    if (!draft) return false;
    const baseline = gestureLayout.current || draft;
    const original = baseline.find((item) => item.id === id);
    if (!original) return false;
    const candidate = { ...original, ...patch };
    candidate.w = Math.max(2, Math.min(GRID_COLUMNS, candidate.w));
    candidate.h = Math.max(3, Math.min(MAX_GRID_ROWS, candidate.h));
    candidate.x = Math.max(0, Math.min(GRID_COLUMNS - candidate.w, candidate.x));
    candidate.y = Math.max(0, Math.min(2000, candidate.y));
    // Keep displaced widgets' preferred positions across gestures. Return them
    // there as soon as the active widget frees the space.
    const positions = new Map(gesturePositions.current || preferredPositions.current);
    // When the dragged center enters another widget, reserve the old slot
    // for that widget. Sizes stay unchanged, including for unequal cards.
    let settled = candidate;
    if (mode === 'move' && pointer) {
      const target = baseline.find((item) => item.id !== id && pointer.x >= item.x && pointer.x < item.x + item.w
        && pointer.y >= item.y && pointer.y < item.y + item.h);
      if (target) swapTarget.current = target.id;
      else if (pointer.x >= original.x && pointer.x < original.x + original.w
        && pointer.y >= original.y && pointer.y < original.y + original.h) swapTarget.current = null;
      const destination = baseline.find((item) => item.id === swapTarget.current);
      if (destination) {
        settled = { ...candidate, x: Math.min(destination.x, GRID_COLUMNS - candidate.w), y: destination.y };
        positions.set(destination.id, { x: Math.min(original.x, GRID_COLUMNS - destination.w), y: original.y });
      }
    }
    const placed = [settled];
    const neighbors = baseline.filter((item) => item.id !== id).sort((a, b) => {
      const first = positions.get(a.id) || a;
      const second = positions.get(b.id) || b;
      return first.y - second.y || first.x - second.x || a.id.localeCompare(b.id);
    });
    for (const item of neighbors) {
      const preferred = positions.get(item.id);
      const next = { ...item, ...(preferred || {}) };
      while (true) {
        const collisions = placed.filter((other) => intersects(next, other));
        if (!collisions.length) break;
        next.y = Math.max(...collisions.map((other) => other.y + other.h));
      }
      if (next.y > 2000) return false;
      placed.push(next);
    }
    positions.set(id, { x: settled.x, y: settled.y });
    preferredPositions.current = positions;
    // Keep keyed DOM nodes in their original order while dragging. Moving a
    // captured node in the DOM can release the pointer and interrupt the drag.
    const byId = new Map(placed.map((item) => [item.id, item]));
    setDraft(baseline.map((item) => byId.get(item.id)));
    setDraftIsDefault(false);
    return { x: settled.x, y: settled.y };
  };
  const changeList = (next) => {
    setDraftIsDefault(false);
    // Preserve free positions for unchanged items, and repack list reorders.
    const reordered = next.some((item, index) => displayedLayout[index]?.id !== item.id);
    const updated = cleanLayout(next.map((item) => reordered
      ? { id: item.id, size: item.size }
      : { ...item, ...(item.size !== displayedLayout.find((w) => w.id === item.id)?.size ? { w: undefined } : {}) }));
    preferredPositions.current = new Map(updated.map(({ id, x, y }) => [id, { x, y }]));
    setDraft(updated);
  };
  const addWidget = (id) => {
    if (!draft || draft.some((item) => item.id === id) || !WIDGETS[id]) return;
    const size = WIDGETS[id].size;
    const { w, h } = dimensions(id, size);
    const bottom = Math.max(0, ...draft.map((item) => item.y + item.h));
    preferredPositions.current.set(id, { x: 0, y: bottom });
    setDraft([...draft, { id, size, w: mobileGrid ? GRID_COLUMNS : w, h, x: 0, y: bottom }]);
    setDraftIsDefault(false);
    setSelectedWidget(id);
  };
  const restoreDefault = () => {
    const defaults = (mobileGrid ? phoneDefaultLayout() : DEFAULT_LAYOUT).map((item) => ({ ...item }));
    preferredPositions.current = new Map(defaults.map(({ id, x, y }) => [id, { x, y }]));
    setDraft(defaults);
    setDraftIsDefault(true);
    setSelectedWidget(null);
  };
  const cancelEditing = () => { setDraft(null); setCustomizing(false); setSelectedWidget(null); };
  const saveEditing = () => {
    if (!draft) return;
    const saved = draftIsDefault ? DEFAULT_LAYOUT : cleanLayout(draft);
    setLayout(saved);
    setUsesDefault(draftIsDefault);
    if (draftIsDefault) clearLayout(user.id);
    else saveLayout(user.id, saved);
    cancelEditing();
  };
  const [clockMs, setClockMs] = useState(() => Date.now());
  const now = new Date(clockMs);
  const day = todayIndex();
  const cacheKey = `${user.id}:${day}`;
  const [data, setData] = useState(() => dashboardCache.get(cacheKey) || null);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const refresh = () => {
    setRefreshing(true);
    return api.get(`/dashboard?day=${day}`)
      .then((freshData) => {
        dashboardCache.set(cacheKey, freshData);
        setData(freshData);
        setError('');
        return freshData;
      })
      .catch((e) => { setError(e.message); throw e; })
      .finally(() => setRefreshing(false));
  };

  useEffect(() => {
    let active = true;
    let receivedFreshData = false;
    const url = `/dashboard?day=${day}`;
    api.getCached(url).then((cachedData) => {
      if (!active || receivedFreshData || !cachedData || dashboardCache.has(cacheKey)) return;
      dashboardCache.set(cacheKey, cachedData);
      setData(cachedData);
    }).catch(() => {});
    refresh().then(() => { receivedFreshData = true; }).catch(() => {});
    return () => { active = false; };
  }, [cacheKey, day]);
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
  if (!data) return <LoadingSkeleton variant="dashboard" label="Loading dashboard" />;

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

  const shortcutWidgets = {
    notes: ['/notes', 'notes', 'Open your saved notes'],
    pyqs: ['/library', 'library', 'Browse past papers'],
    questions: ['/questions', 'question', 'Ask or explain a problem'],
    courses: ['/courses', 'courses', 'Find subject resources'],
  };
  const widgets = {
    next: (
      <>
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


      </>
    ),
    deadlines: (
      <>
        <section className="card dashboard-deadlines" aria-labelledby="dashboard-deadlines-title">
          <div className="dashboard-section-heading">
          <div><h2 id="dashboard-deadlines-title">Due next</h2><p className="muted small">Assignments and dates coming up.</p></div>
            <Link className="text-link" to="/deadlines">See all <span aria-hidden="true">→</span></Link>
          </div>

          {deadlines.length === 0 ? <p className="empty">Nothing due soon. Enjoy it while it lasts.</p> : deadlines.slice(0, 5).map((d) => {
            const due = dueLabel(d.due_date);
            return <div className="dashboard-deadline-row" key={d.id}>
              <span className={`dashboard-deadline-dot ${due.tone || ''}`} aria-hidden="true" />
              <div className="dashboard-deadline-copy"><strong>{d.title}</strong><span>{d.subject || d.source} · {due.text}</span></div>
            </div>;
          })}
        </section>
      </>
    ),
    actions: (
      <>
      <section className="dashboard-quick-actions" aria-labelledby="quick-actions-title">
        <h2 id="quick-actions-title">Quick actions</h2>
        <div className="dashboard-quick-action-list">
          {[
            { action: 'upload-pyq', to: '/library', icon: 'library', label: 'Upload a PYQ' },
            { action: 'ask-question', to: '/questions', icon: 'question', label: 'Post a question' },
            { action: 'add-deadline', to: '/deadlines', icon: 'deadlines', label: 'Add a deadline' },
          ].map(({ action, to, icon, label }) => (
            <Link key={action} className="dashboard-quick-action" to={to} state={{ quickAction: action }}
              onClick={(event) => { if (!event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) sendQuickAction(action); }}>
              <Icon name={icon} size={18} /> {label}
            </Link>
          ))}
        </div>
      </section>


      </>
    ),
    tools: (
      <>
      <section className="dashboard-tools" aria-labelledby="study-tools-title">
        <div className="dashboard-section-heading dashboard-tools-heading">
          <div><h2 id="study-tools-title">Your study tools</h2><p className="muted small">Notes, past papers and course questions.</p></div>
        </div>
        <div className="dashboard-tool-grid">
          {quickTools.map((tool) => <Link className="dashboard-tool" to={tool.to} key={tool.to}>
            <span className="dashboard-tool-icon"><Icon name={tool.icon} size={19} /></span>
            <span className="dashboard-tool-copy"><strong>{tool.title}</strong><small>{tool.detail}</small></span>
            <span className="dashboard-tool-arrow" aria-hidden="true">↗</span>
          </Link>)}
        </div>
      </section>


      </>
    ),
    schedule: (
      <>
        <section className="card dashboard-schedule" aria-labelledby="dashboard-schedule-title">
          <div className="dashboard-section-heading">
            <div><h2 id="dashboard-schedule-title">Next in your timetable</h2><p className="muted small">Your classes today</p></div>
            <Link className="text-link" to="/timetable">Full timetable <span aria-hidden="true">→</span></Link>
          </div>
          {todaySlots.length === 0 ? <p className="empty">No classes are on today’s timetable.</p> : todaySlots.slice(0, 8).map((c) => <div className="dashboard-class-row" key={`${c.id}-${c.start_time}`}>
            <span className="dashboard-calendar-icon"><Icon name="timetable" size={16} /></span>
            <span className="dashboard-row-time">{timeRange(c.start_time, c.end_time)}</span>
            <span className="dashboard-row-subject"><strong>{c.subject}</strong><small>{c.room || (slots.length ? 'My timetable' : 'Official timetable')}</small></span>
            {c.kind && <span className="dashboard-class-kind">{c.kind}</span>}
          </div>)}
        </section>


      </>
    ),
    campus: (
      <>
        <section className="card dashboard-activity" aria-labelledby="dashboard-activity-title">
          <div className="dashboard-section-heading"><div><h2 id="dashboard-activity-title">Around campus</h2><p className="muted small">Board posts, polls and student support.</p></div></div>
          <Link className="dashboard-activity-link" to="/board"><span className="dashboard-tool-icon"><Icon name="board" size={18} /></span><span><strong>Campus board</strong><small>Posts and student discussions</small></span><span aria-hidden="true">→</span></Link>
          <Link className="dashboard-activity-link" to="/polls"><span className="dashboard-tool-icon"><Icon name="polls" size={18} /></span><span><strong>Polls</strong><small>Share your vote</small></span><span aria-hidden="true">→</span></Link>
          <Link className="dashboard-activity-link" to={user.isAdmin ? '/admin' : '/support'}><span className="dashboard-tool-icon"><Icon name="support" size={18} /></span><span><strong>{user.isAdmin ? 'Student support' : 'Message admin'}</strong><small>Get help or respond to students</small></span><span aria-hidden="true">→</span></Link>
        </section>

      </>
    ),
    summary: <section className="card"><h2>Today’s totals</h2><p>{todaySlots.length} classes · {totalOpenDeadlines} open deadlines</p></section>,
    ...Object.fromEntries(Object.entries(shortcutWidgets).map(([id, [to, icon, detail]]) => [id,
      <Link className="dashboard-tool" to={to}><span className="dashboard-tool-icon"><Icon name={icon} size={19} /></span>
        <span className="dashboard-tool-copy"><strong>{WIDGETS[id].title}</strong><small>{detail}</small></span><span aria-hidden="true">↗</span></Link>
    ])),
  };

  return (
    <div className="dashboard-page" onClick={(event) => {
      if (!customizing) return;
      const target = event.target;
      if (target.closest('[data-dashboard-widget], button, a, input, select, summary, details, .dashboard-edit-popover')) return;
      saveEditing();
    }}>
      {refreshing && <p className="offline-notice" role="status">Showing saved dashboard while the server reconnects…</p>}
      {error && <p className="offline-notice" role="status">Couldn’t refresh. Showing the saved dashboard.</p>}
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

      {!mobileGrid && <div className="dashboard-customize-bar">
        <button type="button" className="ghost" aria-expanded={customizing} onClick={() => customizing ? cancelEditing() : beginEditing()}>{customizing ? 'Close editor' : 'Customize dashboard'}</button>
      </div>}
      {!mobileGrid && customizing && <aside className="dashboard-edit-popover" aria-label="Dashboard editor">
        <div className="widget-edit-banner" role="status">
          <div className="dashboard-edit-intro"><strong>Editing dashboard</strong><p className="muted small">Drag to move · Select a widget to resize</p></div>
          <div className="dashboard-edit-actions">
            <button type="button" className="ghost dashboard-edit-reset" onClick={restoreDefault}>Reset</button>
            <button type="button" className="ghost dashboard-edit-cancel" onClick={cancelEditing}>Cancel</button>
            <button type="button" className="btn dashboard-edit-save" onClick={saveEditing}>Save</button>
          </div>
        </div>
        <details className="widget-edit-options"><summary>Add or arrange widgets</summary>
          <DashboardEditor layout={displayedLayout} onChange={changeList} onAdd={addWidget} onReset={restoreDefault} onSave={saveEditing} onCancel={cancelEditing} />
        </details>
      </aside>}

      {error && <p className="muted small" role="status">Couldn’t refresh the dashboard. Showing the last loaded data.</p>}

      {mobileGrid ? <>
        <div className="dashboard-overview-grid">{widgets.next}{widgets.deadlines}</div>
        {widgets.actions}{widgets.tools}
        <div className="dashboard-lower-grid">{widgets.schedule}{widgets.campus}</div>
      </> : <div className="dashboard-widget-grid free-widget-grid" onClick={(event) => {
        if (customizing && event.target === event.currentTarget) { event.stopPropagation(); saveEditing(); }
      }}>
        {displayedLayout.map((item) => <WidgetGesture key={item.id} item={item} editing={customizing}
          hasWidgetBelow={displayedLayout.some((other) => other.id !== item.id && other.y === item.y + item.h && item.x < other.x + other.w && item.x + item.w > other.x)}
          selected={selectedWidget === item.id}
          onSelect={() => setSelectedWidget(item.id)}
          onEdit={() => beginEditing(item.id)}
          onGestureStart={beginGesture} onGestureEnd={endGesture}
          onChange={changeWidget}
          onRemove={(id) => { setDraftIsDefault(false); setDraft((current) => current?.filter((w) => w.id !== id)); }}>
          {widgets[item.id]}
        </WidgetGesture>)}
        {displayedLayout.length === 0 && <p className="muted">No widgets selected. Customize your dashboard to add some.</p>}
      </div>}
    </div>
  );
}
