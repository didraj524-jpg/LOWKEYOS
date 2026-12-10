import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { saveMyCourses, useMyCourses, normalizeSubject } from '../myCourses.js';

const SOURCE_REQUESTS = [
  ['Timetable', ['/timetable', '/timetable/official']],
  ['Syllabus', ['/syllabi']],
  ['Shared files', ['/resources/folders']],
];

export default function MyCourses() {
  const { user } = useAuth();
  const savedCourses = useMyCourses(user?.id);
  const [subjects, setSubjects] = useState([]);
  const [draft, setDraft] = useState(() => new Set(savedCourses));
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => setDraft(new Set(savedCourses)), [savedCourses]);

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      const responses = await Promise.allSettled(SOURCE_REQUESTS.flatMap(([, endpoints]) => endpoints).map((path) => api.get(path)));
      if (!active) return;
      const names = new Map();
      const add = (name, source) => {
        const label = String(name || '').trim().replace(/\s+/g, ' ');
        const key = normalizeSubject(label);
        if (!key) return;
        if (!names.has(key)) names.set(key, { name: label, sources: new Set() });
        names.get(key).sources.add(source);
      };
      const paths = SOURCE_REQUESTS.flatMap(([, endpoints]) => endpoints);
      const sourceFor = (path) => path.startsWith('/timetable') ? 'Timetable'
        : path === '/syllabi' ? 'Syllabus' : 'Shared files';

      responses.forEach((result, index) => {
        if (result.status !== 'fulfilled') return;
        const path = paths[index];
        const source = sourceFor(path);
        const data = result.value;
        if (path.startsWith('/timetable')) (data.slots || []).forEach((slot) => add(slot.subject, source));
        else if (path === '/syllabi') (data.syllabi || []).forEach((entry) => add(entry.subject, source));
        else (data.folders || []).forEach((folder) => add(folder.subject, source));
      });

      savedCourses.forEach((name) => add(name, 'Already selected'));
      setSubjects([...names.values()].map((entry) => ({ ...entry, sources: [...entry.sources] }))
        .sort((a, b) => a.name.localeCompare(b.name)));
      const failures = responses.filter((result) => result.status === 'rejected').length;
      setError(failures === responses.length ? 'Could not load course names. Check your connection and try again.'
        : failures ? 'Some course lists could not load. The available subjects are still shown.' : '');
      setLoading(false);
    };
    load();
    return () => { active = false; };
  }, [savedCourses]);

  const filteredSubjects = useMemo(() => subjects.filter((subject) =>
    subject.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())), [subjects, search]);
  const selectedCount = draft.size;

  const toggle = (name) => {
    setDraft((current) => {
      const next = new Set(current);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
    setNotice('');
  };

  const save = () => {
    saveMyCourses(user?.id, [...draft]);
    setNotice(`Saved ${selectedCount} ${selectedCount === 1 ? 'course' : 'courses'}. Your timetable, syllabus, and PYQ views now use this selection by default.`);
  };

  return (
    <section className="page my-courses-page">
      <header className="page-header">
        <div>
          <p className="eyebrow">Personalize CampusOS</p>
          <h1>My courses</h1>
          <p className="muted">Choose your subjects once. Your timetable, syllabus, and PYQs can then focus on these courses.</p>
        </div>
        <Link className="ghost" to="/timetable">Open timetable</Link>
      </header>

      {error && <p className="notice error" role="alert">{error}</p>}
      {notice && <p className="notice success" role="status">{notice}</p>}

      <section className="card my-courses-picker">
        <div className="my-courses-toolbar">
          <p className="muted small">Selected: <strong>{selectedCount}</strong></p>
          <div className="row-actions">
            <button type="button" className="ghost" onClick={() => { setDraft(new Set(subjects.map((subject) => subject.name))); setNotice(''); }} disabled={!subjects.length}>Select all</button>
            <button type="button" className="ghost" onClick={() => { setDraft(new Set()); setNotice(''); }} disabled={!selectedCount}>Clear selection</button>
          </div>
        </div>

        <label className="field my-courses-search">Find a subject
          <input className="in" type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search subjects…" />
        </label>

        {loading && <p className="muted" role="status">Finding subjects from your timetable, published syllabi, and shared files…</p>}
        {!loading && !filteredSubjects.length && (
          <p className="empty">{subjects.length ? 'No subjects match that search.' : 'No subjects found yet. Subjects appear here after they are added to a timetable, syllabus, or shared file folder.'}</p>
        )}
        {!!filteredSubjects.length && (
          <div className="my-courses-list">
            {filteredSubjects.map((subject) => {
              const checked = [...draft].some((selected) => normalizeSubject(selected) === normalizeSubject(subject.name));
              return (
                <label className="my-course-option" key={normalizeSubject(subject.name)}>
                  <input type="checkbox" checked={checked} onChange={() => toggle(subject.name)} />
                  <span className="my-course-option-name">{subject.name}</span>
                  <span className="my-course-sources">{subject.sources.join(' · ')}</span>
                </label>
              );
            })}
          </div>
        )}

        <div className="my-courses-save-row">
          <span className="muted small">Saved on this device for your account. You can change this anytime.</span>
          <button className="btn" type="button" onClick={save} disabled={loading}>Save my courses</button>
        </div>
      </section>

      <section className="card my-courses-help">
        <h2>Where your selection applies</h2>
        <ul>
          <li><Link to="/timetable">Timetable</Link> — focus the schedule on your chosen courses.</li>
          <li><Link to="/syllabus">Syllabus</Link> — filter published midterm and endterm syllabi.</li>
          <li><Link to="/library">Notes and PYQs</Link> — filter PYQ files while keeping notes available.</li>
        </ul>
        <p className="muted small">You can switch to all subjects on each page whenever you need to browse beyond your selection.</p>
      </section>
    </section>
  );
}
