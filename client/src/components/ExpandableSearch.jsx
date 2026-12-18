import { useEffect, useRef, useState } from 'react';

export default function ExpandableSearch({ value, onChange, placeholder, label, className = '' }) {
  const [open, setOpen] = useState(Boolean(value));
  const inputRef = useRef(null);

  useEffect(() => {
    if (value) setOpen(true);
  }, [value]);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  const close = () => {
    if (value) onChange('');
    setOpen(false);
  };

  return (
    <div className={`expandable-search${open ? ' is-open' : ''}${className ? ` ${className}` : ''}`}>
      {!open ? (
        <button className="expandable-search-icon" type="button" aria-label={label} onClick={() => setOpen(true)}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.8" /><path d="m16 16 4.5 4.5" /></svg>
        </button>
      ) : (
        <>
          <svg className="expandable-search-leading-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.8" /><path d="m16 16 4.5 4.5" /></svg>
          <input
            ref={inputRef}
            className="expandable-search-input"
            type="search"
            aria-label={label}
            placeholder={placeholder}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Escape') close(); }}
          />
          <button className="expandable-search-close" type="button" aria-label="Clear search and close" onClick={close}>×</button>
        </>
      )}
    </div>
  );
}
