import { useEffect, useState } from 'react';
import { enablePush, pushSupported } from '../push.js';

function wasShown(key) {
  try { return localStorage.getItem(key) === 'true'; } catch { return false; }
}

export default function NotificationPrompt({ userId }) {
  const key = `campusos_notification_prompt_${userId}`;
  const [visible, setVisible] = useState(() => Boolean(userId && pushSupported()
    && Notification.permission === 'default' && !wasShown(key)));
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!visible) return undefined;
    // Remember the offer as soon as it appears, including across reloads.
    try { localStorage.setItem(key, 'true'); } catch { /* Storage may be unavailable. */ }
    const checkPermission = () => {
      if (Notification.permission !== 'default') setVisible(false);
    };
    window.addEventListener('focus', checkPermission);
    return () => window.removeEventListener('focus', checkPermission);
  }, [key, visible]);

  if (!visible) return null;
  const enable = async () => {
    setBusy(true);
    try {
      if (await enablePush(true)) setVisible(false);
      else if (Notification.permission !== 'granted') setVisible(false);
      else setStatus('Could not enable notifications. You can try again from your account menu.');
    } catch {
      setStatus('Could not enable notifications. You can try again from your account menu.');
    } finally { setBusy(false); }
  };
  return (
    <aside className="notification-prompt" aria-label="Notification suggestion">
      <strong>Stay up to date</strong>
      <p>Get CampusOS updates on this device when new campus activity is posted.</p>
      {status && <p role="status">{status}</p>}
      <div className="notification-prompt-actions">
        <button className="btn" type="button" disabled={busy} onClick={enable}>Enable notifications</button>
        <button className="ghost" type="button" disabled={busy} onClick={() => setVisible(false)}>Not now</button>
      </div>
    </aside>
  );
}
