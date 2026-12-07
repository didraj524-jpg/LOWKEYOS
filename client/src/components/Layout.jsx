import { useEffect, useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import Icon from './Icon.jsx';

const NAV = [
  { to: '/', label: 'Dashboard', icon: 'dashboard', end: true },
  { to: '/timetable', label: 'Timetable', icon: 'timetable' },
  { to: '/deadlines', label: 'Deadlines', icon: 'deadlines' },
  { to: '/notes', label: 'My notes', icon: 'notes' },
  { to: '/library', label: 'Notes and PYQs', icon: 'library' },
  { to: '/support', label: 'Message admin', icon: 'message', studentOnly: true },
  { to: '/admin', label: 'Students', icon: 'dashboard', adminOnly: true },
];

export default function Layout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme || 'light');

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('lowkeyos_theme', theme);
  }, [theme]);

  const signOut = () => {
    logout();
    navigate('/login');
  };

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">CampusOS</div>
        <nav aria-label="Main" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {NAV.filter((item) => (!item.adminOnly || user?.isAdmin) && (!item.studentOnly || !user?.isAdmin)).map((item) => (
            <NavLink key={item.to} to={item.to} end={item.end} className="nav">
              <Icon name={item.icon} />
              {item.label}
            </NavLink>
          ))}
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
      </aside>
      <main className="main">
        <Outlet />
      </main>
    </div>
  );
}
