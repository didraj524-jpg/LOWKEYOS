import { useEffect, useRef, useState } from 'react';
import { rankSmartMatches, smartSearchScore } from '../search.js';

export default function ExpandableSearch({ value, onChange, placeholder, label, className = '', suggestions = [] }) {
  const [open, setOpen] = useState(Boolean(value));
  const rootRef = useRef(null);
  const inputRef = useRef(null);

  useEffect(() => {
    if (value) setOpen(true);
  }, [value]);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  const rankedSuggestions = value.trim().length >= 3
    ? rankSmartMatches([...new Set(suggestions)], value, (suggestion) => suggestion)
      .filter((suggestion) => suggestion.toLocaleLowerCase() !== value.trim().toLocaleLowerCase())
      .filter((suggestion) => smartSearchScore(suggestion, value) > 0)
      .slice(0, 3)
    : [];

  useEffect(() => {
    if (!open) return undefined;
    const collapseOutside = (event) => {
      if (!rootRef.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', collapseOutside);
    document.addEventListener('focusin', collapseOutside);
    return () => {
      document.removeEventListener('pointerdown', collapseOutside);
      document.removeEventListener('focusin', collapseOutside);
    };
  }, [open]);

  return (
    <div ref={rootRef} className={`expandable-search${open ? ' is-open' : ''}${className ? ` ${className}` : ''}`}>
      {!open ? (
        <button className="expandable-search-icon" type="button" aria-label={label} onClick={() => setOpen(true)}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.8" /><path d="m16 16 4.5 4.5" /></svg>
          <span>Search</span>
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
            onKeyDown={(event) => { if (event.key === 'Escape') setOpen(false); }}
          />
          <button className="expandable-search-close" type="button" aria-label="Minimize search" title="Minimize search" onClick={() => setOpen(false)}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 15 6-6 6 6" /></svg>
          </button>
          {rankedSuggestions.length > 0 && (
            <div className="search-suggestions" role="listbox" aria-label="Suggested searches">
              {rankedSuggestions.map((suggestion) => (
                <button key={suggestion} type="button" role="option" className="search-suggestion" onClick={() => onChange(suggestion)}>
                  <span aria-hidden="true">↗</span> {suggestion}
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
