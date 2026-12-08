import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import campusosLogo from '../assets/campusos-logo.svg';
import { api } from '../api.js';

function AuthShell({ children }) {
  return (
    <div className="auth">
      <section className="auth-hero">
        <img className="brand-lockup auth-brand-lockup" src={campusosLogo} alt="CampusOS" />
        <div>
          <h1>Your whole semester, in one place.</h1>
          <p>Timetable, deadlines, notes and previous year questions, built for students at NIT Agartala.</p>
        </div>
        <div style={{ color: '#B4B4CA', fontSize: 14 }}>Made by students, for students</div>
      </section>
      <section className="auth-panel">{children}</section>
    </div>
  );
}

export function ForgotPassword() {
  const [searchParams] = useSearchParams();
  const [email, setEmail] = useState(searchParams.get('email') || '');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const result = await api.post('/auth/forgot-password', { email });
      setMessage(result.message);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell>
      <form className="card auth-card" onSubmit={submit}>
        <h2>Reset your password</h2>
        <p className="muted">Enter the email address on your account. If it matches, we’ll send you a reset link.</p>
        <label className="field">Email
          <input className="in" type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" required maxLength={200} />
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        {message && <p className="success" role="status">{message}</p>}
        <button className="btn" disabled={busy}>{busy ? 'Sending…' : 'Send reset link'}</button>
        <div className="muted" style={{ textAlign: 'center', fontSize: 14 }}>
          <Link to="/login" style={{ color: 'var(--accent)', fontWeight: 600 }}>Back to sign in</Link>
        </div>
      </form>
    </AuthShell>
  );
}

export function ResetPassword() {
  const [token] = useState(() => window.location.hash.slice(1));
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    setError('');
    if (!token) {
      setError('This reset link is missing or invalid. Request a new one.');
      return;
    }
    if (password !== confirmPassword) {
      setError('The passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      await api.post('/auth/reset-password', { token, password });
      window.history.replaceState({}, '', '/reset-password');
      setDone(true);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell>
      <form className="card auth-card" onSubmit={submit}>
        <h2>Choose a new password</h2>
        {done ? (
          <>
            <p className="success" role="status">Your password has been reset. You can sign in with it now.</p>
            <Link className="btn" to="/login">Go to sign in</Link>
          </>
        ) : (
          <>
            {!token && <p className="muted">Open the reset link from your email. If it has expired, request a new link.</p>}
            <label className="field">New password
              <input className="in" type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="new-password" required minLength={8} maxLength={100} />
              <span className="muted small" style={{ fontWeight: 400 }}>At least 8 characters</span>
            </label>
            <label className="field">Confirm new password
              <input className="in" type="password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} autoComplete="new-password" required minLength={8} maxLength={100} />
            </label>
            {error && <p className="error" role="alert">{error}</p>}
            <button className="btn" disabled={busy || !token}>{busy ? 'Saving…' : 'Set new password'}</button>
          </>
        )}
        {!done && <div className="muted" style={{ textAlign: 'center', fontSize: 14 }}>
          <Link to="/login" style={{ color: 'var(--accent)', fontWeight: 600 }}>Back to sign in</Link>
        </div>}
      </form>
    </AuthShell>
  );
}
