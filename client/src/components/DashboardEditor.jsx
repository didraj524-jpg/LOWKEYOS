import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { SIZES, WIDGETS } from '../dashboardLayout.js';
import Icon from './Icon.jsx';

export default function DashboardEditor({ layout, onChange, onAdd, onReset, onSave, onCancel }) {
  const [dragging, setDragging] = useState(null);
  const [adding, setAdding] = useState(false);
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
  const resize = (id, size) => onChange(layout.map((item) => item.id === id ? { ...item, size } : item));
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
  const available = Object.keys(WIDGETS).filter((id) => !layout.some((item) => item.id === id));
  return (
    <section className="dashboard-editor card" aria-label="Customize dashboard">
      <div className="dashboard-editor-heading">
        <div><h2>Customize dashboard</h2><p className="muted small">Drag the handles to arrange widgets. Changes are previewed below.</p></div>
      </div>
      <div className="dashboard-editor-list" ref={list}>
        {layout.map(({ id, size }, index) => (
          <div className={`dashboard-editor-row ${dragging === id ? 'is-dragging' : ''}`} data-widget-id={id} key={id}>
            <button type="button" className="dashboard-drag-handle" aria-label={`Reorder ${WIDGETS[id].title}. Use up and down arrow keys.`}
              onPointerDown={(event) => startDrag(event, id)}
              onKeyDown={(event) => {
                if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                  event.preventDefault(); moveTo(id, index + (event.key === 'ArrowUp' ? -1 : 1));
                }
              }}>⠿</button>
            <span className="dashboard-editor-name"><Icon name={id === 'next' || id === 'schedule' ? 'timetable' : id === 'deadlines' ? 'deadlines' : id === 'questions' ? 'question' : 'dashboard'} size={19} /><strong>{WIDGETS[id].title}</strong></span>
            <label className="dashboard-editor-size"><span className="visually-hidden">Size of {WIDGETS[id].title}</span>
              <select className="in" value={size} onChange={(event) => resize(id, event.target.value)}>
                {SIZES.map((s) => <option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}</option>)}
              </select>
            </label>
            <div className="dashboard-editor-controls">
              <button className="ghost" type="button" disabled={index === 0} aria-label={'Move ' + WIDGETS[id].title + ' up'} onClick={() => moveTo(id, index - 1)}>↑</button>
              <button className="ghost" type="button" disabled={index === layout.length - 1} aria-label={'Move ' + WIDGETS[id].title + ' down'} onClick={() => moveTo(id, index + 1)}>↓</button>
              <button className="ghost" type="button" aria-label={'Remove ' + WIDGETS[id].title} onClick={() => onChange(layout.filter((item) => item.id !== id))}>−</button>
            </div>
          </div>
        ))}
      </div>
      {available.length > 0 && <div className="dashboard-editor-add">
        <button className="ghost" type="button" aria-expanded={adding} onClick={() => setAdding(!adding)}>+ Add a widget</button>
        {adding && <div className="dashboard-quick-action-list">{available.map((id) => <button className="ghost" type="button" key={id}
          onClick={() => onAdd(id)}>+ {WIDGETS[id].title}</button>)}</div>}
      </div>}
      <div className="dashboard-editor-footer">
        <button className="ghost" type="button" onClick={onReset}>Reset</button>
        <span className="dashboard-editor-spacer" />
        <button className="ghost" type="button" onClick={onCancel}>Cancel</button>
        <button className="btn" type="button" onClick={onSave}>Save layout</button>
      </div>
    </section>
  );
}
