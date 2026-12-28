import { useEffect, useRef } from 'react';

export default function WidgetLongPress({ onEdit, children }) {
  const press = useRef(null);
  const held = useRef(false);
  const clear = () => { clearTimeout(press.current?.timer); press.current = null; };
  useEffect(() => clear, []);
  return <div className="legacy-widget-trigger"
    onPointerDown={(event) => {
      if (event.pointerType !== 'mouse' || event.button !== 0) return;
      clear();
      held.current = false;
      const current = { x: event.clientX, y: event.clientY };
      current.timer = setTimeout(() => {
        held.current = true;
        onEdit();
        clear();
      }, 500);
      press.current = current;
    }}
    onPointerMove={(event) => {
      const current = press.current;
      if (current && Math.hypot(event.clientX - current.x, event.clientY - current.y) > 8) clear();
    }}
    onPointerUp={clear} onPointerLeave={clear} onPointerCancel={clear}
    onDragStart={(event) => event.preventDefault()}
    onClickCapture={(event) => {
      if (held.current) { held.current = false; event.preventDefault(); event.stopPropagation(); }
    }}>
    {children}
  </div>;
}
