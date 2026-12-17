import { useEffect, useRef, useState } from 'react';

export default function FilePreviewModal({ file, onClose, onDownload }) {
  const dialogRef = useRef(null);
  const closeRef = useRef(null);
  const closeHandler = useRef(onClose);
  const revokeTimer = useRef(null);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState('');
  closeHandler.current = onClose;
  const userAgent = navigator.userAgent || '';
  const useAndroidChromePdfViewer = file.contentType === 'application/pdf'
    && /Android/i.test(userAgent)
    && /Chrome\/\d+/i.test(userAgent)
    && !/(EdgA|OPR|SamsungBrowser|Firefox)/i.test(userAgent);

  useEffect(() => {
    if (revokeTimer.current) window.clearTimeout(revokeTimer.current);
    const previousFocus = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') closeHandler.current();
      if (event.key !== 'Tab') return;
      const focusable = dialogRef.current?.querySelectorAll('button:not(:disabled), iframe');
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
    closeRef.current?.focus();
    return () => {
      window.removeEventListener('keydown', closeOnEscape);
      document.body.style.overflow = previousOverflow;
      // Deferring cleanup lets React StrictMode re-run effects without revoking
      // the still-mounted preview URL during its development-only check.
      revokeTimer.current = window.setTimeout(() => {
        if (file.blobUrl.startsWith('blob:')) URL.revokeObjectURL(file.blobUrl);
        revokeTimer.current = null;
      }, 0);
      if (previousFocus instanceof HTMLElement) previousFocus.focus();
    };
  }, [file.blobUrl]);

  const download = async () => {
    setDownloading(true);
    setDownloadError('');
    try { await onDownload(); }
    catch (error) { setDownloadError(error.message || 'Could not download this file'); }
    finally { setDownloading(false); }
  };

  return (
    <div className="file-preview-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="file-preview-dialog" role="dialog" aria-modal="true" aria-labelledby="file-preview-title" ref={dialogRef}>
        <header className="file-preview-header">
          <h2 id="file-preview-title">{file.name}</h2>
          <button ref={closeRef} type="button" className="ghost" onClick={onClose} aria-label="Close preview">Close</button>
        </header>
        <div className="file-preview-content">
          {file.contentType === 'application/pdf'
            ? (useAndroidChromePdfViewer
              ? <div className="file-preview-mobile-pdf">
                <p>Android Chrome may not display PDFs inside this preview.</p>
                <a className="btn" href={file.blobUrl} target="_blank" rel="noopener noreferrer">
                  Open PDF in Chrome
                </a>
              </div>
              : <iframe title={`PDF preview: ${file.name}`} src={file.blobUrl} />)
            : <img src={file.blobUrl} alt={`Preview of ${file.name}`} />}
        </div>
        {downloadError && <p className="error file-preview-error" role="alert">{downloadError}</p>}
        <footer className="file-preview-footer">
          <span className="muted small">{file.contentType === 'application/pdf' ? 'PDF document' : 'Image'}</span>
          <button type="button" className="btn" onClick={download} disabled={downloading}>
            {downloading ? 'Preparing download…' : 'Download'}
          </button>
        </footer>
      </section>
    </div>
  );
}
