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
  const [step, setStep] = useState('email');
  const [manualRecovery, setManualRecovery] = useState(false);
  const [manualSubmitted, setManualSubmitted] = useState(false);
  const [details, setDetails] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [done, setDone] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [sendingCode, setSendingCode] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    const sendingResetCode = !manualRecovery && step === 'email';
    if (step === 'code' && !manualRecovery && password !== confirmPassword) {
      setError('The passwords do not match.');
      return;
    }
    setBusy(true);
    setError('');
    if (sendingResetCode) {
      // Show the next step immediately while the email provider responds.
      // The reset action stays disabled until the send request finishes.
      setMessage('Sending your reset code…');
      setStep('code');
      setSendingCode(true);
    }
    try {
      if (manualRecovery) {
        const result = await api.post('/auth/forgot-password/manual', { email, message: details });
        setMessage(result.message);
        setManualSubmitted(true);
      } else if (sendingResetCode) {
        const result = await api.post('/auth/forgot-password', { email });
        setMessage(result.message);
      } else {
        await api.post('/auth/reset-password', { email, code, password });
        setDone(true);
      }
    } catch (requestError) {
      if (sendingResetCode) {
        setStep('email');
        setMessage('');
      }
      setError(requestError.message);
    } finally {
      if (sendingResetCode) setSendingCode(false);
      setBusy(false);
    }
  };

  return (
    <AuthShell>
      <form className={`card auth-card${!manualRecovery && step === 'code' ? ' auth-card-reset-code' : ''}`} onSubmit={submit}>
        {done ? <>
          <h2>Password reset complete</h2>
          <p className="success" role="status">Your password has been reset. Sign in with your new password.</p>
          <Link className="btn" to="/login">Go to sign in</Link>
        </> : <>
          <h2>{manualRecovery ? 'Request account recovery' : step === 'email' ? 'Reset your password' : 'Enter your reset code'}</h2>
          <p className="muted">{manualRecovery
            ? 'Use this option if your account has an old, fake, or inaccessible email. An admin will verify your identity through a trusted campus channel.'
            : step === 'email'
              ? 'Enter the email you verified on your CampusOS account. We’ll send one reset code.'
              : `Enter the six-digit code sent to ${email}, then choose a new password.`}</p>
          {!manualSubmitted && <>
            <label className="field">Account email
              <input className="in" type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" required maxLength={200} readOnly={!manualRecovery && step === 'code'} />
            </label>
            {manualRecovery && <label className="field">Anything that may help the admin verify your account (optional)
              <textarea className="in" value={details} onChange={(event) => setDetails(event.target.value)} rows={3} maxLength={600}
                placeholder="Do not include passwords or recovery codes." />
              <span className="muted small">{details.length}/600</span>
            </label>}
            {!manualRecovery && step === 'code' && <>
              <label className="field">Six-digit reset code
                <input className="in" inputMode="numeric" pattern="[0-9]{6}" value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))} autoComplete="one-time-code" required minLength={6} maxLength={6} placeholder="123456" />
              </label>
              <label className="field">New password
                <input className="in" type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="new-password" required minLength={8} maxLength={100} />
                <span className="muted small">At least 8 characters</span>
              </label>
              <label className="field">Confirm new password
                <input className="in" type="password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} autoComplete="new-password" required minLength={8} maxLength={100} />
              </label>
            </>}
            {error && <p className="error" role="alert">{error}</p>}
            {message && <p className="success" role="status">{message}</p>}
            <button className="btn" disabled={busy}>{busy ? sendingCode ? 'Sending reset code…' : 'Please wait…' : manualRecovery ? 'Request admin help' : step === 'email' ? 'Send reset code' : 'Reset password'}</button>
          </>}
          {manualSubmitted && <>
            <p className="success" role="status">{message}</p>
            <p className="muted small">After identity verification, an admin can provide a one-time recovery code.</p>
            <Link className="btn" to="/reset-password" state={{ email }}>Enter admin recovery code</Link>
          </>}
          <div className="muted" style={{ textAlign: 'center', fontSize: 14 }}>
            {!manualRecovery && <button type="button" onClick={() => { setManualRecovery(true); setManualSubmitted(false); setStep('email'); setMessage(''); setError(''); }}
              style={{ border: 0, background: 'transparent', padding: 0, color: 'var(--accent)', fontWeight: 600, cursor: 'pointer' }}>
              I can’t access this email
            </button>}
            {manualRecovery && !manualSubmitted && <button type="button" onClick={() => { setManualRecovery(false); setMessage(''); setError(''); }}
              style={{ border: 0, background: 'transparent', padding: 0, color: 'var(--accent)', fontWeight: 600, cursor: 'pointer' }}>
              Use email reset
            </button>}
            {!manualSubmitted && ' · '}
            {!manualSubmitted && <Link to="/login" style={{ color: 'var(--accent)', fontWeight: 600 }}>Back to sign in</Link>}
          </div>
        </>}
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
            <p className="muted">Enter the six-digit code sent to your email and choose a new password. Admin-issued recovery codes still work too.</p>
            <label className="field">Account email
              <input className="in" type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" required maxLength={200} />
            </label>
            <label className="field">Recovery code
              <input className="in" value={code} onChange={(event) => setCode(event.target.value.toUpperCase())} autoComplete="one-time-code" required minLength={6} maxLength={14} placeholder="123456" />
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
          <Link to="/forgot-password" state={{ email }} style={{ color: 'var(--accent)', fontWeight: 600 }}>Request a reset code</Link>
          {' · '}
          <Link to="/login" style={{ color: 'var(--accent)', fontWeight: 600 }}>Back to sign in</Link>
        </div>}
      </form>
    </AuthShell>
  );
}
