import { useEffect, useRef, useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import { api } from '../api.js';
import Icon from './Icon.jsx';
import CampusLogo from './CampusLogo.jsx';
import AccountMenu, { ThemeToggleButton } from './AccountMenu.jsx';
import InstallAppButton from './InstallAppButton.jsx';
import KeepAliveOutlet from './KeepAliveOutlet.jsx';

const NAV = [
  { to: '/', label: 'Dashboard', icon: 'dashboard', end: true },
  { to: '/board', label: 'Campus Board', icon: 'board', activityType: 'board' },
  { to: '/questions', label: 'Course Q&A', icon: 'question' },
  { to: '/syllabus', label: 'Syllabus', icon: 'syllabus', activityType: 'syllabus' },
  { to: '/polls', label: 'Polls', icon: 'polls', activityType: 'polls' },
  { to: '/timetable', label: 'Timetable', icon: 'timetable', activityType: 'timetable' },
  { to: '/courses', label: 'My courses', icon: 'courses' },
  { to: '/deadlines', label: 'Deadlines', icon: 'deadlines', activityType: 'deadlines' },
  { to: '/notes', label: 'My notes', icon: 'notes' },
  { to: '/library', label: 'Notes and PYQs', icon: 'library', activityType: 'files' },
  { to: '/support', label: 'Message admin', icon: 'support', studentOnly: true },
  { to: '/admin', label: 'Students', icon: 'students', adminOnly: true, activityType: 'students' },
];
const DESKTOP_NAV_GROUPS = [
  { label: 'Learning', routes: ['/', '/timetable', '/deadlines', '/courses', '/syllabus', '/library'] },
  { label: 'Campus', routes: ['/board', '/questions', '/polls'] },
  { label: 'Account', routes: ['/support', '/admin'] },
];
const MOBILE_PRIMARY_PATHS = ['/', '/timetable', '/library', '/board'];
const MOBILE_MORE_GROUPS = [
  { label: 'Study', routes: ['/courses', '/syllabus', '/deadlines', '/notes'] },
  { label: 'Campus', routes: ['/questions', '/polls'] },
  { label: 'Account', routes: ['/support', '/admin'] },
];
const MOBILE_LABELS = {
  '/': 'Home', '/timetable': 'Timetable', '/library': 'Resources', '/board': 'Board',
};
const wallpaperBlobPromises = {};
function loadWallpaperBlob(theme) {
  const wallpaperPath = theme === 'light' ? '/dashboard-wallpaper-light-v2.mp4' : '/dashboard-wallpaper.mp4';
  if (!wallpaperBlobPromises[wallpaperPath]) {
    wallpaperBlobPromises[wallpaperPath] = fetch(wallpaperPath)
      .then((response) => {
        if (!response.ok) throw new Error('Could not load the wallpaper video.');
        return response.blob();
      })
      .catch((error) => {
        wallpaperBlobPromises[wallpaperPath] = null;
        throw error;
      });
  }
  return wallpaperBlobPromises[wallpaperPath];
}

export default function Layout() {
  const { user, logout, offlineMode } = useAuth();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const pathnameRef = useRef(pathname);
  pathnameRef.current = pathname;
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme || 'light');
  const [supportUnreadCount, setSupportUnreadCount] = useState(0);
  const [activityCounts, setActivityCounts] = useState({});
  const [mobileMenuExpanded, setMobileMenuExpanded] = useState(false);
  const [wallpaperSrc, setWallpaperSrc] = useState('');
  const [wallpaperPaused, setWallpaperPaused] = useState(() => localStorage.getItem('campusos_wallpaper_paused') === 'true');
  const wallpaperPausedRef = useRef(wallpaperPaused);
  const wallpaperVideoRef = useRef(null);

  useEffect(() => {
    let active = true;
    let objectUrl = '';
    loadWallpaperBlob(theme)
      .then((blob) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setWallpaperSrc(objectUrl);
      })
      .catch(() => {});
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [theme]);

  useEffect(() => {
    const video = wallpaperVideoRef.current;
    if (!video) return undefined;
    let resumeTimer;
    if (wallpaperPausedRef.current) video.pause();
    const resumeIfVisible = () => {
      if (wallpaperPausedRef.current || document.visibilityState !== 'visible') return;
      window.clearTimeout(resumeTimer);
      resumeTimer = window.setTimeout(() => {
        if (wallpaperPausedRef.current || document.visibilityState !== 'visible' || video.ended) return;
        if (video.paused && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
          video.play().catch(() => {});
        }
      }, 150);
    };
    const handlePause = () => {
      if (!video.ended) resumeIfVisible();
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') resumeIfVisible();
    };
    video.addEventListener('pause', handlePause);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('focus', resumeIfVisible);
    return () => {
      window.clearTimeout(resumeTimer);
      video.removeEventListener('pause', handlePause);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', resumeIfVisible);
    };
  }, [wallpaperSrc, theme]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('lowkeyos_theme', theme);
  }, [theme]);

  useEffect(() => {
    if (!user?.id || offlineMode) return undefined;
    let active = true;
    const refreshSupportUnread = () => {
      const endpoint = user.isAdmin ? '/admin/support/unread-count' : '/support/unread-count';
      api.get(endpoint)
        .then(({ unreadCount }) => {
          if (active) setSupportUnreadCount(Number(unreadCount) || 0);
        })
        .catch(() => {});
    };
    refreshSupportUnread();
    window.addEventListener('focus', refreshSupportUnread);
    window.addEventListener('campusos:support-read', refreshSupportUnread);
    return () => {
      active = false;
      window.removeEventListener('focus', refreshSupportUnread);
      window.removeEventListener('campusos:support-read', refreshSupportUnread);
    };
  }, [user?.id, user?.isAdmin, offlineMode]);

  useEffect(() => {
    if (!user?.id || offlineMode) return undefined;
    let active = true;
    const refreshActivity = () => {
      api.get('/notifications')
        .then(({ counts }) => { if (active) setActivityCounts(counts || {}); })
        .catch(() => {});
    };
    refreshActivity();
    window.addEventListener('focus', refreshActivity);
    window.addEventListener('campusos:notifications-read', refreshActivity);
    return () => {
      active = false;
      window.removeEventListener('focus', refreshActivity);
      window.removeEventListener('campusos:notifications-read', refreshActivity);
    };
  }, [user?.id, offlineMode]);

  useEffect(() => {
    if (!user?.id || offlineMode) return undefined;
    let active = true;
    let stop;
    const refreshBadges = () => {
      api.get('/notifications').then(({ counts }) => {
        if (active) setActivityCounts(counts || {});
      }).catch(() => {});
    };
    const onUpdate = (event) => {
      if (!active) return;
      const kind = event?.kind;
      window.dispatchEvent(new CustomEvent('campusos:shared-update', { detail: { kind } }));
      if (kind === 'support' || kind === 'reconnected') {
        const endpoint = user.isAdmin ? '/admin/support/unread-count' : '/support/unread-count';
        api.get(endpoint).then(({ unreadCount }) => setSupportUnreadCount(Number(unreadCount) || 0)).catch(() => {});
      }
      refreshBadges();
      const commonPages = ['/', '/courses'];
      const matchingPages = {
        board: ['/board'], questions: ['/questions'], syllabus: ['/syllabus'],
        polls: ['/polls'], timetable: ['/timetable'], deadlines: ['/deadlines'],
        files: ['/library'], support: ['/support', '/admin'], students: ['/admin'],
        'personal-timetable': ['/timetable'], 'personal-deadlines': ['/deadlines'],
      };
      const activePath = pathnameRef.current;
      if (kind === 'reconnected' || commonPages.includes(activePath) || (matchingPages[kind] || []).includes(activePath)) {
        window.dispatchEvent(new CustomEvent('campusos:page-activated', { detail: { pathname: activePath } }));
      }
    };
    api.subscribeLiveUpdates(onUpdate).then((stopFn) => {
      if (active) stop = stopFn;
      else stopFn();
    });
    return () => {
      active = false;
      stop?.();
    };
  }, [user?.id, user?.isAdmin, offlineMode]);

  const signOut = () => {
    logout();
    navigate('/login');
  };
  const toggleTheme = () => setTheme((current) => current === 'dark' ? 'light' : 'dark');
  const toggleWallpaperPlayback = () => {
    const paused = !wallpaperPausedRef.current;
    wallpaperPausedRef.current = paused;
    setWallpaperPaused(paused);
    localStorage.setItem('campusos_wallpaper_paused', String(paused));
    const video = wallpaperVideoRef.current;
    if (!video) return;
    if (paused) {
      video.pause();
    } else {
      if (Number.isFinite(video.duration) && video.duration - video.currentTime <= 3) video.currentTime = 0;
      video.play().catch(() => {});
    }
  };

  const visibleNav = NAV.filter((item) => (!offlineMode || !item.adminOnly)
    && (!item.adminOnly || user?.isAdmin) && (!item.studentOnly || !user?.isAdmin));
  const mobilePrimaryNav = visibleNav.filter((item) => MOBILE_PRIMARY_PATHS.includes(item.to));
  const renderNavLink = (item, presentation = 'desktop') => {
    const mobile = presentation !== 'desktop';
    const mobileLabel = MOBILE_LABELS[item.to] || item.label;
    return (
      <NavLink key={`${presentation}-${item.to}`} to={item.to} end={item.end}
        className={`nav${presentation === 'primary' ? ' mobile-tab' : presentation === 'more' ? ' mobile-more-link' : ''}`}
        aria-label={presentation === 'primary' && item.to === '/library' ? 'Study resources: notes and PYQs' : undefined}>
        <Icon name={item.icon} />
        <span>{mobile ? mobileLabel : item.label}</span>
        {item.activityType && Number(activityCounts[item.activityType]) > 0 && (
          <span className="notification-badge" aria-label={`${activityCounts[item.activityType]} new ${item.label.toLowerCase()} updates`}>
            {activityCounts[item.activityType] > 99 ? '99+' : activityCounts[item.activityType]}
          </span>
        )}
        {supportUnreadCount > 0 && (item.adminOnly || item.studentOnly) && (
          <span className="notification-badge" aria-label={`${supportUnreadCount} unread support messages`}>
            {supportUnreadCount > 99 ? '99+' : supportUnreadCount}
          </span>
        )}
      </NavLink>
    );
  };

  return (
    <div className={`shell${mobileMenuExpanded ? ' mobile-menu-expanded' : ''}`}>
      <aside className="sidebar">
        <div className="mobile-topbar">
          <div className="brand"><CampusLogo className="brand-lockup" dark={theme === 'dark'} /></div>
          <div className="topbar-actions">
            {!offlineMode && <InstallAppButton location="topbar" />}
            <ThemeToggleButton theme={theme} onToggle={toggleTheme} />
            <AccountMenu user={user} onSignOut={signOut}
              onRefresh={() => window.location.reload()}
              wallpaperPaused={wallpaperPaused}
              onToggleWallpaper={toggleWallpaperPlayback} />
          </div>
        </div>
        <nav className="desktop-nav" aria-label="Main">
          {DESKTOP_NAV_GROUPS.map((group) => {
            const items = group.routes.map((route) => visibleNav.find((item) => item.to === route)).filter(Boolean);
            return items.length ? <section className="nav-group" key={group.label} aria-label={group.label}>
              <h2 className="nav-group-label">{group.label}</h2>
              {items.map((item) => renderNavLink(item))}
            </section> : null;
          })}
        </nav>
        <div className="sidebar-spacer" />
        <div className={`mobile-navigation${mobileMenuExpanded ? ' expanded' : ''}`}>
          <button className="mobile-navigation-toggle" type="button"
            aria-label={mobileMenuExpanded ? 'Hide navigation options' : 'Show all navigation options'}
            aria-expanded={mobileMenuExpanded} aria-controls="mobile-navigation-options"
            onClick={() => setMobileMenuExpanded((expanded) => !expanded)}>
            <span>{mobileMenuExpanded ? 'Less' : 'More'}</span>
            <Icon name={mobileMenuExpanded ? 'chevronDown' : 'chevronUp'} size={17} />
          </button>
          <nav id="mobile-navigation-options" className="mobile-tab-bar" aria-label="Main navigation">
            {mobilePrimaryNav.map((item) => renderNavLink(item, 'primary'))}
          </nav>
          {mobileMenuExpanded && <div className="mobile-more-panel" aria-label="More CampusOS sections">
            {MOBILE_MORE_GROUPS.map((group) => {
              const items = group.routes.map((route) => visibleNav.find((item) => item.to === route)).filter(Boolean);
              return items.length ? <section className="mobile-more-group" key={group.label} aria-label={group.label}>
                <h2>{group.label}</h2>
                <div className="mobile-more-grid">{items.map((item) => renderNavLink(item, 'more'))}</div>
              </section> : null;
            })}
          </div>}
        </div>
      </aside>
      <main className="main">
        {wallpaperSrc && (
          <video ref={wallpaperVideoRef} className="main-live-wallpaper" src={wallpaperSrc} autoPlay={!wallpaperPaused} loop muted playsInline preload="auto"
            aria-hidden="true" tabIndex={-1} />
        )}
        <div className="desktop-app-toolbar">
          <button className="ghost app-refresh-button" type="button" title="Reload CampusOS"
            onClick={() => window.location.reload()}>
            <Icon name="refresh" size={18} />
            <span>Refresh</span>
          </button>
          <button className="ghost wallpaper-playback-button" type="button" onClick={toggleWallpaperPlayback}
            aria-label={wallpaperPaused ? 'Play background video' : 'Pause background video'}
            title={wallpaperPaused ? 'Play background video' : 'Pause background video'}>
            <Icon name={wallpaperPaused ? 'play' : 'pause'} size={18} />
            <span>{wallpaperPaused ? 'Play background' : 'Pause background'}</span>
          </button>
          <ThemeToggleButton theme={theme} onToggle={toggleTheme} />
          <AccountMenu user={user} onSignOut={signOut} />
        </div>
        {offlineMode && (
          <div className="offline-app-banner" role="status">
            You’re offline. Saved information on this device may be out of date; changes need an internet connection. My notes can still be edited on this device.
          </div>
        )}
        <KeepAliveOutlet />
        <footer className="app-credits">Created by <strong>Dipjyoti &amp; Lakshya</strong></footer>
      </main>
    </div>
  );
}
