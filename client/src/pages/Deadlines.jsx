import { useQuickAction } from '../components/useQuickAction.js';
import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import Icon from '../components/Icon.jsx';
import { dueLabel } from '../format.js';
import { markActivityRead } from '../notifications.js';
import { usePageActivation } from '../components/usePageActivation.js';
import LoadingSkeleton from '../components/LoadingSkeleton.jsx';
import GlideTabs from '../components/GlideTabs.jsx';

const FILTERS = [['open', 'Open'], ['done', 'Done'], ['all', 'All']];
const EMPTY_FORM = { title: '', subject: '', due_date: '' };

export default function Deadlines() {
  const { user } = useAuth();
  const [deadlines, setDeadlines] = useState(null);
  const [officialDeadlines, setOfficialDeadlines] = useState(null);
  const [section, setSection] = useState('personal');
  const [filter, setFilter] = useState('open');
  const [form, setForm] = useState(EMPTY_FORM);
  const [officialForm, setOfficialForm] = useState(EMPTY_FORM);
  const [editingOfficial, setEditingOfficial] = useState(null);
  const [officialComposerOpen, setOfficialComposerOpen] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const composer = useRef(null);
  useQuickAction('add-deadline', () => { setSection('personal'); if (composer.current) composer.current.open = true; else setOpenPersonal(true); });
  const load = () => api.get('/deadlines').then((d) => setDeadlines(d.deadlines)).catch((e) => setError(e.message));
  const loadOfficial = () => api.get('/deadlines/official').then((d) => setOfficialDeadlines(d.deadlines)).catch((e) => setError(e.message));
  useEffect(() => {
    load();
    loadOfficial();
  }, []);
  usePageActivation('/deadlines', () => { load(); loadOfficial(); });

  const update = (field) => (e) => setForm({ ...form, [field]: e.target.value });
  const updateOfficial = (field) => (e) => setOfficialForm({ ...officialForm, [field]: e.target.value });

  const add = async (e) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      await api.post('/deadlines', { ...form, due_date: form.due_date || null });
      setForm(EMPTY_FORM);
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const saveOfficial = async (e) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const body = { ...officialForm, due_date: officialForm.due_date || null };
      if (editingOfficial) await api.put(`/deadlines/official/${editingOfficial.id}`, body);
      else await api.post('/deadlines/official', body);
      setOfficialForm(EMPTY_FORM);
      setEditingOfficial(null);
      setOfficialComposerOpen(false);
      await loadOfficial();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const editOfficial = (d) => {
    setEditingOfficial(d);
    setOfficialComposerOpen(true);
    setOfficialForm({ title: d.title, subject: d.subject || '', due_date: d.due_date || '' });
  };

  const toggle = async (d, official = false) => {
    setError('');
    try {
      if (official) {
        await api.patch(`/deadlines/official/${d.id}`, { done: !d.done });
        await loadOfficial();
      } else {
        await api.patch(`/deadlines/${d.id}`, { done: !d.done });
        await load();
      }
    } catch (err) {
      setError(err.message);
    }
  };

  const remove = async (d, official = false) => {
    if (!window.confirm(`Delete "${d.title}"${official ? ' for everyone' : ''}?`)) return;
    try {
      await api.del(official ? `/deadlines/official/${d.id}` : `/deadlines/${d.id}`);
      if (official) await loadOfficial();
      else setDeadlines((prev) => prev.filter((x) => x.id !== d.id));
    } catch (err) {
      setError(err.message);
    }
  };

  const shown = (section === 'official' ? officialDeadlines : deadlines) || [];
  const filtered = shown.filter((d) => filter === 'all' || (filter === 'done') === d.done);

  return (
    <section className="page deadlines-page">
      <h1>Assignments and deadlines</h1>

      <GlideTabs label="Deadline list" value={section}
        onChange={(next) => { setSection(next); if (next === 'official') markActivityRead('deadlines'); }}
        items={[{ value: 'personal', label: 'My deadlines' }, { value: 'official', label: 'Official deadlines' }]} />

      {section === 'personal' && (
        <details ref={composer} open={openPersonal || undefined} onToggle={(event) => setOpenPersonal(event.currentTarget.open)} className="card composer-disclosure deadline-compose-disclosure">
          <summary>
            <span className="composer-disclosure-copy">
              <strong>Add a personal deadline</strong>
              <span className="muted small">Keep track of an assignment or due date</span>
            </span>
            <span className="composer-disclosure-chevron" aria-hidden="true" />
          </summary>
        <form className="form-row deadline-compose-form" onSubmit={add}>
          <label className="field" style={{ flexBasis: 260 }}>What is due?
            <input className="in" value={form.title} onChange={update('title')} required maxLength={150} placeholder="e.g. Linked list problem set" />
          </label>
          <label className="field">Subject
            <input className="in" value={form.subject} onChange={update('subject')} maxLength={100} placeholder="Optional" />
          </label>
          <label className="field" style={{ flexBasis: 150 }}>Due date
            <input className="in" type="date" value={form.due_date} onChange={update('due_date')} />
          </label>
          <button className="btn" disabled={busy}>Add personal deadline</button>
        </form>
        </details>
      )}

      {section === 'official' && user?.isAdmin && (
        <details className="card composer-disclosure deadline-compose-disclosure" open={officialComposerOpen} onToggle={(event) => setOfficialComposerOpen(event.currentTarget.open)}>
          <summary>
            <span className="composer-disclosure-copy">
              <strong>{editingOfficial ? 'Edit official deadline' : 'Publish an official deadline'}</strong>
              <span className="muted small">Add a due date for students to see</span>
            </span>
            <span className="composer-disclosure-chevron" aria-hidden="true" />
          </summary>
        <form className="form-row deadline-compose-form" onSubmit={saveOfficial}>
          <label className="field" style={{ flexBasis: 260 }}>What is due?
            <input className="in" value={officialForm.title} onChange={updateOfficial('title')} required maxLength={150} placeholder="e.g. Lab report submission" />
          </label>
          <label className="field">Subject
            <input className="in" value={officialForm.subject} onChange={updateOfficial('subject')} maxLength={100} placeholder="Optional" />
          </label>
          <label className="field" style={{ flexBasis: 150 }}>Due date
            <input className="in" type="date" value={officialForm.due_date} onChange={updateOfficial('due_date')} />
          </label>
          <button className="btn" disabled={busy}>{editingOfficial ? 'Save changes' : 'Publish to class'}</button>
          {editingOfficial && <button type="button" className="ghost" onClick={() => { setEditingOfficial(null); setOfficialForm(EMPTY_FORM); setOfficialComposerOpen(false); }}>Cancel edit</button>}
        </form>
        </details>
      )}

      {section === 'official' && !user?.isAdmin && <p className="muted small">Official deadlines are published by admins. You can mark them done for your own account.</p>}
      {error && <p className="error" role="alert">{error}</p>}

      <div className="chips" role="group" aria-label="Filter deadlines">
        {FILTERS.map(([key, label]) => (
          <button key={key} className={`chip${filter === key ? ' on' : ''}`} onClick={() => setFilter(key)}>{label}</button>
        ))}
      </div>

      <section className="card">
        {((section === 'personal' && !deadlines) || (section === 'official' && !officialDeadlines)) && <LoadingSkeleton variant="rows" count={3} label="Loading deadlines" />}
        {((section === 'personal' && deadlines && filtered.length === 0) || (section === 'official' && officialDeadlines && filtered.length === 0)) && (
          <p className="empty">{filter === 'done' ? 'Nothing completed yet.' : section === 'official' ? 'No official deadlines have been published yet.' : 'Nothing here. Add your first deadline above.'}</p>
        )}
        {filtered.map((d) => {
          const due = dueLabel(d.due_date, d.done);
          return (
            <div className="row" key={d.id}>
              <button className={`cb${d.done ? ' on' : ''}`} onClick={() => toggle(d, section === 'official')}
                aria-label={`${d.done ? 'Mark not done' : 'Mark done'}: ${d.title}`}>
                <span>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12l4 4 10-10" /></svg>
                </span>
              </button>
              <div className="row-main">
                <div className={`row-title${d.done ? ' done' : ''}`}>{d.title}</div>
                {d.subject && <div className="muted small">{d.subject}</div>}
              </div>
              <span className={`tag ${due.tone}`}>{due.text}</span>
              {section === 'official' && user?.isAdmin && <button className="icon-btn" aria-label={`Edit ${d.title}`} onClick={() => editOfficial(d)}><Icon name="edit" /></button>}
              {(section === 'personal' || user?.isAdmin) && <button className="icon-btn" aria-label={`Delete ${d.title}`} onClick={() => remove(d, section === 'official')}><Icon name="trash" /></button>}
            </div>
          );
        })}
      </section>
    </section>
  );
}
