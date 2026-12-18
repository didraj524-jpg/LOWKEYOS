import { useCallback, useLayoutEffect, useRef, useState } from 'react';

export default function GlideTabs({ label, items, value, onChange, className = '' }) {
  const groupRef = useRef(null);
  const itemRefs = useRef(new Map());
  const [indicator, setIndicator] = useState(null);

  const updateIndicator = useCallback(() => {
    const group = groupRef.current;
    const active = itemRefs.current.get(value);
    if (!group || !active) return;
    const groupRect = group.getBoundingClientRect();
    const activeRect = active.getBoundingClientRect();
    setIndicator({
      x: activeRect.left - groupRect.left + group.scrollLeft,
      y: activeRect.top - groupRect.top + group.scrollTop,
      width: activeRect.width,
      height: activeRect.height,
    });
  }, [value]);

  useLayoutEffect(() => {
    updateIndicator();
    const group = groupRef.current;
    if (!group) return undefined;
    const observer = new ResizeObserver(updateIndicator);
    observer.observe(group);
    itemRefs.current.forEach((element) => observer.observe(element));
    window.addEventListener('resize', updateIndicator);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', updateIndicator);
    };
  }, [items, updateIndicator]);

  return (
    <div ref={groupRef} className={`chips glide-tabs ${className}`} role="tablist" aria-label={label}>
      <span className={`glide-tabs-indicator${indicator ? ' is-positioned' : ''}`} aria-hidden="true"
        style={indicator ? { width: indicator.width, height: indicator.height, transform: `translate3d(${indicator.x}px, ${indicator.y}px, 0)` } : undefined} />
      {items.map((item) => (
        <button key={item.value} ref={(element) => {
          if (element) itemRefs.current.set(item.value, element);
          else itemRefs.current.delete(item.value);
        }} type="button" role="tab" aria-selected={value === item.value}
          className={`chip${value === item.value ? ' on' : ''}`} onClick={() => onChange(item.value)}>
          {item.label}
        </button>
      ))}
    </div>
  );
}
