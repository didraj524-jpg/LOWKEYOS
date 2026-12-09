import { useEffect, useRef } from 'react';

export function usePageActivation(pathname, refresh) {
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;

  useEffect(() => {
    const handleActivation = (event) => {
      if (event.detail?.pathname === pathname) refreshRef.current?.();
    };
    window.addEventListener('campusos:page-activated', handleActivation);
    return () => window.removeEventListener('campusos:page-activated', handleActivation);
  }, [pathname]);
}
