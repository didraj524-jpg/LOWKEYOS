import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { markActivityRead } from '../notifications.js';
import { getOfflineTimetable, saveOfflineTimetable } from '../offline.js';
import { usePageActivation } from '../components/usePageActivation.js';
import Icon from '../components/Icon.jsx';
import { useLocation, useSearchParams } from 'react-router-dom';
import { DAYS, DAY_NAMES, timeRange, todayIndex } from '../format.js';

const KINDS = ['Lecture', 'Lab', 'Tutorial'];

// The add/edit form. `slot` is the class being edited, or null when adding a new one.
function SlotForm({ slot, defaultDay, official, onSaved, onCancel }) {
  const [form, setForm] = useState({
    day: slot?.day ?? defaultDay,
    start_time: slot?.start_time ?? '09:00',
    end_time: slot?.end_time ?? '10:00',
    subject: slot?.subject ?? '',
    room: slot?.room ?? '',
    kind: slot?.kind ?? 'Lecture',
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const update = (field) => (e) => setForm({ ...form, [field]: e.target.value });

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const body = { ...form, day: Number(form.day) };
      const base = official ? '/timetable/official' : '/timetable';
      const data = slot ? await api.put(`${base}/${slot.id}`, body) : await api.post(base, body);
      onSaved(data.slot);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <form className="card" onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <h2>{slot ? 'Edit class' : 'Add a class'}</h2>
      <div className="form-row">
        <label className="field" style={{ flexBasis: 240 }}>Subject
          <input className="in" value={form.subject} onChange={update('subject')} required maxLength={100} autoFocus />
        </label>
        <label className="field">Room
          <input className="in" value={form.room} onChange={update('room')} maxLength={50} placeholder="e.g. LH-2" />
        </label>
      </div>
      <div className="form-row">
        <label className="field">Day
          <select className="in" value={form.day} onChange={update('day')}>
            {DAY_NAMES.map((name, i) => <option key={name} value={i}>{name}</option>)}
          </select>
        </label>
        <label className="field">Type
          <select className="in" value={form.kind} onChange={update('kind')}>
            {KINDS.map((k) => <option key={k}>{k}</option>)}
          </select>
        </label>
        <label className="field">Starts
          <input className="in" type="time" value={form.start_time} onChange={update('start_time')} required />
        </label>
        <label className="field">Ends
          <input className="in" type="time" value={form.end_time} onChange={update('end_time')} required />
        </label>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="form-row">
        <button className="btn" disabled={busy}>{slot ? 'Save changes' : 'Add class'}</button>
        <button type="button" className="ghost" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

export default function Timetable() {
  const { user, offlineMode } = useAuth();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const [personalSlots, setPersonalSlots] = useState(null);
  const [officialSlots, setOfficialSlots] = useState(null);
  const [usingSavedSchedule, setUsingSavedSchedule] = useState(false);
  const [scheduleNotice, setScheduleNotice] = useState('');
  const [section, setSection] = useState('personal');
  const [day, setDay] = useState(todayIndex());
  const [editing, setEditing] = useState(null); // null | 'new' | a slot object
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [copying, setCopying] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const sectionParam = searchParams.get('section');
    const rawDay = searchParams.get('day');
    const dayParam = rawDay === null ? NaN : Number(rawDay);
    if (sectionParam === 'official' || sectionParam === 'personal') setSection(sectionParam);
    if (Number.isInteger(dayParam) && dayParam >= 0 && dayParam < DAY_NAMES.length) setDay(dayParam);
  }, [searchParams]);

  useEffect(() => {
    if (!user?.id) return undefined;
    let active = true;
    const restoreSavedSchedule = () => {
      const cached = getOfflineTimetable(user.id);
      if (cached) {
        setPersonalSlots(cached.personalSlots);
        setOfficialSlots(cached.officialSlots);
        setScheduleNotice(`Showing the read-only timetable saved on this device${cached.savedAt ? ` on ${new Date(cached.savedAt).toLocaleString()}` : ''}. It may be out of date.`);
      } else {
        setPersonalSlots((previous) => previous || []);
        setOfficialSlots((previous) => previous || []);
        setScheduleNotice('No timetable is saved on this device yet. Connect to the internet and open this page once to make it available offline.');
      }
      setUsingSavedSchedule(true);
      setError('');
    };

    if (offlineMode) {
      restoreSavedSchedule();
      return () => { active = false; };
    }

    setError('');
    Promise.all([api.get('/timetable'), api.get('/timetable/official')])
      .then(([personal, official]) => {
        if (!active) return;
        setPersonalSlots(personal.slots);
        setOfficialSlots(official.slots);
        setUsingSavedSchedule(false);
        setScheduleNotice('');
        saveOfflineTimetable(user.id, personal.slots, official.slots);
      })
      .catch((err) => {
        if (!active) return;
        if (getOfflineTimetable(user.id)) restoreSavedSchedule();
        else setError(err.message);
      });

    return () => { active = false; };
  }, [user?.id, offlineMode, reload]);
  usePageActivation('/timetable', () => setReload((current) => current + 1));

  const sortSlots = (list) => [...list].sort((a, b) => a.day - b.day || a.start_time.localeCompare(b.start_time));

  const slots = section === 'official' ? officialSlots : personalSlots;
  const readOnly = offlineMode || usingSavedSchedule;

  useEffect(() => {
    if (!location.hash || !slots) return undefined;
    const timer = window.setTimeout(() => document.querySelector(location.hash)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 80);
    return () => window.clearTimeout(timer);
  }, [location.hash, slots, section, day]);

  const handleSaved = (saved) => {
    const updated = sortSlots([...slots.filter((s) => s.id !== saved.id), saved]);
    const nextPersonal = section === 'personal' ? updated : personalSlots;
    const nextOfficial = section === 'official' ? updated : officialSlots;
    setPersonalSlots(nextPersonal);
    setOfficialSlots(nextOfficial);
    saveOfflineTimetable(user.id, nextPersonal, nextOfficial);
    setDay(saved.day);
    setEditing(null);
  };

  const copyOfficialSchedule = async () => {
    setError('');
    setNotice('');
    setCopying(true);
    try {
      const result = await api.post('/timetable/clone-official', {});
      setPersonalSlots(result.slots);
      saveOfflineTimetable(user.id, result.slots, officialSlots);
      setSection('personal');
      setEditing(null);
      setNotice(result.addedCount > 0
        ? `Copied ${result.addedCount} ${result.addedCount === 1 ? 'class' : 'classes'} to your timetable.`
        : 'Your timetable already contains all official classes.');
    } catch (err) {
      setError(err.message);
    } finally {
      setCopying(false);
    }
  };

  const remove = async (slot) => {
    if (!window.confirm(`Remove ${slot.subject} from ${DAY_NAMES[slot.day]}?`)) return;
    try {
      const base = section === 'official' ? '/timetable/official' : '/timetable';
      await api.del(`${base}/${slot.id}`);
      const updated = slots.filter((s) => s.id !== slot.id);
      const nextPersonal = section === 'personal' ? updated : personalSlots;
      const nextOfficial = section === 'official' ? updated : officialSlots;
      setPersonalSlots(nextPersonal);
      setOfficialSlots(nextOfficial);
      saveOfflineTimetable(user.id, nextPersonal, nextOfficial);
    } catch (err) {
      setError(err.message);
    }
  };

  if (!personalSlots || !officialSlots) return error ? <p className="error" role="alert">{error}</p> : <p className="muted">Loading…</p>;

  const todays = slots.filter((s) => s.day === day);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Timetable</h1>
          <p className="muted">Switch between your own schedule and the official class schedule.</p>
        </div>
        <div className="timetable-header-actions">
          {section === 'official' && officialSlots.length > 0 && !readOnly && (
            <button className="ghost" type="button" onClick={copyOfficialSchedule} disabled={copying}>
              {copying ? 'Copying…' : 'Copy to my timetable'}
            </button>
          )}
          {!readOnly && (section === 'personal' || user?.isAdmin) && <button className="btn" onClick={() => setEditing('new')}>Add a class</button>}
        </div>
      </div>

      {scheduleNotice && <p className="offline-notice" role="status">{scheduleNotice}</p>}
      {notice && <p className="success" role="status">{notice}</p>}
      {error && <p className="error" role="alert">{error}</p>}

      <div className="chips" role="tablist" aria-label="Timetable type">
        <button role="tab" aria-selected={section === 'personal'} className={`chip${section === 'personal' ? ' on' : ''}`} onClick={() => { setSection('personal'); setEditing(null); }}>My timetable</button>
        <button role="tab" aria-selected={section === 'official'} className={`chip${section === 'official' ? ' on' : ''}`} onClick={() => { setSection('official'); markActivityRead('timetable'); setEditing(null); }}>Official timetable</button>
      </div>

      {section === 'official' && !user?.isAdmin && <p className="muted small">This is the shared schedule managed by admins.</p>}

      {editing && !readOnly && (
        <SlotForm
          key={editing === 'new' ? 'new' : editing.id}
          slot={editing === 'new' ? null : editing}
          defaultDay={day}
          official={section === 'official'}
          onSaved={handleSaved}
          onCancel={() => setEditing(null)}
        />
      )}

      <div className="chips" role="tablist" aria-label="Day of the week">
        {DAYS.map((name, i) => {
          const count = slots.filter((s) => s.day === i).length;
          return (
            <button key={name} role="tab" aria-selected={day === i} className={`chip${day === i ? ' on' : ''}`} onClick={() => setDay(i)}>
              {name}{count > 0 && <span style={{ opacity: 0.7 }}> {count}</span>}
            </button>
          );
        })}
      </div>

      <section className="card">
        {todays.length === 0 && (
          <div className="timetable-empty">
            <p className="empty">No {section === 'official' ? 'official' : 'personal'} classes on {DAY_NAMES[day]}.</p>
            {section === 'personal' && personalSlots.length === 0 && officialSlots.length > 0 && !readOnly && (
              <button className="ghost" type="button" onClick={copyOfficialSchedule} disabled={copying}>
                {copying ? 'Copying…' : 'Copy official schedule to my timetable'}
              </button>
            )}
          </div>
        )}
        {todays.map((c) => (
          <div className="row" key={c.id} id={`timetable-slot-${c.id}`}>
            <div className="row-time">{timeRange(c.start_time, c.end_time)}</div>
            <div className="row-main">
              <div className="row-title" style={{ fontSize: 17 }}>{c.subject}</div>
              {c.room && <div className="muted small">Room {c.room}</div>}
            </div>
            <span className="tag">{c.kind}</span>
            {!readOnly && (section === 'personal' || user?.isAdmin) && (
              <>
                <button className="icon-btn" aria-label={`Edit ${c.subject}`} onClick={() => setEditing(c)}><Icon name="edit" /></button>
                <button className="icon-btn" aria-label={`Remove ${c.subject}`} onClick={() => remove(c)}><Icon name="trash" /></button>
              </>
            )}
          </div>
        ))}
      </section>
    </>
  );
}
