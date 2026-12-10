import { useEffect, useRef } from 'react';
import { DAY_NAMES, dueLabel, timeRange } from '../format.js';

export default function CourseDetailModal({ detail, onClose }) {
  const dialogRef = useRef(null);
  const closeButton = useRef(null);
  const closeHandler = useRef(onClose);
  closeHandler.current = onClose;

  useEffect(() => {
    const previousFocus = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') closeHandler.current();
      if (event.key !== 'Tab') return;
      const focusable = dialogRef.current?.querySelectorAll('button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled)');
      if (!focusable?.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', closeOnEscape);
    document.body.style.overflow = 'hidden';
    closeButton.current?.focus();
    return () => {
      window.removeEventListener('keydown', closeOnEscape);
      document.body.style.overflow = previousOverflow;
      if (detail.diagramUrl) URL.revokeObjectURL(detail.diagramUrl);
      if (previousFocus instanceof HTMLElement) previousFocus.focus();
    };
  }, [detail]);

  const item = detail.item;
  const title = detail.kind === 'schedule' ? item.subject
    : detail.kind === 'syllabus' ? `${item.exam_type === 'midterm' ? 'Midterm' : 'Endterm'} syllabus`
      : detail.kind === 'resource' ? item.title
        : detail.kind === 'question' ? `Course question · ${item.subject}` : item.title;

  return (
    <div className="course-detail-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="course-detail-dialog" role="dialog" aria-modal="true" aria-labelledby="course-detail-title" ref={dialogRef}>
        <header className="course-detail-header">
          <div>
            <p className="eyebrow">{detail.kind === 'schedule' ? 'Timetable' : detail.kind === 'syllabus' ? 'Syllabus' : detail.kind === 'resource' ? item.kind : detail.kind === 'question' ? 'Course Q&A' : 'Deadline'}</p>
            <h2 id="course-detail-title">{title}</h2>
          </div>
          <button ref={closeButton} type="button" className="ghost" onClick={onClose}>Close</button>
        </header>

        <div className="course-detail-content">
          {detail.kind === 'schedule' && (
            <dl className="course-detail-facts">
              <div><dt>Day and time</dt><dd>{DAY_NAMES[item.day]} · {timeRange(item.start_time, item.end_time)}</dd></div>
              <div><dt>Class type</dt><dd>{item.kind}</dd></div>
              <div><dt>Location</dt><dd>{item.room || 'Not specified'}</dd></div>
              <div><dt>Schedule</dt><dd>{item.schedule === 'official' ? 'Official timetable' : 'My timetable'}</dd></div>
            </dl>
          )}

          {detail.kind === 'syllabus' && (
            <>
              <p className="muted small">Updated {new Date(item.updated_at).toLocaleString()}</p>
              {item.content_text
                ? <div className="course-detail-text">{item.content_text}</div>
                : <p className="muted">This syllabus is attached as an image. Its preview is opening…</p>}
            </>
          )}

          {detail.kind === 'resource' && (
            <dl className="course-detail-facts">
              <div><dt>Type</dt><dd>{item.kind}</dd></div>
              <div><dt>Subject</dt><dd>{item.subject}</dd></div>
              {item.chapter && <div><dt>Chapter</dt><dd>{item.chapter}</dd></div>}
              {item.year && <div><dt>Year</dt><dd>{item.year}</dd></div>}
              <div><dt>File</dt><dd>{item.file_name}</dd></div>
            </dl>
          )}

          {detail.kind === 'question' && (
            <>
              <p className="muted small">{item.author_name} · {new Date(item.created_at).toLocaleString()} · {item.status === 'resolved' ? 'Resolved' : 'Open'}</p>
              <div className="course-detail-text">{item.body}</div>
              {detail.diagramUrl && <img className="course-detail-image" src={detail.diagramUrl} alt={item.image_name || 'Question diagram'} />}
              <h3>Answers ({item.answers?.length || 0})</h3>
              {(item.answers || []).length
                ? <div className="course-detail-answers">{item.answers.map((answer) => (
                  <article className="card" key={answer.id}>
                    <strong>{answer.authorName}{answer.isAdmin ? ' · Admin' : ''}</strong>
                    <p className="course-detail-text">{answer.body}</p>
                  </article>
                ))}</div>
                : <p className="muted">No answers yet.</p>}
            </>
          )}

          {detail.kind === 'deadline' && (
            <dl className="course-detail-facts">
              <div><dt>Subject</dt><dd>{item.subject}</dd></div>
              <div><dt>Due</dt><dd>{dueLabel(item.due_date, item.done).text}</dd></div>
              <div><dt>Source</dt><dd>{item.scope === 'official' ? 'Official deadline' : 'Personal deadline'}</dd></div>
              <div><dt>Status</dt><dd>{item.done ? 'Done' : 'Open'}</dd></div>
            </dl>
          )}
        </div>
      </section>
    </div>
  );
}
