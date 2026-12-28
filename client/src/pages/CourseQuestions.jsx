import { useQuickAction } from '../components/useQuickAction.js';
import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { compressQuestionImage } from '../imageCompression.js';
import { usePageActivation } from '../components/usePageActivation.js';
import LoadingSkeleton from '../components/LoadingSkeleton.jsx';

const MAX_IMAGE_BYTES = 500 * 1024;
const MAX_QUESTION_LENGTH = 4000;
const MAX_ANSWER_LENGTH = 2000;
const formatBytes = (bytes) => `${Math.max(1, Math.ceil(bytes / 1024))} KB`;
const dateLabel = (value) => new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export default function CourseQuestions() {
  const { user } = useAuth();
  const [questions, setQuestions] = useState(null);
  const [subjects, setSubjects] = useState([]);
  const [filterSubject, setFilterSubject] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [image, setImage] = useState(null);
  const [compressing, setCompressing] = useState(false);
  const [answerDrafts, setAnswerDrafts] = useState({});
  const [busyId, setBusyId] = useState(null);
  const [openingImageId, setOpeningImageId] = useState(null);
  const [expandedDiagram, setExpandedDiagram] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const composer = useRef(null);
  useQuickAction('ask-question', () => { if (composer.current) composer.current.open = true; });
  const refresh = async () => {
    const suffix = filterSubject ? `?subject=${encodeURIComponent(filterSubject)}` : '';
    const [feed, subjectList] = await Promise.all([
      api.get(`/questions${suffix}`),
      api.get('/questions/subjects'),
    ]);
    setQuestions(feed.questions);
    setSubjects(subjectList.subjects);
    setError('');
  };

  useEffect(() => {
    refresh().catch((err) => setError(err.message));
  }, [filterSubject]);
  usePageActivation('/questions', () => refresh().catch((err) => setError(err.message)));

  useEffect(() => {
    if (!expandedDiagram) return undefined;
    return () => {
      if (expandedDiagram.url.startsWith('blob:')) URL.revokeObjectURL(expandedDiagram.url);
    };
  }, [expandedDiagram]);

  useEffect(() => {
    if (expandedDiagram && questions?.some((question) => question.id === expandedDiagram.questionId && !question.has_image)) {
      setExpandedDiagram(null);
    }
  }, [questions, expandedDiagram]);

  const selectImage = async (event) => {
    const selected = event.target.files?.[0];
    setImage(null);
    setError('');
    if (!selected) return;
    setCompressing(true);
    try {
      const compressed = await compressQuestionImage(selected);
      if (compressed.size > MAX_IMAGE_BYTES) throw new Error('The compressed image must be 500 KB or smaller.');
      setImage(compressed);
    } catch (err) {
      setError(err.message);
      event.target.value = '';
    } finally {
      setCompressing(false);
    }
  };

  const submitQuestion = async (event) => {
    event.preventDefault();
    if (!subject.trim() || !body.trim() || compressing) return;
    setBusy(true);
    setError('');
    try {
      const form = new FormData();
      form.append('subject', subject.trim());
      form.append('body', body.trim());
      if (image) form.append('image', image, image.name);
      await api.upload('/questions', form);
      setSubject('');
      setBody('');
      setImage(null);
      const input = document.getElementById('course-question-image');
      if (input) input.value = '';
      const cameraInput = document.getElementById('course-question-camera');
      if (cameraInput) cameraInput.value = '';
      await refresh();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const submitAnswer = async (event, questionId) => {
    event.preventDefault();
    const answer = String(answerDrafts[questionId] || '').trim();
    if (!answer) return;
    setBusyId(questionId);
    setError('');
    try {
      await api.post(`/questions/${questionId}/answers`, { body: answer });
      setAnswerDrafts((current) => ({ ...current, [questionId]: '' }));
      await refresh();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  };

  const setStatus = async (question, status) => {
    setBusyId(question.id);
    setError('');
    try {
      await api.patch(`/questions/${question.id}/status`, { status });
      await refresh();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  };

  const deleteQuestion = async (question) => {
    if (!window.confirm('Delete this question? Its diagram and answers will also be removed.')) return;
    setBusyId(question.id);
    setError('');
    try {
      await api.del(`/questions/${question.id}`);
      await refresh();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  };

  const openImage = async (question) => {
    if (expandedDiagram?.questionId === question.id) {
      setExpandedDiagram(null);
      return;
    }
    setOpeningImageId(question.id);
    setError('');
    try {
      const url = await api.previewUrl(`/questions/${question.id}/image`, {
        version: `${question.created_at}:${question.image_bytes}`,
        maxAgeMs: 7 * 24 * 60 * 60 * 1000,
      });
      setExpandedDiagram({ questionId: question.id, name: question.image_name || 'Question diagram', url });
    } catch (err) {
      setError(err.message);
      refresh().catch(() => {});
    } finally {
      setOpeningImageId(null);
    }
  };

  const displayDate = (question) => question.status === 'open' ? question.created_at : (question.resolved_at || question.created_at);

  return (
    <section className="page course-questions">
      <header className="page-header">
        <div>
          <p className="eyebrow">Study together</p>
          <h1>Course Q&amp;A</h1>
          <p className="muted">Ask about a subject, share a diagram, and help other students find the answer.</p>
        </div>
        <button className="ghost" type="button" onClick={() => refresh().catch((err) => setError(err.message))}>Refresh</button>
      </header>

      {error && <div className="notice error" role="alert">{error}</div>}

      <details ref={composer} className="card composer-disclosure question-compose-disclosure">
        <summary>
          <span className="composer-disclosure-copy">
            <strong>Ask a course question</strong>
            <span className="muted small">Add a subject, question, and optional diagram</span>
          </span>
          <span className="composer-disclosure-chevron" aria-hidden="true" />
        </summary>
        <form className="question-compose" onSubmit={submitQuestion}>
        <h2>Question details</h2>
        <label className="field">Subject
          <input className="in" value={subject} maxLength={100} required
            onChange={(event) => setSubject(event.target.value)} placeholder="e.g. Engineering Mathematics" />
        </label>
        <label className="field">Question
          <textarea className="in" value={body} rows={4} maxLength={MAX_QUESTION_LENGTH} required
            onChange={(event) => setBody(event.target.value)} placeholder="Explain what you’re stuck on…" />
          <span className="muted small">{body.length}/{MAX_QUESTION_LENGTH}</span>
        </label>
        <label className="field">Diagram or image (optional)
          <div className="question-image-pickers">
            <input id="course-question-image" className="in" type="file" accept="image/*" disabled={compressing || busy}
              onChange={selectImage} />
            <button className="ghost" type="button" disabled={compressing || busy}
              onClick={() => document.getElementById('course-question-camera')?.click()}>
              Take photo
            </button>
          </div>
          <input id="course-question-camera" className="visually-hidden" type="file" accept="image/*"
            capture="environment" tabIndex={-1} disabled={compressing || busy} onChange={selectImage} />
          <span className="muted small">
            Choose an image or take a photo. Both are compressed on this device before upload and capped at 500 KB. They are removed when resolved or after 7 days.
          </span>
        </label>
        {compressing && <p className="muted small" role="status">Compressing image before upload…</p>}
        {image && <p className="tag soon question-image-size">Ready to upload · {formatBytes(image.size)} after compression</p>}
        <div className="question-compose-actions">
          <span className="muted small">Text-only questions work too.</span>
          <button className="btn" disabled={busy || compressing || !subject.trim() || !body.trim()}>
            {busy ? 'Posting…' : 'Post question'}
          </button>
        </div>
        </form>
      </details>

      <section className="question-feed" aria-label="Course questions">
        <div className="question-feed-heading">
          <h2>Questions</h2>
          <label className="field question-filter">Filter by subject
            <select className="in" value={filterSubject} onChange={(event) => setFilterSubject(event.target.value)}>
              <option value="">All subjects</option>
              {subjects.map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
          </label>
        </div>
        {questions === null && !error && <LoadingSkeleton label="Loading course questions" />}
        {questions?.length === 0 && <div className="card empty">No questions here yet. Ask the first one.</div>}
        {questions?.map((question) => {
          const canManage = question.is_mine || user?.isAdmin;
          return (
            <article className={`card question-card${question.status === 'resolved' ? ' question-resolved' : ''}`} key={question.id}>
              <header className="question-card-header">
                <div>
                  <span className="tag soon">{question.subject}</span>
                  <div className="question-author">
                    {question.author_name}{question.author_is_admin && <span className="pill">Admin</span>}
                    <span className="muted small"> · {dateLabel(displayDate(question))}</span>
                  </div>
                </div>
                <span className={`tag question-state ${question.status}`}>{question.status === 'resolved' ? 'Resolved' : 'Open'}</span>
              </header>
              <div className={`question-main${expandedDiagram?.questionId === question.id ? ' has-diagram' : ''}`}>
                <div className="question-copy">
                  <p className="question-body">{question.body}</p>
                  {question.has_image && (
                    <div className="question-diagram-row">
                      <button className="ghost" type="button" aria-expanded={expandedDiagram?.questionId === question.id}
                        aria-controls={`question-diagram-${question.id}`} disabled={openingImageId === question.id} onClick={() => openImage(question)}>
                        {openingImageId === question.id ? 'Opening…' : expandedDiagram?.questionId === question.id ? 'Hide diagram' : 'View diagram'}
                      </button>
                      <span className="muted small">{question.image_name} · {formatBytes(Number(question.image_bytes) || 0)}</span>
                    </div>
                  )}
                </div>
                {question.has_image && expandedDiagram?.questionId === question.id && (
                  <aside className="question-inline-diagram" id={`question-diagram-${question.id}`}>
                    <div className="question-inline-diagram-heading">
                      <span className="muted small">Diagram</span>
                      <button className="link-btn" type="button" onClick={() => setExpandedDiagram(null)}>Hide</button>
                    </div>
                    <img src={expandedDiagram.url} alt={expandedDiagram.name} />
                  </aside>
                )}
              </div>
              <section className="question-answers">
                <h3>Answers <span className="muted small">({question.answers.length})</span></h3>
                {question.answers.map((answer) => (
                  <div className="question-answer" key={answer.id}>
                    <div className="question-author">
                      {answer.authorName}{answer.isAdmin && <span className="pill">Admin</span>}
                      <span className="muted small"> · {dateLabel(answer.createdAt)}</span>
                    </div>
                    <p>{answer.body}</p>
                  </div>
                ))}
                {question.status === 'open' ? (
                  <form className="question-answer-form" onSubmit={(event) => submitAnswer(event, question.id)}>
                    <label className="visually-hidden" htmlFor={`answer-${question.id}`}>Answer this question</label>
                    <input id={`answer-${question.id}`} className="in" value={answerDrafts[question.id] || ''}
                      maxLength={MAX_ANSWER_LENGTH} onChange={(event) => setAnswerDrafts((current) => ({ ...current, [question.id]: event.target.value }))}
                      placeholder="Share an explanation…" />
                    <button className="ghost" disabled={busyId === question.id || !String(answerDrafts[question.id] || '').trim()}>Answer</button>
                  </form>
                ) : <p className="muted small">This question is resolved and no longer accepts answers.</p>}
              </section>
              {canManage && (
                <footer className="question-controls">
                  <div className="question-status-actions">
                    <button className="ghost" type="button" disabled={busyId === question.id}
                      onClick={() => setStatus(question, question.status === 'open' ? 'resolved' : 'open')}>
                      {question.status === 'open' ? 'Mark resolved' : 'Reopen'}
                    </button>
                    <button className="ghost danger" type="button" disabled={busyId === question.id}
                      onClick={() => deleteQuestion(question)}>
                      Delete question
                    </button>
                  </div>
                </footer>
              )}
            </article>
          );
        })}
      </section>

    </section>
  );
}
