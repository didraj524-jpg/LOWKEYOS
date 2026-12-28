import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { GRID_COLUMNS, GRID_ROW, WIDGETS } from '../dashboardLayout.js';

export default function WidgetGesture({ item, editing, onEdit, onChange, onRemove, onMeasure, children }) {
  const root = useRef(null);
  const content = useRef(null);
  const previousRect = useRef(null);
  const [selected, setSelected] = useState(false);
  const gesture = useRef(null);
  const timer = useRef(null);
  const suppressClick = useRef(false);
  const [active, setActive] = useState(false);
  const [invalid, setInvalid] = useState(false);
  useLayoutEffect(() => {
    const node = root.current;
    if (!node) return;
    const rect = node.getBoundingClientRect();
    const previous = previousRect.current;
    if (previous && !active && !window.matchMedia('(prefers-reduced-motion: reduce)').matches && node.animate) {
      const dx = previous.left - rect.left;
      const dy = previous.top - rect.top;
      if (dx || dy) node.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'translate(0, 0)' }],
        { duration: 240, easing: 'cubic-bezier(.2,.8,.2,1)' });
    }
    previousRect.current = rect;
  }, [item.x, item.y, item.w, item.h, active]);
  useEffect(() => {
    const node = root.current;
    const preventDragScroll = (event) => {
      if (gesture.current?.live && event.cancelable) event.preventDefault();
    };
    node?.addEventListener('touchmove', preventDragScroll, { passive: false });
    return () => { clearTimeout(timer.current); node?.removeEventListener('touchmove', preventDragScroll); };
  }, []);
  useEffect(() => {
    const node = content.current;
    if (!node || !window.ResizeObserver) return undefined;
    const measure = () => onMeasure(item.id, Math.max(3, Math.ceil((node.scrollHeight + 8) / GRID_ROW)));
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    measure();
    return () => observer.disconnect();
  }, [item.id, onMeasure]);
  useEffect(() => { if (!editing) setSelected(false); }, [editing]);
  const finish = () => {
    clearTimeout(timer.current);
    gesture.current = null;
    setActive(false);
    setInvalid(false);
  };
  const start = (event, mode) => {
    if (event.button !== 0 || (!editing && mode !== 'move')) return;
    const grid = root.current?.parentElement;
    if (!grid) return;
    const style = getComputedStyle(grid);
    const gapX = parseFloat(style.columnGap) || 0;
    const gapY = parseFloat(style.rowGap) || 0;
    suppressClick.current = false;
    const element = event.currentTarget;
    const g = {
      x: event.clientX, y: event.clientY, pointer: event.pointerId, mode,
      original: { ...item }, live: editing,
      unitX: (grid.getBoundingClientRect().width + gapX) / GRID_COLUMNS,
      unitY: GRID_ROW + gapY,
    };
    gesture.current = g;
    const activate = () => {
      if (gesture.current !== g) return;
      try { element.setPointerCapture(g.pointer); } catch { finish(); return; }
      g.live = true;
      suppressClick.current = true;
      setActive(true);
      setSelected(true);
      if (!editing) onEdit();
    };
    if (editing && mode !== 'move') activate();
    else if (editing && event.currentTarget.classList.contains('widget-drag-handle')) activate();
    else if (editing) { gesture.current = null; }
    else timer.current = setTimeout(activate, 500);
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
    const col = Math.round(dx / g.unitX);
    const row = Math.round(dy / g.unitY);
    const o = g.original;
    let next;
    if (g.mode === 'move') {
      next = { x: Math.max(0, Math.min(GRID_COLUMNS - o.w, o.x + col)), y: Math.max(0, o.y + row) };
    } else {
      next = {
        w: g.mode === 'height' ? o.w : Math.max(2, Math.min(GRID_COLUMNS - o.x, o.w + col)),
        h: g.mode === 'width' ? o.h : Math.max(3, Math.min(80, o.h + row)),
      };
    }
    const accepted = onChange(item.id, next);
    setInvalid(accepted === false);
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
      style={{ gridColumn: `${item.x + 1} / span ${item.w}`, gridRow: `${item.y + 1} / span ${item.h}` }}
      className={`dashboard-widget ${editing ? 'widget-editing' : ''} ${selected ? 'widget-selected' : ''} ${active ? 'widget-active' : ''} ${invalid ? 'widget-invalid' : ''}`}
      {...handlers('move')}
      onContextMenu={(event) => { if (editing || gesture.current) event.preventDefault(); }}
      onClickCapture={(event) => {
        if (event.target.closest('.widget-edit-tools, .widget-resize-handle')) return;
        if (editing) setSelected(true);
        if (editing || suppressClick.current || gesture.current?.live) {
          suppressClick.current = false;
          event.preventDefault(); event.stopPropagation();
        }
      }}>
      <div className="widget-content"><div className="widget-natural-content" ref={content}>{children}</div></div>
      {editing && selected && <>
        <div className="widget-edit-tools" onPointerDown={(event) => event.stopPropagation()}>
          <button type="button" className="widget-drag-handle" aria-label={'Move ' + WIDGETS[item.id].title}
            {...handlers('move')} onPointerDown={(event) => { event.stopPropagation(); start(event, 'move'); }}>⠿</button>
          <span>{WIDGETS[item.id].title}</span>
          <button type="button" aria-label={'Remove ' + WIDGETS[item.id].title} onClick={(event) => { event.stopPropagation(); onRemove(item.id); }}>×</button>
        </div>
        {['width', 'height', 'corner'].map((mode) => <button key={mode} type="button"
          className={`widget-resize-handle widget-resize-${mode}`} aria-label={`Resize ${WIDGETS[item.id].title} ${mode}`}
          {...handlers(mode)} onPointerDown={(event) => { event.stopPropagation(); start(event, mode); }}
          onClick={(event) => {
            event.stopPropagation();
            if (event.detail === 0) onChange(item.id, mode === 'height' ? { h: Math.min(80, item.h + 1) } : { w: Math.min(GRID_COLUMNS - item.x, item.w + 1) });
          }} />)}
      </>}
    </div>
  );
}
