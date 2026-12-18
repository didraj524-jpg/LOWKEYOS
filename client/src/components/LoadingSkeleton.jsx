export default function LoadingSkeleton({ variant = 'list', count = 3, label = 'Loading content' }) {
  return (
    <div className={`loading-skeleton loading-skeleton-${variant}`} role="status" aria-label={label} aria-busy="true">
      <span className="visually-hidden">{label}</span>
      {variant === 'dashboard' ? (
        <>
          <div className="loading-skeleton-dashboard-top">
            <div className="loading-skeleton-dashboard-hero">
              <span className="skeleton-shape skeleton-eyebrow" />
              <span className="skeleton-shape skeleton-title" />
              <span className="skeleton-shape skeleton-line skeleton-line-medium" />
              <span className="skeleton-shape skeleton-button" />
            </div>
            <div className="skeleton-card loading-skeleton-deadlines">
              <span className="skeleton-shape skeleton-line skeleton-line-medium" />
              <span className="skeleton-shape skeleton-line" />
              <span className="skeleton-shape skeleton-line skeleton-line-short" />
            </div>
          </div>
          <div className="loading-skeleton-tools">
            {Array.from({ length: 4 }, (_, index) => <span className="skeleton-card skeleton-tool" key={index} />)}
          </div>
          <div className="loading-skeleton-dashboard-bottom">
            <span className="skeleton-card skeleton-timetable" />
            <span className="skeleton-card skeleton-shortcuts" />
          </div>
        </>
      ) : variant === 'rows' ? (
        <div className="loading-skeleton-rows">
          {Array.from({ length: count }, (_, index) => (
            <div className="skeleton-card skeleton-row" key={index}>
              <span className="skeleton-shape skeleton-avatar" />
              <span className="skeleton-row-copy">
                <span className="skeleton-shape skeleton-line skeleton-line-medium" />
                <span className="skeleton-shape skeleton-line skeleton-line-short" />
              </span>
            </div>
          ))}
        </div>
      ) : (
        <div className="loading-skeleton-cards">
          {Array.from({ length: count }, (_, index) => (
            <div className="skeleton-card skeleton-content-card" key={index}>
              <span className="skeleton-shape skeleton-line skeleton-line-short" />
              <span className="skeleton-shape skeleton-line skeleton-line-medium" />
              <span className="skeleton-shape skeleton-line" />
              <span className="skeleton-shape skeleton-line skeleton-line-long" />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
