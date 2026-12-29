import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { WIDGETS } from '../dashboardLayout.js';
import Icon from './Icon.jsx';

export default function DashboardEditor({ layout, onChange, onAdd }) {
  const [dragging, setDragging] = useState(null);
  const [adding, setAdding] = useState(false);
  const [search, setSearch] = useState('');
  const list = useRef(null);
  const drag = useRef(null);
  const positions = useRef(new Map());
  useLayoutEffect(() => {
    if (!list.current) return;
    const next = new Map();
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    list.current.querySelectorAll('[data-widget-id]').forEach((row) => {
      const id = row.dataset.widgetId;
      const top = row.offsetTop;
      const previous = positions.current.get(id);
      next.set(id, top);
      if (!reduceMotion && previous !== undefined && previous !== top && id !== drag.current && row.animate) {
        row.getAnimations().forEach((animation) => animation.cancel());
        row.animate([{ transform: `translateY(${previous - top}px)` }, { transform: 'translateY(0)' }],
          { duration: 190, easing: 'cubic-bezier(.2,.8,.2,1)' });
      }
    });
    positions.current = next;
  }, [layout]);
  const moveTo = (id, target) => {
    const index = layout.findIndex((item) => item.id === id);
    if (index < 0 || target < 0 || target >= layout.length || index === target) return;
    const next = [...layout];
    next.splice(target, 0, next.splice(index, 1)[0]);
    onChange(next);
  };
  const startDrag = (event, id) => {
    if (event.button !== 0) return;
    event.preventDefault();
    drag.current = { id, pointer: event.pointerId };
    setDragging(id);
  };
  const moveDrag = (event) => {
    if (!drag.current || event.pointerId !== drag.current.pointer || !list.current) return;
    const rows = [...list.current.querySelectorAll('[data-widget-id]')];
    const target = rows.findIndex((row) => {
      const rect = row.getBoundingClientRect();
      return event.clientY >= rect.top && event.clientY <= rect.bottom;
    });
    if (target >= 0) moveTo(drag.current.id, target);
    const height = window.innerHeight;
    if (event.clientY < 70) window.scrollBy(0, -12);
    else if (event.clientY > height - 70) window.scrollBy(0, 12);
  };
  const stopDrag = () => { drag.current = null; setDragging(null); };
  const handlers = useRef({ moveDrag, stopDrag });
  handlers.current = { moveDrag, stopDrag };
  useEffect(() => {
    if (!dragging) return;
    const move = (event) => handlers.current.moveDrag(event);
    const stop = (event) => {
      if (event.pointerId === drag.current?.pointer) handlers.current.stopDrag();
    };
    const blur = () => handlers.current.stopDrag();
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
      window.removeEventListener('blur', blur);
    };
  }, [dragging]);
  const descriptions = {
    notes: 'Preview the last notes saved on this device.',
    pyqs: 'See new papers and preview a file here.',
    questions: 'Read the newest question and reply here.',
    courses: 'Keep your subject folders close by.',
    syllabus: 'See recent Midterm and Endterm changes.',
    polls: 'Vote in the latest open campus poll.',
    summary: 'Keep today’s class and deadline totals in view.',
  };
  const available = Object.keys(WIDGETS).filter((id) => !layout.some((item) => item.id === id)
    && `${WIDGETS[id].title} ${descriptions[id] || ''}`.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()));
  const iconFor = (id) => id === 'syllabus' ? 'syllabus' : id === 'polls' ? 'polls' : id === 'courses' ? 'courses' : id === 'questions' ? 'question' : id === 'notes' || id === 'pyqs' ? 'library' : 'dashboard';
  return (
    <section className="dashboard-editor" aria-label="Customize dashboard">
      <header className="dashboard-editor-header"><div><h3>Dashboard widgets</h3><p className="dashboard-editor-hint">Drag to reorder. Add the useful views you want to keep close.</p></div><span className="dashboard-editor-total">{layout.length} selected</span></header>
      <div className="dashboard-editor-list" ref={list}>
        {layout.map(({ id }, index) => (
          <div className={`dashboard-editor-row ${dragging === id ? 'is-dragging' : ''}`} data-widget-id={id} key={id}>
            <button type="button" className="dashboard-drag-handle" aria-label={`Reorder ${WIDGETS[id].title}. Use up and down arrow keys.`}
              onPointerDown={(event) => startDrag(event, id)}
              onKeyDown={(event) => {
                if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                  event.preventDefault(); moveTo(id, index + (event.key === 'ArrowUp' ? -1 : 1));
                }
              }}>⠿</button>
            <span className={`dashboard-editor-icon tone-${id}`}><Icon name={['next', 'schedule'].includes(id) ? 'timetable' : id === 'deadlines' ? 'deadlines' : id === 'questions' ? 'question' : ['pyqs', 'notes'].includes(id) ? 'library' : id === 'syllabus' ? 'syllabus' : id === 'polls' ? 'polls' : id === 'campus' ? 'board' : id === 'courses' ? 'courses' : 'dashboard'} size={18} /></span>
            <strong className="dashboard-editor-name">{WIDGETS[id].title}</strong>
            <div className="dashboard-editor-controls">
              <button className="ghost" type="button" disabled={index === 0} aria-label={'Move ' + WIDGETS[id].title + ' up'} onClick={() => moveTo(id, index - 1)}>↑</button>
              <button className="ghost" type="button" disabled={index === layout.length - 1} aria-label={'Move ' + WIDGETS[id].title + ' down'} onClick={() => moveTo(id, index + 1)}>↓</button>
              <button className="ghost" type="button" aria-label={'Remove ' + WIDGETS[id].title} onClick={() => onChange(layout.filter((item) => item.id !== id))}>−</button>
            </div>
          </div>
        ))}
      </div>
      {available.length > 0 && <div className="dashboard-editor-add">
        <button className="dashboard-add-widget-trigger" type="button" aria-expanded={adding} onClick={() => setAdding(!adding)}>
          <span className="dashboard-add-trigger-symbol" aria-hidden="true">＋</span><span className="dashboard-add-trigger-copy"><strong>Add widgets</strong><small>Pick a widget that gives you something to do or check.</small></span><span className="dashboard-add-trigger-count">{available.length} available</span><span className={`dashboard-add-trigger-chevron ${adding ? 'is-open' : ''}`} aria-hidden="true">⌄</span>
        </button>
        {adding && <div className="dashboard-add-widget-panel">
          <label className="dashboard-add-search"><Icon name="search" size={17} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Find a widget" aria-label="Find a dashboard widget" /><span>{available.length}</span></label>
          {available.length ? <div className="dashboard-add-widget-grid">{available.map((id) => <article className="dashboard-add-widget-card" key={id}>
            <span className="dashboard-editor-icon"><Icon name={iconFor(id)} size={18} /></span>
            <span className="dashboard-add-widget-copy"><strong>{WIDGETS[id].title}</strong><small>{descriptions[id] || 'Keep a useful overview in your dashboard.'}</small></span>
            <button className="dashboard-add-widget-button" type="button" onClick={() => onAdd(id)}><span aria-hidden="true">+</span> Add</button>
          </article>)}</div> : <p className="dashboard-editor-no-results">No widgets match that search.</p>}
        </div>}
      </div>}
    </section>
  );
}
