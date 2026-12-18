import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import Icon from './Icon.jsx';

const avatarKey = (user) => user?.id ? `campusos_avatar_${user.id}` : null;

function readAvatar(key) {
  if (!key) return '';
  try { return localStorage.getItem(key) || ''; } catch { return ''; }
}

function initials(name = '') {
  return name.trim().split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase() || 'A';
}

async function makeAvatar(file) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    throw new Error('Choose a JPG, PNG, or WebP image.');
  }
  if (file.size > 8 * 1024 * 1024) throw new Error('Choose an image smaller than 8 MB.');

  const sourceUrl = URL.createObjectURL(file);
  try {
    const image = await new Promise((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error('This image could not be opened.'));
      element.src = sourceUrl;
    });
    const side = Math.min(image.naturalWidth, image.naturalHeight);
    const left = (image.naturalWidth - side) / 2;
    const top = (image.naturalHeight - side) / 2;
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Your browser could not prepare this image.');
    context.drawImage(image, left, top, side, side, 0, 0, 256, 256);
    return canvas.toDataURL('image/jpeg', 0.82);
  } finally {
    URL.revokeObjectURL(sourceUrl);
  }
}

export function ThemeToggleButton({ theme, onToggle }) {
  const dark = theme === 'dark';
  return (
    <button className={`theme-top-toggle${dark ? ' is-dark' : ''}`} type="button" onClick={onToggle}
      role="switch" aria-checked={dark} aria-label="Dark mode">
      <span className="theme-switch-track" aria-hidden="true">
        <span className="theme-switch-thumb">
          <svg className="theme-switch-sun" viewBox="0 0 24 24"><circle cx="12" cy="12" r="4.2" /><path d="M12 1.8v2.1M12 20.1v2.1M4.79 4.79l1.48 1.48m11.46 11.46 1.48 1.48M1.8 12h2.1m16.2 0h2.1M4.79 19.21l1.48-1.48M17.73 6.27l1.48-1.48" /></svg>
          <svg className="theme-switch-moon" viewBox="0 0 24 24"><path d="M20.4 15.2A8.8 8.8 0 018.8 3.6 8.9 8.9 0 1020.4 15.2Z" /></svg>
        </span>
      </span>
      <span className="theme-switch-label">{dark ? 'Dark' : 'Light'}</span>
    </button>
  );
}

export default function AccountMenu({ user, onSignOut, onRefresh, wallpaperPaused, onToggleWallpaper }) {
  const [open, setOpen] = useState(false);
  const [avatar, setAvatar] = useState(() => readAvatar(avatarKey(user)));
  const [photoError, setPhotoError] = useState('');
  const rootRef = useRef(null);
  const fileRef = useRef(null);
  const storageKey = avatarKey(user);

  useEffect(() => setAvatar(readAvatar(storageKey)), [storageKey]);

  useEffect(() => {
    if (!open) return undefined;
    const handlePointerDown = (event) => {
      if (!rootRef.current?.contains(event.target)) setOpen(false);
    };
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const choosePhoto = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !storageKey) return;
    setPhotoError('');
    try {
      const photo = await makeAvatar(file);
      localStorage.setItem(storageKey, photo);
      setAvatar(photo);
    } catch (error) {
      setPhotoError(error.message || 'The photo could not be saved on this device.');
    }
  };

  const removePhoto = () => {
    try {
      if (storageKey) localStorage.removeItem(storageKey);
      setAvatar('');
      setPhotoError('');
    } catch {
      setPhotoError('The photo could not be removed from this device.');
    }
  };

  return (
    <div className="account-menu" ref={rootRef}>
      <button className="account-menu-trigger" type="button" aria-label={user ? `Open account menu for ${user.name}` : 'Open sign-in options'}
        aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        {avatar && user ? <img src={avatar} alt="" /> : user ? <span>{initials(user.name)}</span> : <Icon name="user" size={21} />}
      </button>
      {open && (
        <section className="account-menu-panel" role="dialog" aria-label="Account menu">
          {user ? (
            <>
              <div className="account-identity">
                <strong>{user.name}</strong>
                <span className="muted small">{user.email}</span>
              </div>
              <div className="account-photo-row">
                <div className="account-avatar-large" aria-hidden="true">
                  {avatar ? <img src={avatar} alt="" /> : initials(user.name)}
                </div>
                <div className="account-photo-actions">
                  <input ref={fileRef} className="account-photo-input" type="file" accept="image/jpeg,image/png,image/webp" onChange={choosePhoto} />
                  <button className="ghost" type="button" onClick={() => fileRef.current?.click()}>{avatar ? 'Change photo' : 'Add a photo'}</button>
                  {avatar && <button className="link-btn account-remove-photo" type="button" onClick={removePhoto}>Remove photo</button>}
                </div>
              </div>
              <p className="account-local-note">Photo stays in this browser on this device. It isn’t uploaded or synced.</p>
              {photoError && <p className="error account-photo-error" role="alert">{photoError}</p>}
              {(onRefresh || onToggleWallpaper) && <div className="mobile-account-utilities" aria-label="App controls">
                {onRefresh && <button className="ghost" type="button" onClick={() => { setOpen(false); onRefresh(); }}>
                  <Icon name="refresh" size={18} /><span>Refresh app</span>
                </button>}
                {onToggleWallpaper && <button className="ghost" type="button" onClick={() => { onToggleWallpaper(); }}>
                  <Icon name={wallpaperPaused ? 'play' : 'pause'} size={18} />
                  <span>{wallpaperPaused ? 'Play background video' : 'Pause background video'}</span>
                </button>}
              </div>}
              <button className="ghost danger account-sign-out" type="button" onClick={() => { setOpen(false); onSignOut?.(); }}>Sign out</button>
            </>
          ) : (
            <>
              <div className="account-identity"><strong>You’re signed out</strong><span className="muted small">Sign in to open your campus account.</span></div>
              <Link className="btn account-sign-in" to="/login" onClick={() => setOpen(false)}>Sign in</Link>
              <Link className="account-create-link" to="/register" onClick={() => setOpen(false)}>Create an account</Link>
            </>
          )}
        </section>
      )}
    </div>
  );
}
