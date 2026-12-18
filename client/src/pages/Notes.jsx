import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import LoadingSkeleton from '../components/LoadingSkeleton.jsx';
import ExpandableSearch from '../components/ExpandableSearch.jsx';
import { rankSmartMatches } from '../search.js';

const storageKeyFor = (userId) => 'lowkeyos:personal-notes:v1:' + userId;

const readStoredNotes = (key) => {
  const raw = localStorage.getItem(key);
  if (raw === null) return null;
  const notes = JSON.parse(raw);
  if (!Array.isArray(notes)) throw new Error('Local notes data is invalid.');
  return notes;
};

const writeStoredNotes = (key, notes) => localStorage.setItem(key, JSON.stringify(notes));

export default function Notes() {
  const { user } = useAuth();
  const storageKey = user?.id ? storageKeyFor(user.id) : null;
  const [notes, setNotes] = useState(null);
  const [q, setQ] = useState('');
  const [selectedId, setSelectedId] = useState(null);
  const [draft, setDraft] = useState(null);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [migrationNotice, setMigrationNotice] = useState('');

  const pending = useRef(null);
  const timer = useRef(null);

  // On first use, copy this account's older server notes into this browser.
  // The server copy is kept as a backup; all later edits stay on this device.
  useEffect(() => {
    if (!storageKey) return undefined;
    let cancelled = false;
    setNotes(null);
    setSelectedId(null);
    setDraft(null);
    setError('');
    setMigrationNotice('');

    try {
      const saved = readStoredNotes(storageKey);
      if (saved !== null) {
        setNotes(saved);
        if (saved.length) {
          setSelectedId(saved[0].id);
          setDraft(saved[0]);
        }
        setStatus('Saved on this device');
        return () => { cancelled = true; };
      }
    } catch (err) {
      setError('Could not read this browser’s saved notes: ' + err.message);
      return () => { cancelled = true; };
    }

    api.get('/notes')
      .then(async ({ notes: summaries }) => Promise.all(summaries.map(async (item) => {
        const { note } = await api.get('/notes/' + item.id);
        return { id: note.id, title: note.title, body: note.body, updated_at: note.updated_at };
      })))
      .then((imported) => {
        if (cancelled) return;
        writeStoredNotes(storageKey, imported);
        setNotes(imported);
        if (imported.length) {
          setSelectedId(imported[0].id);
          setDraft(imported[0]);
          setMigrationNotice('Your earlier notes were copied to this device. A server backup remains.');
        }
        setStatus('Saved on this device');
      })
      .catch((err) => {
        if (!cancelled) setError('Could not load notes: ' + err.message);
      });

    return () => { cancelled = true; };
  }, [storageKey]);

  const flush = useCallback(() => {
    clearTimeout(timer.current);
    const edits = pending.current;
    if (!edits || !storageKey) return;
    pending.current = null;
    try {
      const current = readStoredNotes(storageKey) || [];
      const updatedAt = new Date().toISOString();
      const next = current.map((note) => String(note.id) === String(edits.id)
        ? { ...note, title: edits.title, body: edits.body, updated_at: updatedAt }
        : note);
      writeStoredNotes(storageKey, next);
      setNotes(next);
      setDraft({ ...edits, updated_at: updatedAt });
      setStatus('Saved on this device');
      setError('');
    } catch (err) {
      setError('This browser could not save the note: ' + err.message);
      setStatus('Not saved');
    }
  }, [storageKey]);

  useEffect(() => () => { flush(); }, [flush]);

  const visibleNotes = notes
    ? rankSmartMatches(notes, q, (note) => `${note.title} ${note.body}`)
    : [];

  const edit = (field) => (e) => {
    if (!draft) return;
    const next = { ...draft, [field]: e.target.value };
    setDraft(next);
    pending.current = next;
    setStatus('');
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, 800);
  };

  const select = (id) => {
    if (String(id) === String(selectedId)) return;
    flush();
    const note = (notes || []).find((item) => String(item.id) === String(id));
    if (!note) return;
    setSelectedId(id);
    setDraft(note);
    setStatus('Saved on this device');
  };

  const create = () => {
    if (!storageKey || notes === null) return;
    flush();
    try {
      const current = readStoredNotes(storageKey) || [];
      const id = globalThis.crypto?.randomUUID?.() || (Date.now() + '-' + Math.random().toString(16).slice(2));
      const note = { id, title: 'Untitled note', body: '', updated_at: new Date().toISOString() };
      const next = [note, ...current];
      writeStoredNotes(storageKey, next);
      setNotes(next);
      setSelectedId(id);
      setDraft(note);
      setStatus('Saved on this device');
      setError('');
    } catch (err) {
      setError('This browser could not create the note: ' + err.message);
    }
  };

  const remove = () => {
    if (!draft || !storageKey || !window.confirm('Delete "' + draft.title + '" from this device?')) return;
    clearTimeout(timer.current);
    pending.current = null;
    try {
      const rest = (readStoredNotes(storageKey) || []).filter((note) => String(note.id) !== String(draft.id));
      writeStoredNotes(storageKey, rest);
      setNotes(rest);
      setSelectedId(rest.length ? rest[0].id : null);
      setDraft(rest.length ? rest[0] : null);
      setStatus('Deleted from this device');
      setError('');
    } catch (err) {
      setError('This browser could not delete the note: ' + err.message);
    }
  };

  return (
    <section className="page notes-page">
      <h1>My notes</h1>
      <p className="muted small">Personal notes are saved in this browser on this device only; they do not sync between devices.</p>
      {migrationNotice && <p className="muted small">{migrationNotice}</p>}
      {error && <p className="error" role="alert">{error}</p>}

      <div className="notes-layout">
        <div className="card notes-list">
          <button className="btn" onClick={create} disabled={notes === null}>New note</button>
          <ExpandableSearch label="Search my notes" placeholder="Search my notes" value={q} onChange={setQ} suggestions={notes?.map((note) => note.title) || []} />
          {notes && visibleNotes.length === 0 && <p className="empty">{q ? 'No notes match your search.' : 'No notes yet.'}</p>}
          {visibleNotes.map((note) => (
            <button key={note.id} className={'nav' + (String(note.id) === String(selectedId) ? ' active' : '')} onClick={() => select(note.id)}>
              <span>{note.title}</span>
              {note.body && <span className="note-preview">{note.body.slice(0, 140)}</span>}
            </button>
          ))}
        </div>

        <div className="card notes-editor">
          {draft ? (
            <>
              <input className="in note-title" aria-label="Note title" value={draft.title} onChange={edit('title')} maxLength={150} />
              <textarea className="in" aria-label="Note text" rows={14} value={draft.body} onChange={edit('body')}
                placeholder="Start typing. Your note saves automatically on this device." maxLength={50000} />
              <div className="editor-bar">
                <span className="muted small" aria-live="polite">{status}</span>
                <button className="ghost danger" onClick={remove}>Delete note</button>
              </div>
            </>
          ) : (
              notes === null ? <LoadingSkeleton variant="rows" count={3} label="Loading notes" /> : <p className="empty">Select a note, or create a new one.</p>
          )}
        </div>
      </div>
    </section>
  );
}
