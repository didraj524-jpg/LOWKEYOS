import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { usePageActivation } from '../components/usePageActivation.js';
import Icon from '../components/Icon.jsx';
import LibraryIcon from '../components/LibraryIcon.jsx';
import { compressSyllabusImage } from '../imageCompression.js';
import { markActivityRead } from '../notifications.js';
import LoadingSkeleton from '../components/LoadingSkeleton.jsx';

const MAX_SYLLABUS_IMAGE_BYTES = 300 * 1024;
const RECENT_UPDATE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const formatBytes = (bytes) => `${Math.max(1, Math.ceil(Number(bytes || 0) / 1024))} KB`;
const dateLabel = (value) => new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const CUSTOM_SUBJECT = '__custom_subject__';

export default function Syllabus() {
  const { user } = useAuth();
  const [syllabi, setSyllabi] = useState(null);
  const [subjects, setSubjects] = useState([]);
  const [filterSubject, setFilterSubject] = useState('');
  const [filterExam, setFilterExam] = useState('');
  const [openSubjects, setOpenSubjects] = useState(() => new Set());
  const [subject, setSubject] = useState('');
  const [subjectChoice, setSubjectChoice] = useState('');
  const [examType, setExamType] = useState('midterm');
  const [format, setFormat] = useState('text');
  const [contentText, setContentText] = useState('');
  const [image, setImage] = useState(null);
  const [pdf, setPdf] = useState(null);
  const [existingFormat, setExistingFormat] = useState('');
  const [editingId, setEditingId] = useState(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [expandedImage, setExpandedImage] = useState(null);
  const [openingImageId, setOpeningImageId] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [busy, setBusy] = useState(false);
  const [compressing, setCompressing] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const refresh = async () => {
    const [list, subjectList] = await Promise.all([api.get('/syllabi'), api.get('/syllabi/subjects')]);
    setSyllabi(list.syllabi);
    setSubjects(subjectList.subjects);
    setError('');
  };

  useEffect(() => {
    markActivityRead('syllabus');
    refresh().catch((err) => setError(err.message));
  }, []);
  usePageActivation('/syllabus', () => {
    markActivityRead('syllabus');
    refresh().catch((err) => setError(err.message));
  });

  useEffect(() => {
    if (!expandedImage) return undefined;
    return () => {
      if (expandedImage.url.startsWith('blob:')) URL.revokeObjectURL(expandedImage.url);
    };
  }, [expandedImage]);

  const resetForm = () => {
    setEditingId(null);
    setEditorOpen(false);
    setSubject('');
    setSubjectChoice('');
    setExamType('midterm');
    setFormat('text');
    setContentText('');
    setImage(null);
    setPdf(null);
    setExistingFormat('');
    const input = document.getElementById('syllabus-image');
    if (input) input.value = '';
  };

  const editEntry = (entry) => {
    setEditingId(entry.id);
    setEditorOpen(true);
    setSubject(entry.subject);
    setSubjectChoice(subjects.includes(entry.subject) ? entry.subject : CUSTOM_SUBJECT);
    setExamType(entry.exam_type);
    const currentFormat = entry.has_pdf ? 'pdf' : entry.has_image ? 'image' : 'text';
    setFormat(currentFormat);
    setExistingFormat(currentFormat);
    setContentText(entry.content_text || '');
    setImage(null);
    setPdf(null);
    setSuccess('');
    setError('');
    const input = document.getElementById('syllabus-image');
    if (input) input.value = '';
    document.getElementById('syllabus-editor')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const selectImage = async (event) => {
    const selected = event.target.files?.[0];
    setImage(null);
    setError('');
    if (!selected) return;
    setCompressing(true);
    try {
      const compressed = await compressSyllabusImage(selected);
      if (compressed.size > MAX_SYLLABUS_IMAGE_BYTES) throw new Error('The compressed image must be 300 KB or smaller.');
      setImage(compressed);
    } catch (err) {
      setError(err.message);
      event.target.value = '';
    } finally {
      setCompressing(false);
    }
  };

  const saveSyllabus = async (event) => {
    event.preventDefault();
    if (!subject.trim() || compressing || (format === 'text' && !contentText.trim()) || (format === 'image' && !image && existingFormat !== 'image') || (format === 'pdf' && !pdf && existingFormat !== 'pdf')) return;
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      const form = new FormData();
      form.append('subject', subject.trim());
      form.append('exam_type', examType);
      form.append('format', format);
      if (format === 'text') form.append('content_text', contentText.trim());
      if (format === 'image' && image) form.append('file', image);
      if (format === 'pdf' && pdf) form.append('file', pdf);
      if (editingId) await api.uploadPut(`/syllabi/${editingId}`, form);
      else await api.upload('/syllabi', form);
      setSuccess(editingId ? 'Syllabus updated.' : 'Syllabus published.');
      setOpenSubjects((current) => new Set(current).add(subject.trim()));
      resetForm();
      await refresh();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const deleteSyllabus = async (entry) => {
    if (!window.confirm(`Delete the ${entry.exam_type} syllabus for ${entry.subject}?`)) return;
    setBusyId(entry.id);
    setError('');
    setSuccess('');
    try {
      await api.del(`/syllabi/${entry.id}`);
      if (editingId === entry.id) resetForm();
      if (expandedImage?.id === entry.id) setExpandedImage(null);
      setSuccess('Syllabus deleted.');
      await refresh();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  };

  const toggleImage = async (entry) => {
    if (expandedImage?.id === entry.id) {
      setExpandedImage(null);
      return;
    }
    setOpeningImageId(entry.id);
    setError('');
    try {
      const url = await api.previewUrl(`/syllabi/${entry.id}/${entry.has_pdf ? 'download' : 'image'}`, { version: entry.updated_at });
      setExpandedImage({ id: entry.id, url, name: entry.file_name || `${entry.subject} syllabus` });
    } catch (err) {
      setError(err.message);
    } finally {
      setOpeningImageId(null);
    }
  };

  const downloadSyllabus = async (entry) => {
    const subjectSlug = entry.subject.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'subject';
    const term = entry.exam_type === 'midterm' ? 'Midterm' : 'Endterm';
    const filename = entry.has_image || entry.has_pdf
      ? entry.file_name
      : `${subjectSlug}-${term}-Syllabus.txt`;
    try {
      await api.download(`/syllabi/${entry.id}/download`, filename);
    } catch (err) {
      setError(err.message);
    }
  };

  const visibleSyllabi = (syllabi || []).filter((entry) =>
    (!filterSubject || entry.subject === filterSubject)
      && (!filterExam || entry.exam_type === filterExam));
  const syllabusGroups = visibleSyllabi.reduce((groups, entry) => {
    if (!groups[entry.subject]) groups[entry.subject] = [];
    groups[entry.subject].push(entry);
    return groups;
  }, {});

  const toggleSubjectFolder = (folderSubject) => {
    setOpenSubjects((current) => {
      const next = new Set(current);
      if (next.has(folderSubject)) next.delete(folderSubject);
      else next.add(folderSubject);
      return next;
    });
  };

  return (
    <section className="page syllabus-page">
      <header className="page-header">
        <div>
          <p className="eyebrow">Course planning</p>
          <h1>Syllabus</h1>
          <p className="muted">Find the Midterm and Endterm syllabus by subject. Read it here or download a copy.</p>
        </div>
      </header>

      {error && <div className="notice error" role="alert">{error} <button className="ghost" type="button" onClick={() => refresh().catch((err) => setError(err.message))}>Reload page data</button></div>}
      {success && <div className="notice success" role="status">{success}</div>}

      {user?.isAdmin && (
        <details id="syllabus-editor" className="card composer-disclosure syllabus-editor-disclosure" open={editorOpen} onToggle={(event) => setEditorOpen(event.currentTarget.open)}>
          <summary>
            <span className="composer-disclosure-copy">
              <strong>{editingId ? 'Edit syllabus' : 'Publish a syllabus'}</strong>
              <span className="muted small">Add or update a subject’s Midterm or Endterm syllabus</span>
            </span>
            <span className="composer-disclosure-chevron" aria-hidden="true" />
          </summary>
        <form className="syllabus-editor" onSubmit={saveSyllabus}>
          <div>
            <p className="muted small">Publish a text, image or PDF syllabus for each subject and exam period.</p>
          </div>
          <div className="syllabus-subject-picker">
            <label className="field">
              <span className="syllabus-subject-title">Choose the subject name</span>
              <span className="muted small">Select a subject from the list, or choose “Write a different subject…” to type your own.</span>
              <select className="in" value={subjectChoice} required
                onChange={(event) => {
                  const choice = event.target.value;
                  setSubjectChoice(choice);
                  if (choice !== CUSTOM_SUBJECT) setSubject(choice);
                  else setSubject('');
                }}>
                <option value="" disabled>Select a subject</option>
                {subjects.map((name) => <option key={name} value={name}>{name}</option>)}
                <option value={CUSTOM_SUBJECT}>Write a different subject…</option>
              </select>
              {subjectChoice === CUSTOM_SUBJECT && (
                <input className="in" value={subject} maxLength={100} required
                  onChange={(event) => setSubject(event.target.value)} placeholder="Type the subject name" />
              )}
            </label>
          </div>
          <div className="syllabus-editor-fields">
            <label className="field">Exam period
              <select className="in" value={examType} onChange={(event) => setExamType(event.target.value)}>
                <option value="midterm">Midterm</option>
                <option value="endterm">Endterm</option>
              </select>
            </label>
            <label className="field">Syllabus format
              <select className="in" value={format} onChange={(event) => { setFormat(event.target.value); setImage(null); setPdf(null); }}>
                <option value="text">Text</option>
                <option value="image">Image</option>
                <option value="pdf">PDF</option>
              </select>
            </label>
          </div>
          {format === 'text' ? (
            <label className="field">Syllabus text
              <textarea className="in" value={contentText} rows={8} maxLength={30000} required
                onChange={(event) => setContentText(event.target.value)} placeholder="Enter units, topics, chapters, or other syllabus details…" />
              <span className="muted small">{contentText.length}/30,000 characters</span>
            </label>
          ) : format === 'pdf' ? (
            <label className="field">Syllabus PDF
              <input className="in" type="file" accept="application/pdf,.pdf" onChange={(event) => {
                const file = event.target.files?.[0] || null;
                if (file && (file.size > 50 * 1024 * 1024 || !/\.pdf$/i.test(file.name))) {
                  setError('Choose a PDF of 50 MB or smaller.'); event.target.value = ''; setPdf(null); return;
                }
                setError(''); setPdf(file);
              }} />
              <span className="muted small">PDFs are stored privately in B2. {existingFormat === 'pdf' ? 'Leave empty to keep the current PDF.' : ''}</span>
              {pdf && <span className="tag soon">Ready to upload · {formatBytes(pdf.size)}</span>}
            </label>
          ) : (
            <label className="field">Syllabus image
              <input id="syllabus-image" className="in" type="file" accept="image/png,image/jpeg,image/webp"
                disabled={compressing} onChange={selectImage} />
              <span className="muted small">
                Images are automatically compressed on this device to 300 KB or less before upload. {editingId ? 'Leave this empty to keep the current image.' : 'Compressed images are stored privately in B2.'}
              </span>
              {compressing && <span className="muted small" role="status">Compressing image on this device…</span>}
              {image && <span className="tag soon">Ready to upload · {formatBytes(image.size)} after compression</span>}
            </label>
          )}
          <div className="syllabus-editor-actions">
            {editingId && <button className="ghost" type="button" disabled={busy} onClick={resetForm}>Cancel edit</button>}
            <button className="btn" disabled={busy || compressing || !subject.trim() || (format === 'text' && !contentText.trim()) || (format === 'image' && !image && existingFormat !== 'image') || (format === 'pdf' && !pdf && existingFormat !== 'pdf')}>
              {compressing ? 'Compressing image…' : busy ? 'Saving…' : editingId ? 'Save changes' : 'Publish syllabus'}
            </button>
          </div>
        </form>
        </details>
      )}

      <section className="syllabus-feed" aria-label="Published syllabi">
        <div className="syllabus-filters">
          <label className="field">Subject
            <select className="in" value={filterSubject} onChange={(event) => setFilterSubject(event.target.value)}>
              <option value="">All subjects</option>
              {subjects.map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
          </label>
          <label className="field">Exam period
            <select className="in" value={filterExam} onChange={(event) => setFilterExam(event.target.value)}>
              <option value="">Midterm and Endterm</option>
              <option value="midterm">Midterm</option>
              <option value="endterm">Endterm</option>
            </select>
          </label>
        </div>
        {syllabi === null && !error && <LoadingSkeleton label="Loading syllabi" />}
        {syllabi?.length === 0 && <div className="card empty">No syllabi have been published yet.</div>}
        {syllabi?.length > 0 && visibleSyllabi.length === 0 && <div className="card empty">No syllabi match these filters.</div>}
        {Object.entries(syllabusGroups).map(([folderSubject, entries]) => {
          const isOpen = openSubjects.has(folderSubject);
          const latestUpdate = Math.max(...entries.map((entry) => Date.parse(entry.updated_at) || 0));
          const updatedRecently = latestUpdate >= Date.now() - RECENT_UPDATE_WINDOW_MS;
          return (
          <section className={`syllabus-folder${isOpen ? ' is-open' : ''}`} key={folderSubject}>
            <button className="syllabus-folder-toggle" type="button" aria-expanded={isOpen}
              onClick={() => toggleSubjectFolder(folderSubject)}>
              <LibraryIcon type="subject" folder={folderSubject} />
              <span className="syllabus-folder-heading">
                <strong>{folderSubject}</strong>
                <span className="muted small">{entries.length} {entries.length === 1 ? 'syllabus' : 'syllabi'}</span>
                {updatedRecently && <span className="tag soon">Updated recently</span>}
              </span>
              <Icon name={isOpen ? 'chevronDown' : 'chevronRight'} size={20} />
            </button>
            {isOpen && <div className="syllabus-folder-contents">{entries.map((entry) => (
          <article className="card syllabus-entry" key={entry.id}>
            <header className="syllabus-entry-header">
              <div>
                <span className="tag soon">{entry.exam_type === 'midterm' ? 'Midterm' : 'Endterm'}</span>
                <h2>{entry.subject}</h2>
                <p className="muted small">Updated {dateLabel(entry.updated_at)}</p>
              </div>
              <span className="tag">{entry.has_pdf ? 'PDF syllabus' : entry.has_image ? 'Image syllabus' : 'Text syllabus'}</span>
            </header>
            {entry.has_image || entry.has_pdf ? (
              <>
                <div className="syllabus-image-actions">
                  <button className="ghost" type="button" disabled={openingImageId === entry.id} onClick={() => toggleImage(entry)}>
                    {openingImageId === entry.id ? 'Opening…' : expandedImage?.id === entry.id ? 'Hide preview' : entry.has_pdf ? 'View PDF' : 'View image'}
                  </button>
                  <span className="muted small">{entry.file_name} · {formatBytes(entry.file_bytes)}</span>
                </div>
                {expandedImage?.id === entry.id && (
                  <div className="syllabus-image-preview">
                    {entry.has_pdf ? <iframe src={expandedImage.url} title={expandedImage.name} style={{ width: '100%', height: '65vh', border: 0 }} /> : <img src={expandedImage.url} alt={expandedImage.name} />}
                  </div>
                )}
              </>
            ) : <div className="syllabus-text">{entry.content_text}</div>}
            <footer className="syllabus-entry-actions">
              <button className="ghost" type="button" onClick={() => downloadSyllabus(entry)}>Download syllabus</button>
              {user?.isAdmin && (
                <div className="syllabus-admin-actions">
                  <button className="ghost" type="button" disabled={busyId === entry.id} onClick={() => editEntry(entry)}>Edit</button>
                  <button className="ghost danger" type="button" disabled={busyId === entry.id} onClick={() => deleteSyllabus(entry)}>Delete</button>
                </div>
              )}
            </footer>
          </article>
            ))}</div>}
          </section>
          );
        })}
      </section>
    </section>
  );
}
