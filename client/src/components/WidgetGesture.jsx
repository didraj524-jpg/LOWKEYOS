import { useEffect, useRef, useState } from 'react';
import { SIZES, WIDGETS } from '../dashboardLayout.js';

export default function WidgetGesture({ item, editing, onEdit, onMove, onResize, onRemove, children }) {
  const root = useRef(null);
  const gesture = useRef(null);
  const timer = useRef(null);
  const [active, setActive] = useState(false);
  useEffect(() => {
    const node = root.current;
    const preventDragScroll = (event) => {
      if (gesture.current?.live && event.cancelable) event.preventDefault();
    };
    node?.addEventListener('touchmove', preventDragScroll, { passive: false });
    return () => {
      clearTimeout(timer.current);
      node?.removeEventListener('touchmove', preventDragScroll);
    };
  }, []);
  const finish = () => {
    clearTimeout(timer.current);
    gesture.current = null;
    setActive(false);
  };
  const start = (event, mode) => {
    if (event.button !== 0 || (!editing && mode === 'resize')) return;
    const element = event.currentTarget;
    const g = { x: event.clientX, y: event.clientY, pointer: event.pointerId, mode, size: item.size, live: editing };
    gesture.current = g;
    if (editing) {
      element.setPointerCapture(event.pointerId);
      setActive(true);
    } else {
      timer.current = setTimeout(() => {
        if (gesture.current !== g) return;
        g.live = true;
        try { element.setPointerCapture(g.pointer); } catch { finish(); return; }
        onEdit();
        setActive(true);
      }, 500);
    }
  };
  const move = (event) => {
    const g = gesture.current;
    if (!g || event.pointerId !== g.pointer) return;
    const dx = event.clientX - g.x;
    const dy = event.clientY - g.y;
    if (!g.live) {
      if (Math.hypot(dx, dy) > 10) finish();
      return;
    }
    if (g.mode === 'resize') {
      const delta = Math.trunc((dx + dy) / 65);
      const size = SIZES[Math.max(0, Math.min(SIZES.length - 1, SIZES.indexOf(g.size) + delta))];
      if (size !== item.size) onResize(item.id, size);
      return;
    }
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-dashboard-widget]');
    if (target && target.dataset.dashboardWidget !== item.id) onMove(item.id, target.dataset.dashboardWidget);
    if (event.clientY < 75) window.scrollBy(0, -12);
    else if (event.clientY > window.innerHeight - 75) window.scrollBy(0, 12);
  };
  const handlers = (mode) => ({
    onPointerDown: (event) => start(event, mode),
    onPointerMove: move,
    onPointerUp: finish,
    onPointerCancel: finish,
    onLostPointerCapture: finish,
  });
  return (
    <div ref={root} data-dashboard-widget={item.id}
      className={`dashboard-widget dashboard-widget-${item.size} ${editing ? 'widget-editing' : ''} ${active ? 'widget-active' : ''}`}
      {...handlers('move')}
      onContextMenu={(event) => { if (editing || gesture.current) event.preventDefault(); }}
      onClickCapture={(event) => {
        if (event.target.closest('.widget-edit-tools, .widget-resize-handle')) return;
        if (editing || gesture.current?.live) { event.preventDefault(); event.stopPropagation(); }
      }}>
      {children}
      {editing && <>
        <div className="widget-edit-tools" onPointerDown={(event) => event.stopPropagation()}>
          <span>{WIDGETS[item.id].title}</span>
          <button type="button" aria-label={'Remove ' + WIDGETS[item.id].title} onClick={(event) => { event.stopPropagation(); onRemove(item.id); }}>×</button>
        </div>
        <button type="button" className="widget-resize-handle" aria-label={'Resize ' + WIDGETS[item.id].title}
          {...handlers('resize')} onPointerDown={(event) => { event.stopPropagation(); start(event, 'resize'); }}
          onClick={(event) => { event.stopPropagation(); if (event.detail === 0) onResize(item.id, SIZES[(SIZES.indexOf(item.size) + 1) % SIZES.length]); }}>◢</button>
      </>}
    </div>
  );
}
