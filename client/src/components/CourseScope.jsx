import { Link } from 'react-router-dom';

export default function CourseScope({ subjects, value, onChange, contentLabel = 'content' }) {
  if (!subjects.length) {
    return <p className="course-scope-empty muted small">
      <Link to="/courses">Choose your courses</Link> to filter your {contentLabel}; everything is currently shown.
    </p>;
  }

  return (
    <div className="course-scope" aria-label={`Filter ${contentLabel} by your courses`}>
      <span className="muted small">Show:</span>
      <div className="chips" role="group" aria-label={`Course filter for ${contentLabel}`}>
        <button type="button" className={`chip${value === 'mine' ? ' on' : ''}`} aria-pressed={value === 'mine'} onClick={() => onChange('mine')}>
          My courses ({subjects.length})
        </button>
        <button type="button" className={`chip${value === 'all' ? ' on' : ''}`} aria-pressed={value === 'all'} onClick={() => onChange('all')}>
          All subjects
        </button>
      </div>
      <Link className="course-scope-manage" to="/courses">Manage my courses</Link>
    </div>
  );
}
