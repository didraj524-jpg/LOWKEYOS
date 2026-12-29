import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { GRID_COLUMNS, GRID_ROW, MAX_GRID_ROWS, WIDGETS } from '../dashboardLayout.js';

const densityFor = (item) => item.h <= 10 || item.w <= 4 ? 'compact' : item.h >= 26 && item.w >= 7 ? 'expanded' : 'regular';

// Measure at the proposed width so a resize cannot slice through wrapped text.
function minimumHeight(root, width, item) {
  const grid = root?.parentElement;
  const content = root?.querySelector('.widget-content');
  if (!grid || !content) return 3;
  const measure = document.createElement('div');
  measure.className = 'dashboard-widget widget-measure';
  measure.dataset.dashboardWidget = item.id;
  measure.dataset.density = densityFor(item);
  measure.style.width = `${width}px`;
  measure.setAttribute('aria-hidden', 'true');
  measure.appendChild(content.cloneNode(true));
  grid.appendChild(measure);
  const height = Math.ceil(measure.getBoundingClientRect().height / GRID_ROW);
  measure.remove();
  return Math.max(3, Math.min(MAX_GRID_ROWS, height));
}

export default function WidgetGesture({ item, editing, onEdit, onChange, onRemove, selected, onSelect, onGestureStart, onGestureEnd, hasWidgetBelow, children }) {
  const root = useRef(null);
  const gesture = useRef(null);
  const timer = useRef(null);
  const suppressClick = useRef(false);
  const frame = useRef(0);
  const pending = useRef(null);
  const previousRect = useRef(null);
  const positionAnimation = useRef(null);
  const dropRect = useRef(null);
  const lastPatch = useRef('');
  const heightCache = useRef(new Map());
  const [resizing, setResizing] = useState(false);
  const [dragOffset, setDragOffset] = useState(null);
  const [active, setActive] = useState(false);
  const [invalid, setInvalid] = useState(false);
  useEffect(() => {
    const node = root.current;
    const preventDragScroll = (event) => {
      if (gesture.current?.live && event.cancelable) event.preventDefault();
    };
    node?.addEventListener('touchmove', preventDragScroll, { passive: false });
    return () => { clearTimeout(timer.current); cancelAnimationFrame(frame.current); positionAnimation.current?.cancel(); node?.removeEventListener('touchmove', preventDragScroll); };
  }, []);
  useLayoutEffect(() => {
    const node = root.current;
    if (!node) return;
    // Layout offsets exclude in-flight animation transforms.
    const rect = { left: node.offsetLeft, top: node.offsetTop, width: node.offsetWidth, height: node.offsetHeight };
    const previous = previousRect.current;
    const moved = previous && (previous.left !== rect.left || previous.top !== rect.top);
    const drop = !active ? dropRect.current : null;
    if (drop) dropRect.current = null;
    const animate = editing && !active && node.animate && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (drop && animate) {
      positionAnimation.current?.cancel();
      const target = node.getBoundingClientRect();
      const dx = drop.left - target.left, dy = drop.top - target.top;
      if (dx || dy) positionAnimation.current = node.animate(
        [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'translate(0, 0)' }],
        { duration: 220, easing: 'cubic-bezier(.22,1,.36,1)' });
    } else if (moved && animate) {
      // Start from the current visual position when an earlier animation is
      // interrupted. Animate translation only so text never stretches.
      const visual = node.getBoundingClientRect();
      positionAnimation.current?.cancel();
      const target = node.getBoundingClientRect();
      const dx = visual.left - target.left, dy = visual.top - target.top;
      if (dx || dy) positionAnimation.current = node.animate(
        [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'translate(0, 0)' }],
        { duration: 260, easing: 'cubic-bezier(.22,1,.36,1)' });
    } else if (active || !editing) {
      positionAnimation.current?.cancel();
    }
    previousRect.current = rect;
  }, [item.x, item.y, item.w, item.h, editing, active, resizing]);
  const finish = (event) => {
    if (event?.pointerId !== undefined && gesture.current && event.pointerId !== gesture.current.pointer) return;
    if (pending.current) { processMove(pending.current); pending.current = null; }
    cancelAnimationFrame(frame.current);
    frame.current = 0;
    lastPatch.current = '';
    if (gesture.current?.live && gesture.current.mode === 'move' && root.current) {
      dropRect.current = root.current.getBoundingClientRect();
    }
    if (gesture.current?.live) onGestureEnd();
    clearTimeout(timer.current);
    gesture.current = null;
    setActive(false);
    setResizing(false);
    heightCache.current.clear();
    setDragOffset(null);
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
    const element = root.current;
    positionAnimation.current?.cancel();
    dropRect.current = null;
    const g = {
      x: event.clientX, y: event.clientY, pointer: event.pointerId, mode,
      original: { ...item }, live: editing,
      unitX: (grid.getBoundingClientRect().width + gapX) / GRID_COLUMNS,
      unitY: GRID_ROW + gapY,
      gapX,
      gridRect: grid.getBoundingClientRect(),
      col: 0, row: 0,
    };
    gesture.current = g;
    const activate = () => {
      if (gesture.current !== g) return;
      try { element.setPointerCapture(g.pointer); } catch { finish(); return; }
      g.live = true;
      onGestureStart();
      suppressClick.current = true;
      setActive(true);
      setResizing(mode !== 'move');
      onSelect();
      if (!editing) onEdit();
    };
    // In edit mode the entire card is a drag surface on touch and mouse.
    if (editing) activate();
    else timer.current = setTimeout(activate, 500);
  };
  const processMove = (event) => {
    const g = gesture.current;
    if (!g || event.pointerId !== g.pointer) return;
    const dx = event.clientX - g.x;
    const dy = event.clientY - g.y;
    if (!g.live) {
      if (Math.hypot(dx, dy) > 10) finish();
      return;
    }
    // Require a little extra travel before reversing a snap at a boundary.
    const snap = (value, unit, current) => {
      const position = value / unit;
      if (position > current + .62 || position < current - .62) return Math.round(position);
      return current;
    };
    const col = g.col = snap(dx, g.unitX, g.col);
    const row = g.row = snap(dy, g.unitY, g.row);
    const o = g.original;
    let next;
    if (g.mode === 'move') {
      next = { x: Math.max(0, Math.min(GRID_COLUMNS - o.w, o.x + col)), y: Math.max(0, o.y + row) };
    } else if (g.mode === 'left') {
      const x = Math.max(0, Math.min(o.x + o.w - 2, o.x + col));
      next = { x, w: o.x + o.w - x };
    } else if (g.mode === 'top') {
      const y = Math.max(0, Math.min(o.y + o.h - 3, o.y + row));
      next = { y, h: o.y + o.h - y };
    } else {
      next = {
        w: g.mode === 'bottom' ? o.w : Math.max(2, Math.min(GRID_COLUMNS - o.x, o.w + col)),
        h: g.mode === 'right' ? o.h : Math.max(3, Math.min(MAX_GRID_ROWS, o.h + row)),
      };
    }
    if (g.mode !== 'move') {
      const proposed = { ...o, ...next };
      const width = proposed.w * g.unitX - g.gapX;
      const key = `${proposed.w}:${densityFor(proposed)}`;
      if (!heightCache.current.has(key)) heightCache.current.set(key, minimumHeight(root.current, width, proposed));
      const minHeight = heightCache.current.get(key);
      if (proposed.h < minHeight) {
        next.h = minHeight;
        if (g.mode === 'top') next.y = Math.max(0, o.y + o.h - minHeight);
      }
    }
    const signature = JSON.stringify(next);
    if (signature === lastPatch.current && g.mode !== 'move') return;
    lastPatch.current = signature;
    const gridRect = g.mode === 'move' ? root.current?.parentElement?.getBoundingClientRect() || g.gridRect : null;
    const pointer = gridRect ? {
      x: (event.clientX - gridRect.left) / g.unitX,
      y: (event.clientY - gridRect.top) / g.unitY,
    } : null;
    const accepted = onChange(item.id, next, g.mode, pointer);
    if (g.mode === 'move') {
      const position = accepted && typeof accepted === 'object' ? accepted : next;
      setDragOffset({ x: dx - (position.x - o.x) * g.unitX, y: dy - (position.y - o.y) * g.unitY });
    }
    setInvalid(accepted === false);
  };
  const move = (event) => {
    if (!gesture.current || event.pointerId !== gesture.current.pointer) return;
    pending.current = { pointerId: event.pointerId, clientX: event.clientX, clientY: event.clientY };
    if (!frame.current) frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      if (pending.current) processMove(pending.current);
      pending.current = null;
    });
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
      data-density={densityFor(item)}
      style={{ gridColumn: `${item.x + 1} / span ${item.w}`, gridRow: `${item.y + 1} / span ${item.h}`,
        paddingBottom: hasWidgetBelow ? '24px' : '0px',
        ...(active && dragOffset ? { translate: `${dragOffset.x}px ${dragOffset.y}px` } : {}) }}
      className={`dashboard-widget ${editing ? 'widget-editing' : ''} ${editing && selected ? 'widget-selected' : ''} ${active ? 'widget-active' : ''} ${resizing ? 'widget-resizing' : ''} ${invalid ? 'widget-invalid' : ''}`}
      {...handlers('move')}
      onDragStart={(event) => event.preventDefault()}
      onContextMenu={(event) => { if (editing || gesture.current) event.preventDefault(); }}
      onClickCapture={(event) => {
        if (event.target.closest('.widget-edit-tools, .widget-resize-handle')) return;
        if (editing) onSelect();
        if (editing || suppressClick.current || gesture.current?.live) {
          suppressClick.current = false;
          event.preventDefault(); event.stopPropagation();
        }
      }}>
      <div className="widget-content"><div className="widget-natural-content">{children}</div></div>
      {editing && selected && <>
        <div className="widget-edit-tools" onPointerDown={(event) => event.stopPropagation()}>
          <span>{WIDGETS[item.id].title}</span>
          <button type="button" aria-label={'Remove ' + WIDGETS[item.id].title} onClick={(event) => { event.stopPropagation(); onRemove(item.id); }}>×</button>
        </div>
        {['left', 'right', 'top', 'bottom'].map((mode) => <button key={mode} type="button"
          className={`widget-resize-handle widget-resize-${mode}`} aria-label={`Resize ${WIDGETS[item.id].title} ${mode}`}
          onPointerDown={(event) => { event.stopPropagation(); start(event, mode); }}
          onClick={(event) => {
            event.stopPropagation();
            if (event.detail === 0) onChange(item.id, mode === 'top' || mode === 'bottom' ? { h: Math.min(MAX_GRID_ROWS, item.h + 1) } : { w: Math.min(GRID_COLUMNS - item.x, item.w + 1) });
          }}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d={mode === 'left' || mode === 'right' ? 'M12 6v12' : mode === 'top' || mode === 'bottom' ? 'M6 12h12' : 'M5 19 19 5M12 19l7-7'} fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" /></svg>
        </button>)}
      </>}
    </div>
  );
}
