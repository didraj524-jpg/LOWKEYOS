import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';

// Cached pages stay mounted, so deliver shortcuts to existing instances too.
export function sendQuickAction(action) {
  window.dispatchEvent(new CustomEvent('campusos:quick-action', { detail: { action } }));
}

export function useQuickAction(action, activate) {
  const { state } = useLocation();
  const callback = useRef(activate);
  callback.current = activate;
  const initial = useRef(state?.quickAction);
  useEffect(() => {
    const handle = (event) => {
      if (event.detail.action === action) callback.current();
    };
    window.addEventListener('campusos:quick-action', handle);
    if (initial.current === action) {
      initial.current = null;
      callback.current();
    }
    return () => window.removeEventListener('campusos:quick-action', handle);
  }, [action]);
}
