import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import CampusLogo from '../components/CampusLogo.jsx';
import { api } from '../api.js';

function AuthShell({ children }) {
  return (
    <div className="auth">
      <section className="auth-hero">
        <CampusLogo className="brand-lockup auth-brand-lockup" dark={document.documentElement.dataset.theme === 'dark'} />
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
  const location = useLocation();
  const [email, setEmail] = useState(location.state?.email || '');
  const [details, setDetails] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const result = await api.post('/auth/forgot-password', { email, message: details });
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
        <h2>Request account recovery</h2>
        <p className="muted">Enter the email on your CampusOS account. No email will be sent. Contact an admin through a known campus channel so they can verify your identity.</p>
        <label className="field">Account email
          <input className="in" type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" required maxLength={200} />
        </label>
        <label className="field">Anything that may help the admin find your account (optional)
          <textarea className="in" value={details} onChange={(event) => setDetails(event.target.value)} rows={3} maxLength={600}
            placeholder="Do not include passwords, recovery codes, or sensitive ID details." />
          <span className="muted small">{details.length}/600</span>
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        {message && <p className="success" role="status">{message}</p>}
        <button className="btn" disabled={busy}>{busy ? 'Submitting…' : 'Submit recovery request'}</button>
        <p className="muted small">After verifying you, an admin can give you a one-time code that expires in 30 minutes.</p>
        <div className="muted" style={{ textAlign: 'center', fontSize: 14 }}>
          <Link to="/reset-password" state={{ email }} style={{ color: 'var(--accent)', fontWeight: 600 }}>Have a recovery code?</Link>
          {' · '}
          <Link to="/login" style={{ color: 'var(--accent)', fontWeight: 600 }}>Back to sign in</Link>
        </div>
      </form>
    </AuthShell>
  );
}

export function ResetPassword() {
  const location = useLocation();
  const [email, setEmail] = useState(location.state?.email || '');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    setError('');
    if (password !== confirmPassword) {
      setError('The passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      await api.post('/auth/reset-password', { email, code, password });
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
        <h2>Set a new password</h2>
        {done ? (
          <>
            <p className="success" role="status">Your password has been reset. Sign in with your new password.</p>
            <Link className="btn" to="/login">Go to sign in</Link>
          </>
        ) : (
          <>
            <p className="muted">Enter your account email and the one-time recovery code an admin gave you.</p>
            <label className="field">Account email
              <input className="in" type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" required maxLength={200} />
            </label>
            <label className="field">Recovery code
              <input className="in" value={code} onChange={(event) => setCode(event.target.value.toUpperCase())} autoComplete="one-time-code" required minLength={12} maxLength={14} placeholder="AB12-CD34-EF56" />
            </label>
            <label className="field">New password
              <input className="in" type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="new-password" required minLength={8} maxLength={100} />
              <span className="muted small" style={{ fontWeight: 400 }}>At least 8 characters</span>
            </label>
            <label className="field">Confirm new password
              <input className="in" type="password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} autoComplete="new-password" required minLength={8} maxLength={100} />
            </label>
            {error && <p className="error" role="alert">{error}</p>}
            <button className="btn" disabled={busy}>{busy ? 'Saving…' : 'Reset password'}</button>
          </>
        )}
        {!done && <div className="muted" style={{ textAlign: 'center', fontSize: 14 }}>
          <Link to="/forgot-password" state={{ email }} style={{ color: 'var(--accent)', fontWeight: 600 }}>Request account recovery</Link>
          {' · '}
          <Link to="/login" style={{ color: 'var(--accent)', fontWeight: 600 }}>Back to sign in</Link>
        </div>}
      </form>
    </AuthShell>
  );
}
