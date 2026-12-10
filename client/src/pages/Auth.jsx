import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import CampusLogo from '../components/CampusLogo.jsx';
import InstallAppButton from '../components/InstallAppButton.jsx';
import AccountMenu, { ThemeToggleButton } from '../components/AccountMenu.jsx';

// One shared layout for both screens; `mode` decides which fields and text to show.
function AuthScreen({ mode }) {
  const isRegister = mode === 'register';
  const { login, register } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme || 'light');

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('lowkeyos_theme', theme);
  }, [theme]);

  const update = (field) => (e) => setForm({ ...form, [field]: e.target.value });

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      if (isRegister) await register(form.name, form.email, form.password);
      else await login(form.email, form.password);
      navigate('/');
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <div className="auth">
      <div className="auth-toolbar">
        <InstallAppButton location="topbar" />
        <ThemeToggleButton theme={theme} onToggle={() => setTheme((current) => current === 'dark' ? 'light' : 'dark')} />
        <AccountMenu user={null} />
      </div>
      <section className="auth-hero">
        <CampusLogo className="brand-lockup auth-brand-lockup" dark={theme === 'dark'} />
        <div>
          <h1>Your whole semester, in one place.</h1>
          <p>Timetable, deadlines, notes and previous year questions, built for students at NIT Agartala.</p>
        </div>
        <div style={{ color: '#B4B4CA', fontSize: 14 }}>Made by students, for students</div>
      </section>

      <section className="auth-panel">
        <form className="card auth-card" onSubmit={submit}>
          <h2>{isRegister ? 'Create your account' : 'Sign in'}</h2>
          {isRegister && (
            <label className="field">Name
              <input className="in" value={form.name} onChange={update('name')} autoComplete="name" required maxLength={80} />
            </label>
          )}
          <label className="field">Email
            <input className="in" type="email" value={form.email} onChange={update('email')} autoComplete="email" required />
          </label>
          <label className="field">Password
            <input className="in" type="password" value={form.password} onChange={update('password')}
              autoComplete={isRegister ? 'new-password' : 'current-password'} required minLength={isRegister ? 8 : undefined} />
            {isRegister && <span className="muted small" style={{ fontWeight: 400 }}>At least 8 characters</span>}
          </label>
          {!isRegister && (
            <div style={{ textAlign: 'right', marginTop: -8 }}>
              <Link to="/forgot-password" state={{ email: form.email }} style={{ color: 'var(--accent)', fontWeight: 600, fontSize: 14 }}>
                Forgot password?
              </Link>
            </div>
          )}
          {error && <p className="error" role="alert">{error}</p>}
          <button className="btn" disabled={busy}>{busy ? 'Please wait…' : isRegister ? 'Create account' : 'Sign in'}</button>
          <div className="muted" style={{ textAlign: 'center', fontSize: 14 }}>
            {isRegister ? 'Already have an account?' : 'New to CampusOS?'}{' '}
            <Link to={isRegister ? '/login' : '/register'} style={{ color: 'var(--accent)', fontWeight: 600 }}>
              {isRegister ? 'Sign in' : 'Create an account'}
            </Link>
          </div>
        </form>
      </section>
    </div>
  );
}

export const Login = () => <AuthScreen mode="login" />;
export const Register = () => <AuthScreen mode="register" />;
