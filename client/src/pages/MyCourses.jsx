import { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { DAY_NAMES, timeRange, dueLabel } from '../format.js';
import { saveMyCourses, useMyCourses, normalizeSubject } from '../myCourses.js';
import FilePreviewModal from '../components/FilePreviewModal.jsx';
import CourseDetailModal from '../components/CourseDetailModal.jsx';
import LoadingSkeleton from '../components/LoadingSkeleton.jsx';
import ExpandableSearch from '../components/ExpandableSearch.jsx';
import { rankSmartMatches } from '../search.js';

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
  const [detail, setDetail] = useState(null);
  const [filePreview, setFilePreview] = useState(null);
  const [openingItemId, setOpeningItemId] = useState('');

  useEffect(() => {
    setSelectedSubject((current) => current === (savedCourses[0] || '') ? current : (savedCourses[0] || ''));
  }, [savedCourses]);

  useEffect(() => () => {
    if (detail?.diagramUrl?.startsWith('blob:')) URL.revokeObjectURL(detail.diagramUrl);
  }, [detail?.diagramUrl]);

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
      setContentError(failed ? 'Some course information could not load. Try again to reload the course information.' : '');
      setLoadingContent(false);
    });
    return () => { active = false; };
  }, [selectedSubject, reload]);

  const visible = useMemo(() => {
    if (!courseData) return null;
    const find = (items, getText) => rankSmartMatches(items, search, getText);
    const schedule = find([...courseData.personalSlots, ...courseData.officialSlots], (slot) => `${slot.subject} ${slot.room} ${slot.kind} ${slot.schedule}`)
      .sort((a, b) => a.day - b.day || a.start_time.localeCompare(b.start_time));
    return {
      schedule,
      syllabi: find(courseData.syllabi, (entry) => `${entry.subject} ${entry.exam_type} ${entry.content_text || ''} ${entry.file_name || ''}`),
      resources: find(courseData.resources, (resource) => `${resource.title} ${resource.kind} ${resource.chapter || ''} ${resource.year || ''}`),
      questions: find(courseData.questions, (question) => `${question.subject} ${question.body} ${question.author_name}`),
      deadlines: find([
        ...courseData.personalDeadlines.map((deadline) => ({ ...deadline, scope: 'personal' })),
        ...courseData.officialDeadlines.map((deadline) => ({ ...deadline, scope: 'official' })),
      ], (deadline) => `${deadline.title} ${deadline.subject} ${deadline.scope}`),
    };
  }, [courseData, search]);

  const chooseSubject = (event) => {
    const value = event.target.value;
    setSelectedSubject(value);
    setSearch('');
    saveMyCourses(user?.id, value ? [value] : []);
  };

  const openFilePreview = async (kind, item) => {
    const itemId = `${kind}-${item.id}`;
    setOpeningItemId(itemId);
    setContentError('');
    try {
      let url;
      let version;
      let name;
      let contentType;
      let download;
      if (kind === 'resource') {
        url = `/resources/${item.id}/download?inline=true`;
        version = `${item.created_at}:${item.size_bytes}:${item.file_name}`;
        name = item.file_name;
        contentType = item.mime_type;
        download = () => api.download(`/resources/${item.id}/download`, item.file_name);
      } else {
        url = `/syllabi/${item.id}/image`;
        version = item.updated_at;
        name = item.file_name || `${item.subject} syllabus`;
        contentType = item.file_type || 'image/png';
        const subjectSlug = item.subject.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'subject';
        const term = item.exam_type === 'midterm' ? 'Midterm' : 'Endterm';
        download = () => api.download(`/syllabi/${item.id}/download`, item.file_name || `${subjectSlug}-${term}-Syllabus.png`);
      }
      const blobUrl = await api.previewUrl(url, { version });
      setDetail(null);
      setFilePreview({ blobUrl, name, contentType, download });
    } catch (err) {
      setContentError(err.message || 'Could not open this file.');
    } finally {
      setOpeningItemId('');
    }
  };

  const openItem = async (kind, item) => {
    if (kind === 'resource') return openFilePreview('resource', item);
    if (kind === 'syllabus' && item.has_image) return openFilePreview('syllabus', item);
    if (kind === 'question' && item.has_image) {
      const itemId = `question-${item.id}`;
      setOpeningItemId(itemId);
      setContentError('');
      try {
        const diagramUrl = await api.previewUrl(`/questions/${item.id}/image`, {
          version: `${item.created_at}:${item.image_bytes || ''}`,
        });
        setDetail({ kind, item, diagramUrl });
      } catch (err) {
        setContentError(err.message || 'Could not open this question diagram.');
        setDetail({ kind, item });
      } finally {
        setOpeningItemId('');
      }
      return;
    }
    setDetail({ kind, item });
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
      {(error || contentError) && <button className="ghost" type="button" onClick={refresh} disabled={loadingSubjects || loadingContent}>Try again</button>}

      {!selectedSubject && <section className="card empty">Choose a subject above to see all related course material in one place.</section>}
      {loadingContent && <LoadingSkeleton label="Finding course material" />}
      {selectedSubject && !loadingContent && courseData && (
        <>
          <div className="course-finder-results-heading">
            <div><h2>{selectedSubject}</h2><p className="muted small">{total} related {total === 1 ? 'item' : 'items'}</p></div>
            <label className="field course-finder-search">Search this course
              <ExpandableSearch label="Search this course" value={search} onChange={setSearch} placeholder="Search classes, files, or questions…" suggestions={[
                ...courseData.resources.map((resource) => resource.title),
                ...courseData.syllabi.map((entry) => `${entry.subject} ${entry.exam_type}`),
                ...courseData.questions.map((question) => question.body.slice(0, 96)),
                ...courseData.personalSlots.map((slot) => slot.subject),
                ...courseData.officialSlots.map((slot) => slot.subject),
              ]} />
            </label>
          </div>

          <SummarySection title="Timetable" count={visible.schedule.length} emptyText="No timetable entries for this subject yet.">
            {visible.schedule.map((slot) => (
              <button className="course-finder-item" type="button" key={`${slot.schedule}-${slot.id}`} onClick={() => openItem('schedule', slot)} disabled={Boolean(openingItemId)}>
                <span className="course-finder-item-title">{DAY_NAMES[slot.day]} · {timeRange(slot.start_time, slot.end_time)}</span>
                <span className="muted small">{slot.kind}{slot.room ? ` · ${slot.room}` : ''} · {slot.schedule === 'official' ? 'Official timetable' : 'My timetable'}</span>
              </button>
            ))}
          </SummarySection>

          <SummarySection title="Syllabus" count={visible.syllabi.length} emptyText="No syllabus has been published for this subject yet.">
            {visible.syllabi.map((entry) => (
              <button className="course-finder-item" type="button" key={entry.id} onClick={() => openItem('syllabus', entry)} disabled={Boolean(openingItemId)}>
                <span className="course-finder-item-title">{entry.exam_type === 'midterm' ? 'Midterm' : 'Endterm'} syllabus</span>
                <span className="muted small">{entry.has_image ? entry.file_name || 'Image syllabus' : 'Text syllabus'} · Updated {new Date(entry.updated_at).toLocaleDateString()}</span>
              </button>
            ))}
          </SummarySection>

          <SummarySection title="Notes and PYQs" count={visible.resources.length} emptyText="No shared notes or PYQs for this subject yet.">
            {visible.resources.map((resource) => (
              <button className="course-finder-item" type="button" key={resource.id} onClick={() => openItem('resource', resource)} disabled={Boolean(openingItemId)}>
                <span className="course-finder-item-title">{resource.title}</span>
                <span className="muted small">{resource.kind}{resource.chapter ? ` · ${resource.chapter}` : ''}{resource.year ? ` · ${resource.year}` : ''} · {resource.file_name}</span>
                {openingItemId === `resource-${resource.id}` && <span className="muted small" role="status">Opening preview…</span>}
              </button>
            ))}
          </SummarySection>

          <SummarySection title="Course Q&A" count={visible.questions.length} emptyText="No questions for this subject yet.">
            {visible.questions.map((question) => (
              <button className="course-finder-item" type="button" key={question.id} onClick={() => openItem('question', question)} disabled={Boolean(openingItemId)}>
                <span className="course-finder-item-title">{question.body}</span>
                <span className="muted small">{question.status === 'resolved' ? 'Resolved' : 'Open'} · {question.answers?.length || 0} {(question.answers?.length || 0) === 1 ? 'answer' : 'answers'} · {question.author_name}</span>
                {openingItemId === `question-${question.id}` && <span className="muted small" role="status">Opening question…</span>}
              </button>
            ))}
          </SummarySection>

          <SummarySection title="Deadlines" count={visible.deadlines.length} emptyText="No personal or official deadlines are tagged with this subject yet.">
            {visible.deadlines.map((deadline) => {
              const due = dueLabel(deadline.due_date, deadline.done);
              return (
                <button className="course-finder-item" type="button" key={`${deadline.scope}-${deadline.id}`} onClick={() => openItem('deadline', deadline)} disabled={Boolean(openingItemId)}>
                  <span className="course-finder-item-title">{deadline.title}</span>
                  <span className="muted small">{deadline.scope === 'official' ? 'Official' : 'Personal'} · {due.text}{deadline.done ? ' · Done' : ''}</span>
                </button>
              );
            })}
          </SummarySection>
        </>
      )}
      {detail && <CourseDetailModal detail={detail} onClose={() => setDetail(null)} />}
      {filePreview && <FilePreviewModal file={filePreview} onClose={() => setFilePreview(null)} onDownload={filePreview.download} />}
    </section>
  );
}
