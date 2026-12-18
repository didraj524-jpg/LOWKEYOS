import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { usePageActivation } from '../components/usePageActivation.js';
import LoadingSkeleton from '../components/LoadingSkeleton.jsx';

const MAX_MESSAGE_LENGTH = 4000;

export default function Support() {
  const [conversation, setConversation] = useState(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const refresh = async () => {
    setError('');
    setConversation(await api.get('/support'));
    window.dispatchEvent(new Event('campusos:support-read'));
  };

  useEffect(() => {
    refresh().catch((err) => setError(err.message));
  }, []);
  usePageActivation('/support', () => refresh().catch((err) => setError(err.message)));

  const send = async (event) => {
    event.preventDefault();
    const body = message.trim();
    if (!body) return;
    setBusy(true);
    setError('');
    try {
      await api.post('/support/messages', { body });
      setMessage('');
      await refresh();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="page">
      <header className="page-header">
        <div>
          <p className="eyebrow">Help</p>
          <h1>Message an admin</h1>
          <p className="muted">Send an app question, issue, or request. Only you and admins can see this conversation.</p>
        </div>
        <button className="ghost" type="button" onClick={() => refresh().catch((err) => setError(err.message))}>Refresh</button>
      </header>

      {error && <div className="notice error" role="alert">{error}</div>}

      <section className="card">
        <div className="page-head" style={{ marginBottom: 16 }}>
          <h2>Your conversation</h2>
          {conversation?.thread && <span className="pill">{conversation.thread.status === 'resolved' ? 'Resolved' : 'Open'}</span>}
        </div>
        <p className="muted small">Please don’t include passwords or other sensitive information. Messages are text-only, up to 4,000 characters.</p>

        {!conversation && !error && <LoadingSkeleton variant="rows" count={3} label="Loading conversation" />}
        {conversation?.messages.length === 0 && <p className="empty">No messages yet. Send a message below to start a conversation with an admin.</p>}
        {!!conversation?.messages.length && (
          <div className="support-messages" role="log" aria-label="Messages with admin" aria-live="polite">
            {conversation.messages.map((item) => (
              <article key={item.id} className={`support-message${item.sender_role === 'student' ? ' mine' : ''}`}>
                <div className="muted small" style={{ marginBottom: 4 }}>
                  {item.sender_role === 'student' ? 'You' : 'Admin'} · {new Date(item.created_at).toLocaleString()}
                </div>
                <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{item.body}</div>
              </article>
            ))}
          </div>
        )}

        <form onSubmit={send} style={{ marginTop: 20 }}>
          <label className="field">Message
            <textarea className="in" value={message} onChange={(event) => setMessage(event.target.value)}
              rows={4} maxLength={MAX_MESSAGE_LENGTH} required placeholder="Describe your question or issue…" />
          </label>
          <div className="page-head" style={{ marginTop: 10 }}>
            <span className="muted small">{message.length}/{MAX_MESSAGE_LENGTH}</span>
            <button className="btn" disabled={busy || !message.trim()}>{busy ? 'Sending…' : 'Send to admin'}</button>
          </div>
        </form>
      </section>
    </section>
  );
}
