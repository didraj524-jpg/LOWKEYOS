import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { DAY_NAMES, timeRange, dueLabel } from '../format.js';
import { saveMyCourses, useMyCourses, normalizeSubject } from '../myCourses.js';

function subjectQuery(subject, extra = {}) {
  const params = new URLSearchParams({ subject, ...extra });
  return `?${params.toString()}`;
}

function isSameSubject(item, selected) {
  return normalizeSubject(item) === normalizeSubject(selected);
}

function SummarySection({ title, count, children, emptyText }) {
  return (
    <section className="card course-finder-section">
      <header className="course-finder-section-heading">
        <h2>{title}</h2>
        <span className="tag">{count}</span>
      </header>
      {count ? <div className="course-finder-list">{children}</div> : <p className="empty">{emptyText}</p>}
    </section>
  );
}

export default function MyCourses() {
  const { user } = useAuth();
  const savedCourses = useMyCourses(user?.id);
  const [subjects, setSubjects] = useState([]);
  const [selectedSubject, setSelectedSubject] = useState(() => savedCourses[0] || '');
  const [courseData, setCourseData] = useState(null);
  const [search, setSearch] = useState('');
  const [loadingSubjects, setLoadingSubjects] = useState(true);
  const [loadingContent, setLoadingContent] = useState(false);
  const [error, setError] = useState('');
  const [contentError, setContentError] = useState('');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    setSelectedSubject((current) => current === (savedCourses[0] || '') ? current : (savedCourses[0] || ''));
  }, [savedCourses]);

  useEffect(() => {
    let active = true;
    api.get('/syllabi/subjects')
      .then(({ subjects: available }) => {
        if (!active) return;
        const names = new Map();
        [...(available || []), ...savedCourses].forEach((name) => {
          const label = String(name || '').trim().replace(/\s+/g, ' ');
          const key = normalizeSubject(label);
          if (key && !names.has(key)) names.set(key, label);
        });
        setSubjects([...names.values()].sort((a, b) => a.localeCompare(b)));
        setError('');
      })
      .catch((err) => { if (active) setError(err.message || 'Could not load subjects.'); })
      .finally(() => { if (active) setLoadingSubjects(false); });
    return () => { active = false; };
  }, [user?.id]);

  useEffect(() => {
    if (!savedCourses.length) return;
    setSubjects((current) => {
      const names = new Map(current.map((name) => [normalizeSubject(name), name]));
      savedCourses.forEach((name) => { if (!names.has(normalizeSubject(name))) names.set(normalizeSubject(name), name); });
      return [...names.values()].sort((a, b) => a.localeCompare(b));
    });
  }, [savedCourses]);

  useEffect(() => {
    if (!selectedSubject) {
      setCourseData(null);
      setLoadingContent(false);
      return undefined;
    }
    let active = true;
    setCourseData(null);
    setContentError('');
    setLoadingContent(true);
    const encodedSubject = encodeURIComponent(selectedSubject);
    const requests = [
      api.get('/timetable'),
      api.get('/timetable/official'),
      api.get('/syllabi'),
      api.get(`/resources?subject=${encodedSubject}`),
      api.get(`/questions?subject=${encodedSubject}`),
      api.get('/deadlines'),
      api.get('/deadlines/official'),
    ];
    Promise.allSettled(requests).then((results) => {
      if (!active) return;
      const value = (index, key) => results[index].status === 'fulfilled' ? results[index].value[key] || [] : [];
      const bySubject = (items) => items.filter((item) => isSameSubject(item.subject, selectedSubject));
      setCourseData({
        personalSlots: bySubject(value(0, 'slots')).map((slot) => ({ ...slot, schedule: 'personal' })),
        officialSlots: bySubject(value(1, 'slots')).map((slot) => ({ ...slot, schedule: 'official' })),
        syllabi: bySubject(value(2, 'syllabi')),
        resources: bySubject(value(3, 'resources')),
        questions: bySubject(value(4, 'questions')),
        personalDeadlines: bySubject(value(5, 'deadlines')),
        officialDeadlines: bySubject(value(6, 'deadlines')),
      });
      const failed = results.filter((result) => result.status === 'rejected').length;
      setContentError(failed ? 'Some course information could not load. Try Refresh to check again.' : '');
      setLoadingContent(false);
    });
    return () => { active = false; };
  }, [selectedSubject, reload]);

  const visible = useMemo(() => {
    if (!courseData) return null;
    const needle = search.trim().toLocaleLowerCase();
    const keep = (item, text) => !needle || text.toLocaleLowerCase().includes(needle);
    const schedule = [...courseData.personalSlots, ...courseData.officialSlots]
      .filter((slot) => keep(slot, `${slot.subject} ${slot.room} ${slot.kind} ${slot.schedule}`))
      .sort((a, b) => a.day - b.day || a.start_time.localeCompare(b.start_time));
    return {
      schedule,
      syllabi: courseData.syllabi.filter((entry) => keep(entry, `${entry.subject} ${entry.exam_type} ${entry.content_text || ''} ${entry.file_name || ''}`)),
      resources: courseData.resources.filter((resource) => keep(resource, `${resource.title} ${resource.kind} ${resource.chapter || ''} ${resource.year || ''}`)),
      questions: courseData.questions.filter((question) => keep(question, `${question.subject} ${question.body} ${question.author_name}`)),
      deadlines: [
        ...courseData.personalDeadlines.map((deadline) => ({ ...deadline, scope: 'personal' })),
        ...courseData.officialDeadlines.map((deadline) => ({ ...deadline, scope: 'official' })),
      ].filter((deadline) => keep(deadline, `${deadline.title} ${deadline.subject} ${deadline.scope}`)),
    };
  }, [courseData, search]);

  const chooseSubject = (event) => {
    const value = event.target.value;
    setSelectedSubject(value);
    setSearch('');
    saveMyCourses(user?.id, value ? [value] : []);
  };

  const refresh = async () => {
    setLoadingSubjects(true);
    try {
      const { subjects: available } = await api.get('/syllabi/subjects');
      const names = new Map();
      [...(available || []), ...savedCourses].forEach((name) => {
        const label = String(name || '').trim().replace(/\s+/g, ' ');
        const key = normalizeSubject(label);
        if (key && !names.has(key)) names.set(key, label);
      });
      setSubjects([...names.values()].sort((a, b) => a.localeCompare(b)));
      setError('');
    } catch (err) {
      setError(err.message || 'Could not refresh subjects.');
    } finally {
      setLoadingSubjects(false);
    }
    if (selectedSubject) setReload((current) => current + 1);
  };

  const subjectParam = selectedSubject ? encodeURIComponent(selectedSubject) : '';
  const total = visible ? visible.schedule.length + visible.syllabi.length + visible.resources.length
    + visible.questions.length + visible.deadlines.length : 0;

  return (
    <section className="page my-courses-page">
      <header className="page-header">
        <div>
          <p className="eyebrow">Course finder</p>
          <h1>My courses</h1>
          <p className="muted">Choose a subject to see its timetable, syllabus, PYQs, questions, and deadlines together.</p>
        </div>
        <button className="ghost" type="button" onClick={refresh} disabled={loadingSubjects || loadingContent}>Refresh</button>
      </header>

      <section className="card course-finder-picker">
        <label className="field">Choose a subject
          <select className="in" value={selectedSubject} onChange={chooseSubject} disabled={loadingSubjects}>
            <option value="">{loadingSubjects ? 'Loading subjects…' : 'Select a subject'}</option>
            {subjects.map((subject) => <option key={normalizeSubject(subject)} value={subject}>{subject}</option>)}
          </select>
        </label>
        {selectedSubject && <p className="muted small">Showing everything we found for <strong>{selectedSubject}</strong>. The selected subject is remembered on this device.</p>}
      </section>

      {error && <p className="notice error" role="alert">{error}</p>}
      {contentError && <p className="notice error" role="alert">{contentError}</p>}

      {!selectedSubject && <section className="card empty">Choose a subject above to see all related course material in one place.</section>}
      {loadingContent && <section className="card" role="status"><p className="muted">Finding course material…</p></section>}
      {selectedSubject && !loadingContent && courseData && (
        <>
          <div className="course-finder-results-heading">
            <div><h2>{selectedSubject}</h2><p className="muted small">{total} related {total === 1 ? 'item' : 'items'}</p></div>
            <label className="field course-finder-search">Search this course
              <input className="in" type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search classes, files, or questions…" />
            </label>
          </div>

          <SummarySection title="Timetable" count={visible.schedule.length} emptyText="No timetable entries for this subject yet.">
            {visible.schedule.map((slot) => (
              <Link className="course-finder-item" key={`${slot.schedule}-${slot.id}`} to={`/timetable?section=${slot.schedule}&day=${slot.day}#timetable-slot-${slot.id}`}>
                <span className="course-finder-item-title">{DAY_NAMES[slot.day]} · {timeRange(slot.start_time, slot.end_time)}</span>
                <span className="muted small">{slot.kind}{slot.room ? ` · ${slot.room}` : ''} · {slot.schedule === 'official' ? 'Official timetable' : 'My timetable'}</span>
              </Link>
            ))}
          </SummarySection>

          <SummarySection title="Syllabus" count={visible.syllabi.length} emptyText="No syllabus has been published for this subject yet.">
            {visible.syllabi.map((entry) => (
              <Link className="course-finder-item" key={entry.id} to={`/syllabus${subjectQuery(selectedSubject, { entry: entry.id })}`}>
                <span className="course-finder-item-title">{entry.exam_type === 'midterm' ? 'Midterm' : 'Endterm'} syllabus</span>
                <span className="muted small">{entry.has_image ? entry.file_name || 'Image syllabus' : 'Text syllabus'} · Updated {new Date(entry.updated_at).toLocaleDateString()}</span>
              </Link>
            ))}
          </SummarySection>

          <SummarySection title="Notes and PYQs" count={visible.resources.length} emptyText="No shared notes or PYQs for this subject yet.">
            {visible.resources.map((resource) => (
              <Link className="course-finder-item" key={resource.id} to={`/library${subjectQuery(selectedSubject, { kind: resource.kind, open: resource.id })}`}>
                <span className="course-finder-item-title">{resource.title}</span>
                <span className="muted small">{resource.kind}{resource.chapter ? ` · ${resource.chapter}` : ''}{resource.year ? ` · ${resource.year}` : ''} · {resource.file_name}</span>
              </Link>
            ))}
          </SummarySection>

          <SummarySection title="Course Q&A" count={visible.questions.length} emptyText="No questions for this subject yet.">
            {visible.questions.map((question) => (
              <Link className="course-finder-item" key={question.id} to={`/questions${subjectQuery(selectedSubject)}#question-${question.id}`}>
                <span className="course-finder-item-title">{question.body}</span>
                <span className="muted small">{question.status === 'resolved' ? 'Resolved' : 'Open'} · {question.answers?.length || 0} {(question.answers?.length || 0) === 1 ? 'answer' : 'answers'} · {question.author_name}</span>
              </Link>
            ))}
          </SummarySection>

          <SummarySection title="Deadlines" count={visible.deadlines.length} emptyText="No personal or official deadlines are tagged with this subject yet.">
            {visible.deadlines.map((deadline) => {
              const due = dueLabel(deadline.due_date, deadline.done);
              return (
                <Link className="course-finder-item" key={`${deadline.scope}-${deadline.id}`} to={`/deadlines?scope=${deadline.scope}&subject=${subjectParam}#deadline-${deadline.id}`}>
                  <span className="course-finder-item-title">{deadline.title}</span>
                  <span className="muted small">{deadline.scope === 'official' ? 'Official' : 'Personal'} · {due.text}{deadline.done ? ' · Done' : ''}</span>
                </Link>
              );
            })}
          </SummarySection>
        </>
      )}
    </section>
  );
}
