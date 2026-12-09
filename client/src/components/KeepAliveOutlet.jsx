import { useEffect, useRef } from 'react';
import { useLocation, useOutlet } from 'react-router-dom';

export default function KeepAliveOutlet() {
  const outlet = useOutlet();
  const { pathname } = useLocation();
  const pages = useRef(new Map());
  const previousPath = useRef(pathname);
  const pageWasVisited = pages.current.has(pathname);

  // Keep already-open pages mounted so their data and in-progress form state
  // remain available when students switch tabs.
  pages.current.set(pathname, outlet);

  useEffect(() => {
    if (previousPath.current !== pathname) {
      previousPath.current = pathname;
      if (pageWasVisited) {
        window.dispatchEvent(new CustomEvent('campusos:page-activated', { detail: { pathname } }));
      }
    }
  }, [pathname, pageWasVisited]);

  return [...pages.current.entries()].map(([path, element]) => (
    <div key={path} style={{ display: path === pathname ? 'contents' : 'none' }}>
      {element}
    </div>
  ));
}
