import { useEffect, useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import { api } from '../api.js';
import Icon from './Icon.jsx';
import CampusLogo from './CampusLogo.jsx';
import InstallAppButton from './InstallAppButton.jsx';

const NAV = [
  { to: '/', label: 'Dashboard', icon: 'dashboard', end: true },
  { to: '/board', label: 'Campus Board', icon: 'message', activityType: 'board' },
  { to: '/polls', label: 'Polls', icon: 'dashboard', activityType: 'polls' },
  { to: '/timetable', label: 'Timetable', icon: 'timetable', activityType: 'timetable' },
  { to: '/deadlines', label: 'Deadlines', icon: 'deadlines', activityType: 'deadlines' },
  { to: '/notes', label: 'My notes', icon: 'notes' },
  { to: '/library', label: 'Notes and PYQs', icon: 'library', activityType: 'files' },
  { to: '/support', label: 'Message admin', icon: 'message', studentOnly: true },
  { to: '/admin', label: 'Students', icon: 'dashboard', adminOnly: true, activityType: 'students' },
];
const MOBILE_TABS = ['/', '/timetable', '/deadlines', '/board', '/polls'];

export default function Layout() {
  const { user, logout, offlineMode } = useAuth();
  const navigate = useNavigate();
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme || 'light');
  const [supportUnreadCount, setSupportUnreadCount] = useState(0);
  const [activityCounts, setActivityCounts] = useState({});
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);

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
    const timer = window.setInterval(refreshSupportUnread, 30_000);
    window.addEventListener('focus', refreshSupportUnread);
    window.addEventListener('campusos:support-read', refreshSupportUnread);
    return () => {
      active = false;
      window.clearInterval(timer);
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
    const timer = window.setInterval(refreshActivity, 30_000);
    window.addEventListener('focus', refreshActivity);
    window.addEventListener('campusos:notifications-read', refreshActivity);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', refreshActivity);
      window.removeEventListener('campusos:notifications-read', refreshActivity);
    };
  }, [user?.id, offlineMode]);

  const signOut = () => {
    logout();
    navigate('/login');
  };

  const visibleNav = NAV.filter((item) => (!offlineMode || item.to === '/timetable')
    && (!item.adminOnly || user?.isAdmin) && (!item.studentOnly || !user?.isAdmin));
  const renderNavLink = (item, mobile = false) => (
    <NavLink key={`${mobile ? 'mobile' : 'desktop'}-${item.to}`} to={item.to} end={item.end}
      className={`nav${mobile ? ' mobile-tab' : ''}`} onClick={() => setMobileMoreOpen(false)}>
      <Icon name={item.icon} />
      <span>{item.label}</span>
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

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="mobile-topbar">
          <div className="brand"><CampusLogo className="brand-lockup" dark={theme === 'dark'} /></div>
          {!offlineMode && <button className="mobile-more-toggle" type="button" aria-expanded={mobileMoreOpen}
            aria-controls="mobile-more-panel" onClick={() => setMobileMoreOpen((open) => !open)}>
            <Icon name="more" size={22} /><span>More</span>
          </button>}
        </div>
        <nav className="desktop-nav" aria-label="Main">
          {visibleNav.map((item) => renderNavLink(item))}
        </nav>
        <div className="sidebar-spacer" />
        <button className="ghost theme-toggle" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} aria-pressed={theme === 'dark'}>
          <span aria-hidden="true">{theme === 'dark' ? '☀️' : '🌙'}</span>
          {theme === 'dark' ? 'Light mode' : 'Dark mode'}
        </button>
        <div className="sidebar-user">
          <div>
            <div style={{ fontWeight: 600 }}>{user.name}</div>
            <div className="muted small" style={{ overflowWrap: 'anywhere' }}>{user.email}</div>
          </div>
          <button className="ghost" onClick={signOut}>Sign out</button>
        </div>
        {mobileMoreOpen && (
          <div className="mobile-more-panel" id="mobile-more-panel" aria-label="More pages and settings">
            <p className="mobile-menu-heading">More from CampusOS</p>
            {visibleNav.filter((item) => !MOBILE_TABS.includes(item.to)).map((item) => renderNavLink(item))}
            <InstallAppButton />
            <button className="ghost theme-toggle" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} aria-pressed={theme === 'dark'}>
              <span aria-hidden="true">{theme === 'dark' ? '☀️' : '🌙'}</span>
              {theme === 'dark' ? 'Light mode' : 'Dark mode'}
            </button>
            <div className="mobile-account">
              <span className="muted small">Signed in as</span>
              <strong>{user.name}</strong>
              <button className="ghost" onClick={signOut}>Sign out</button>
            </div>
          </div>
        )}
        {!offlineMode && (
          <nav className="mobile-tab-bar" aria-label="Main navigation">
            {visibleNav.filter((item) => MOBILE_TABS.includes(item.to)).map((item) => renderNavLink(item, true))}
            <button className={`nav mobile-tab${mobileMoreOpen ? ' active' : ''}`} type="button"
              aria-expanded={mobileMoreOpen} aria-controls="mobile-more-panel" onClick={() => setMobileMoreOpen((open) => !open)}>
              <Icon name="more" /><span>More</span>
            </button>
          </nav>
        )}
      </aside>
      <main className="main">
        <Outlet />
      </main>
    </div>
  );
}
