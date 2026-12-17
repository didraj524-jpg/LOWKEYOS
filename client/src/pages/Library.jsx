import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import Icon from '../components/Icon.jsx';
import FilePreviewModal from '../components/FilePreviewModal.jsx';
import { usePageActivation } from '../components/usePageActivation.js';
import { fileSize } from '../format.js';
import { markActivityRead } from '../notifications.js';

const FILTERS = [['all', 'All'], ['Notes', 'Notes'], ['PYQ', 'PYQs'], ['saved', 'Saved']];
const EMPTY_FORM = { title: '', subject: '', chapter: '', kind: 'PYQ', year: '' };

function UploadForm({ onDone, onCancel, folders }) {
  const [form, setForm] = useState(EMPTY_FORM);
  const [file, setFile] = useState(null);
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(null);
  const [compressionInfo, setCompressionInfo] = useState(null);
  const compressionJob = useRef(null);
  const update = (field) => (e) => setForm({ ...form, [field]: e.target.value });
  const existingChapters = folders.find((folder) => folder.subject.trim().toLocaleLowerCase() === form.subject.trim().toLocaleLowerCase())?.chapters || [];
  const normalizedChapters = [...new Set(existingChapters.filter(Boolean))];

  const finishCompression = (job, result) => {
    if (job.result) return;
    job.result = result;
    job.worker?.terminate();
    job.worker = null;
    job.resolve(result);
    if (compressionJob.current === job) setCompressionInfo(result);
  };

  const stopCompression = () => {
    const job = compressionJob.current;
    if (!job) return;
    finishCompression(job, { status: 'original', file: job.file, reason: 'Compression stopped; using the original PDF.' });
    compressionJob.current = null;
  };

  const startPdfCompression = (selectedFile, kind = form.kind) => {
    stopCompression();
    setCompressionInfo(null);
    if (!selectedFile || kind !== 'PYQ' || !/\.pdf$/i.test(selectedFile.name)) return;
    if (selectedFile.size < 5 * 1024 * 1024) {
      setCompressionInfo({ status: 'original', file: selectedFile, reason: 'Small PDF; uploading original.' });
      return;
    }

    let resolveJob;
    const promise = new Promise((resolve) => { resolveJob = resolve; });
    let worker;
    try {
      worker = new Worker(new URL('../workers/pyqPdfCompression.worker.js', import.meta.url), { type: 'module' });
    } catch {
      setCompressionInfo({ status: 'original', file: selectedFile, reason: 'Browser optimization is unavailable; using the original.' });
      return;
    }
    const job = { file: selectedFile, worker, promise, resolve: resolveJob, result: null, startedAt: performance.now() };
    compressionJob.current = job;
    setCompressionInfo({ status: 'checking', percent: 0, file: selectedFile });
    worker.onmessage = (event) => {
      if (event.data?.type === 'progress') {
        if (compressionJob.current === job && !job.result) {
          setCompressionInfo({ status: 'checking', phase: event.data.phase, percent: event.data.percent, file: selectedFile });
        }
        return;
      }
      if (event.data?.type !== 'done') return;
      const message = event.data;
      const optimized = message.status === 'compressed'
        ? new File([message.blob], selectedFile.name, { type: 'application/pdf', lastModified: selectedFile.lastModified })
        : null;
      finishCompression(job, {
        status: optimized ? 'compressed' : 'original',
        file: optimized || selectedFile,
        savings: message.savings || message.sampleSavings || 0,
        reason: message.reason || '',
      });
    };
    worker.onerror = () => finishCompression(job, {
      status: 'original', file: selectedFile, reason: 'Optimization failed; using the original PDF.',
    });
    const storedMbps = Number(localStorage.getItem('campusos_pyq_upload_mbps'));
    const pdfFile = selectedFile.type === 'application/pdf'
      ? selectedFile
      : new File([selectedFile], selectedFile.name, { type: 'application/pdf', lastModified: selectedFile.lastModified });
    worker.postMessage({
      file: pdfFile,
      estimatedUploadMbps: Number.isFinite(storedMbps) && storedMbps > 0 ? storedMbps : 5,
    });
  };

  useEffect(() => () => stopCompression(), []);

  const uploadMbps = (bytes, startedAt) => {
    const seconds = Math.max(0.1, (performance.now() - startedAt) / 1000);
    const measured = Math.min(500, Math.max(0.1, (bytes * 8) / seconds / 1_000_000));
    const previous = Number(localStorage.getItem('campusos_pyq_upload_mbps'));
    const smoothed = Number.isFinite(previous) && previous > 0 ? previous * 0.7 + measured * 0.3 : measured;
    localStorage.setItem('campusos_pyq_upload_mbps', String(smoothed));
  };

  const prepareUploadFile = async (originalFile) => {
    const job = compressionJob.current;
    if (form.kind !== 'PYQ' || !/\.pdf$/i.test(originalFile.name) || !job || job.file !== originalFile) return originalFile;
    let result = job.result;
    if (!result) {
      setUploadProgress({ phase: 'compressing', percent: compressionInfo?.percent || 0 });
      result = await new Promise((resolve) => {
        let settled = false;
        const timer = window.setTimeout(() => {
          if (settled) return;
          settled = true;
          finishCompression(job, {
            status: 'original', file: originalFile,
            reason: 'Compression took too long; uploading the original PDF.',
          });
          resolve(job.result);
        }, 4_000);
        job.promise.then((value) => {
          if (settled) return;
          settled = true;
          window.clearTimeout(timer);
          resolve(value);
        });
      });
    }
    return result?.status === 'compressed' ? result.file : originalFile;
  };

  const submit = async (e) => {
    e.preventDefault();
    if (!file) return setError('Choose a file to upload');
    if (file.size > 50 * 1024 * 1024) return setError('File must be 50 MB or smaller');
    setError('');
    setBusy(true);
    setUploadProgress({ phase: 'starting', percent: 0 });
    const progress = (value) => setUploadProgress(value);
    const metadata = {
      title: form.title,
      subject: form.subject,
      chapter: form.chapter,
      kind: form.kind,
      year: form.year,
      fileName: file.name,
    };
    const extension = file.name.split('.').pop()?.toLowerCase();
    const contentType = ({ pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' })[extension];
    if (!contentType) {
      setError('Only PDF, PNG, JPG or WEBP files are allowed');
      setBusy(false);
      setUploadProgress(null);
      return;
    }

    const uploadThroughServer = async () => {
      const data = new FormData();
      Object.entries(form).forEach(([k, v]) => v && data.append(k, v));
      data.append('file', uploadFile);
      progress({ phase: 'sending', percent: 0 });
      await api.uploadWithProgress('/resources', data, progress, { 'X-Upload-PIN': pin });
    };

    let uploadFile = file;
    try {
      uploadFile = await prepareUploadFile(file);
      setUploadProgress({ phase: 'starting', percent: 0 });
      let uploadTarget;
      try {
        uploadTarget = await api.post('/resources/upload-url', {
          fileName: file.name,
          fileSize: uploadFile.size,
          contentType,
        }, { 'X-Upload-PIN': pin });
      } catch (err) {
        // Keep uploads working with local storage or a temporarily unavailable signer.
        if (err.status !== 503 && err.status < 500) throw err;
      }

      if (!uploadTarget) {
        await uploadThroughServer();
      } else {
        let directUploadSucceeded = false;
        const multipartThreshold = 16 * 1024 * 1024;
        let multipart;
        if (form.kind === 'PYQ' && uploadFile.size >= multipartThreshold) {
          try {
            multipart = await api.post('/resources/multipart-upload-urls', {
              key: uploadTarget.key,
              fileSize: uploadFile.size,
              contentType,
              kind: form.kind,
            }, { 'X-Upload-PIN': pin });
          } catch {
            // Older deployments or keys without multipart permission keep the single PUT route.
          }
        }

        if (multipart) {
          const sentParts = new Array(multipart.parts.length).fill(0);
          let nextPartIndex = 0;
          let multipartFailed = false;
          const uploadPart = async () => {
            while (!multipartFailed && nextPartIndex < multipart.parts.length) {
              const index = nextPartIndex++;
              const { partNumber, uploadUrl } = multipart.parts[index];
              const start = (partNumber - 1) * multipart.partSize;
              const blob = uploadFile.slice(start, Math.min(uploadFile.size, start + multipart.partSize));
              try {
                await api.uploadPartToUrl(uploadUrl, blob, (loaded) => {
                  sentParts[index] = loaded;
                  const sent = sentParts.reduce((sum, value) => sum + value, 0);
                  progress({ phase: 'sending', percent: Math.min(99, Math.floor((sent / uploadFile.size) * 100)) });
                });
              } catch (err) {
                multipartFailed = true;
                throw err;
              }
              sentParts[index] = blob.size;
            }
          };

          try {
            progress({ phase: 'sending', percent: 0 });
            const transferStartedAt = performance.now();
            const workerResults = await Promise.allSettled(
              Array.from({ length: Math.min(3, multipart.parts.length) }, uploadPart),
            );
            const failedWorker = workerResults.find((result) => result.status === 'rejected');
            if (failedWorker) throw failedWorker.reason;
            uploadMbps(uploadFile.size, transferStartedAt);
            progress({ phase: 'processing', percent: 100 });
            await api.post('/resources/finish-multipart-upload', {
              key: uploadTarget.key,
              uploadId: multipart.uploadId,
            }, { 'X-Upload-PIN': pin });
            directUploadSucceeded = true;
          } catch {
            await api.post('/resources/abort-multipart-upload', {
              key: uploadTarget.key,
              uploadId: multipart.uploadId,
            }, { 'X-Upload-PIN': pin }).catch(() => {});
          }
        }

        if (!directUploadSucceeded) {
          try {
            progress({ phase: 'sending', percent: 0 });
            const transferStartedAt = performance.now();
            await api.uploadToUrl(uploadTarget.uploadUrl, uploadFile, uploadTarget.contentType, progress);
            uploadMbps(uploadFile.size, transferStartedAt);
            directUploadSucceeded = true;
          } catch {
            // Clean up an incomplete object before using the compatible server fallback.
            await api.post('/resources/abort-upload', { key: uploadTarget.key }, { 'X-Upload-PIN': pin }).catch(() => {});
            await uploadThroughServer();
          }
        }

        if (directUploadSucceeded) {
          progress({ phase: 'finalizing', percent: 100 });
          await api.post('/resources/complete-upload', { ...metadata, key: uploadTarget.key }, { 'X-Upload-PIN': pin });
        }
      }
      onDone();
    } catch (err) {
      setError(err.message);
      setBusy(false);
      setUploadProgress(null);
    }
  };

  return (
    <form className="dropzone" onSubmit={submit}>
      <p className="muted small">Use the same subject name to keep files together in one subject folder. Add a chapter when the file belongs in a specific chapter folder.</p>
      <div className="form-row">
        <label className="field" style={{ flexBasis: 260 }}>Title
          <input className="in" value={form.title} onChange={update('title')} required maxLength={150} placeholder="e.g. End-sem paper 2025" />
        </label>
        <label className="field">Subject folder
          <input className="in" list="campusos-subject-folders" value={form.subject} onChange={update('subject')} required maxLength={100} placeholder="Choose existing or type new…" />
          <datalist id="campusos-subject-folders">{folders.map((folder) => <option key={folder.subject} value={folder.subject} />)}</datalist>
        </label>
        <label className="field">Chapter folder (optional)
          <input className="in" list="campusos-chapter-folders" value={form.chapter} onChange={update('chapter')} maxLength={100} placeholder="Choose existing or type new…" />
          <datalist id="campusos-chapter-folders">{normalizedChapters.map((chapter) => <option key={chapter} value={chapter} />)}</datalist>
        </label>
      </div>
      <div className="form-row">
        <label className="field">Type
          <select className="in" value={form.kind} onChange={(event) => {
            const kind = event.target.value;
            setForm((current) => ({ ...current, kind }));
            startPdfCompression(file, kind);
          }}>
            <option value="PYQ">Previous year paper</option>
            <option value="Notes">Notes</option>
          </select>
        </label>
        <label className="field" style={{ flexBasis: 120 }}>Year (optional)
          <input className="in" type="number" min="1990" max="2100" value={form.year} onChange={update('year')} />
        </label>
        <label className="field" style={{ flexBasis: 260 }}>File (PDF, PNG, JPG or WEBP, up to 50 MB)
          <input className="in" type="file" accept=".pdf,.png,.jpg,.jpeg,.webp" onChange={(event) => {
            const selected = event.target.files?.[0] || null;
            setFile(selected);
            startPdfCompression(selected);
          }} style={{ padding: '8px 12px' }} />
          {compressionInfo?.status === 'checking' && <span className="muted small" role="status">
            Checking a sample and optimizing this PYQ in the background{compressionInfo.phase ? ` · ${compressionInfo.phase}` : ''}{Number.isFinite(compressionInfo.percent) ? ` · ${compressionInfo.percent}%` : ''}…
          </span>}
          {compressionInfo?.status === 'compressed' && <span className="muted small" role="status">
            PYQ optimized in this browser · {Math.round(compressionInfo.savings)}% smaller
          </span>}
          {compressionInfo?.status === 'original' && compressionInfo.reason && <span className="muted small" role="status">
            {compressionInfo.reason}
          </span>}
        </label>
      </div>
      <label className="field" style={{ flexBasis: 260 }}>Admin upload PIN
        <input className="in" type="password" value={pin} onChange={(e) => setPin(e.target.value)} required autoComplete="current-password" placeholder="Ask an admin for the PIN" />
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      {busy && uploadProgress && (
        <div className="board-upload-status library-upload-status" role="status" aria-live="polite">
          <strong>{uploadProgress.phase === 'compressing'
            ? `Finishing quick PDF optimization… ${uploadProgress.percent}%`
            : uploadProgress.phase === 'sending'
            ? `Uploading PDF or image… ${uploadProgress.percent}%`
            : uploadProgress.phase === 'finalizing'
              ? 'Verifying and saving the file…'
              : uploadProgress.phase === 'processing'
                ? 'File sent. Finishing the upload…'
                : 'Preparing upload…'}</strong>
          <div className={`board-upload-progress${uploadProgress.phase === 'sending' || uploadProgress.phase === 'compressing' ? '' : ' is-indeterminate'}`}
            role="progressbar"
            aria-label={uploadProgress.phase === 'compressing' ? 'PDF compression progress' : uploadProgress.phase === 'sending' ? 'File upload progress' : 'Saving uploaded file'}
            aria-valuemin="0" aria-valuemax="100"
            {...(uploadProgress.phase === 'sending' || uploadProgress.phase === 'compressing' ? { 'aria-valuenow': uploadProgress.percent } : {})}>
            <span style={uploadProgress.phase === 'sending' || uploadProgress.phase === 'compressing' ? { width: `${uploadProgress.percent}%` } : undefined} />
          </div>
          <span className="muted small">You can keep using CampusOS while the file uploads.</span>
        </div>
      )}
      <div className="form-row">
        <button className="btn" disabled={busy}>{busy ? 'Uploading…' : 'Share with everyone'}</button>
        <button type="button" className="ghost" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

export default function Library() {
  const [items, setItems] = useState(null);
  const [folders, setFolders] = useState([]);
  const [years, setYears] = useState([]);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('all');
  const [subject, setSubject] = useState('');
  const [chapter, setChapter] = useState('');
  const [year, setYear] = useState('');
  const [showUpload, setShowUpload] = useState(false);
  const [reload, setReload] = useState(0);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState(null);
  const [previewingId, setPreviewingId] = useState(null);

  useEffect(() => { markActivityRead('files'); }, []);
  usePageActivation('/library', () => setReload((current) => current + 1));

  useEffect(() => {
    api.get('/resources/folders').then((data) => {
      setFolders(data.folders);
      setYears(data.years || []);
    }).catch((err) => setError(err.message));
  }, [reload]);

  const availableChapters = [...new Set((subject
    ? folders.filter((folder) => folder.subject.trim().toLocaleLowerCase() === subject.toLocaleLowerCase()).flatMap((folder) => folder.chapters || [])
    : folders.flatMap((folder) => folder.chapters || [])).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const hasFilters = Boolean(q.trim() || filter !== 'all' || subject || chapter || year);
  const visibleItems = items || [];

  // Search and filters run on the server (so they stay fast with thousands of files).
  useEffect(() => {
    const params = new URLSearchParams();
    if (q.trim()) params.set('q', q.trim());
    if (filter === 'Notes' || filter === 'PYQ') params.set('kind', filter);
    if (filter === 'saved') params.set('saved', 'true');
    if (subject) params.set('subject', subject);
    if (chapter) params.set('chapter', chapter);
    if (year) params.set('year', year);
    const t = setTimeout(() => {
      api.get(`/resources?${params}`).then((d) => setItems(d.resources)).catch((e) => setError(e.message));
    }, q ? 250 : 0);
    return () => clearTimeout(t);
  }, [q, filter, subject, chapter, year, reload]);

  const clearFilters = () => {
    setQ(''); setFilter('all'); setSubject(''); setChapter(''); setYear('');
  };

  const toggleBookmark = async (item) => {
    setError('');
    const next = !item.bookmarked;
    // Optimistic update: change the screen first, undo if the server says no.
    setItems((prev) => prev
      .map((x) => (x.id === item.id ? { ...x, bookmarked: next } : x))
      .filter((x) => !(filter === 'saved' && !x.bookmarked)));
    try {
      await (next ? api.put(`/resources/${item.id}/bookmark`) : api.del(`/resources/${item.id}/bookmark`));
    } catch (err) {
      setError(err.message);
      setReload((n) => n + 1);
    }
  };

  const download = (item) => api.download(`/resources/${item.id}/download`, item.file_name).catch((e) => setError(e.message));

  const previewFile = async (item) => {
    setError('');
    setPreviewingId(item.id);
    try {
      const blobUrl = await api.previewBlobUrl(`/resources/${item.id}/download?inline=true`, {
        version: `${item.created_at}:${item.size_bytes}:${item.file_name}`,
      });
      setPreview({ blobUrl, name: item.file_name, contentType: item.mime_type, download: () => api.download(`/resources/${item.id}/download`, item.file_name) });
    } catch (err) {
      setError(err.message);
    } finally {
      setPreviewingId(null);
    }
  };

  const remove = async (item) => {
    if (!window.confirm(`Delete "${item.title}" for everyone?`)) return;
    let headers;
    if (!item.is_mine) {
      const pin = window.prompt('Enter the admin upload PIN to delete another student’s file:');
      if (!pin) return;
      headers = { 'X-Upload-PIN': pin };
    }
    try {
      await api.del(`/resources/${item.id}`, headers);
      setItems((prev) => prev.filter((x) => x.id !== item.id));
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <section className="page library-page">
      <div className="page-head">
        <h1>Notes and PYQs</h1>
        <button className="btn" onClick={() => setShowUpload(true)}>Share a file</button>
      </div>

      {showUpload && (
        <UploadForm
          onCancel={() => setShowUpload(false)}
          folders={folders}
          onDone={() => { setShowUpload(false); clearFilters(); setReload((n) => n + 1); }}
        />
      )}

      <section className="library-tools">
        <label className="library-search">
          <span className="visually-hidden">Search notes and papers</span>
          <input className="in" type="search" placeholder="Search files, subjects, or chapters" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        <div className="chips">
        {FILTERS.map(([key, label]) => (
          <button key={key} className={`chip${filter === key ? ' on' : ''}`} onClick={() => setFilter(key)}>{label}</button>
        ))}
        </div>
        <div className="library-filter-row" aria-label="Filter shared files">
          <label className="field">Subject
            <select className="in" value={subject} onChange={(e) => { setSubject(e.target.value); setChapter(''); }}>
              <option value="">All subjects</option>
              {folders.map((folder) => <option key={folder.subject} value={folder.subject}>{folder.subject}</option>)}
            </select>
          </label>
          <label className="field">Chapter
            <select className="in" value={chapter} onChange={(e) => setChapter(e.target.value)}>
              <option value="">All chapters</option>
              {availableChapters.map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
          </label>
          <label className="field">Year
            <select className="in" value={year} onChange={(e) => setYear(e.target.value)}>
              <option value="">All years</option>
              {years.map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </label>
          {hasFilters && <button className="ghost library-clear" onClick={clearFilters}>Clear filters</button>}
        </div>
      </section>

      {error && <p className="error" role="alert">{error}</p>}

      <p className="muted small">Downloads of shared notes and PYQs are recorded and visible to admins.</p>

      <section className="card">
        {!items && <p className="muted">Loading…</p>}
        {items && visibleItems.length > 0 && <p className="muted small library-result-count">{visibleItems.length} {visibleItems.length === 1 ? 'file' : 'files'} found</p>}
        {items && visibleItems.length === 0 && (
          <p className="empty">
            {filter === 'saved' && !q && !subject && !chapter && !year ? 'You have not saved anything yet. Tap the bookmark on a file.' : hasFilters ? 'Nothing matches these filters yet.' : 'No files yet. Be the first to share one.'}
          </p>
        )}
        {visibleItems.length > 0 && Object.values(visibleItems.reduce((groups, resource) => {
          const key = resource.subject.trim().toLocaleLowerCase();
          if (!groups[key]) groups[key] = { name: resource.subject.trim(), files: [] };
          groups[key].files.push(resource);
          return groups;
        }, {})).sort((a, b) => a.name.localeCompare(b.name)).map((subject) => {
          const chapters = Object.values(subject.files.reduce((groups, resource) => {
            const name = resource.chapter?.trim() || 'General';
            const key = name.toLocaleLowerCase();
            if (!groups[key]) groups[key] = { name, files: [] };
            groups[key].files.push(resource);
            return groups;
          }, {})).sort((a, b) => a.name.localeCompare(b.name));
          return (
            <details className="subject-folder" key={subject.name.toLocaleLowerCase()}>
              <summary className="subject-folder-summary">
                <span className="folder-title"><span aria-hidden="true">📁</span> {subject.name}</span>
                <span className="folder-count">{subject.files.length} {subject.files.length === 1 ? 'file' : 'files'}</span>
              </summary>
              <div className="chapter-list">
                {chapters.map((chapter) => (
                  <details className="chapter-folder" key={chapter.name.toLocaleLowerCase()}>
                    <summary className="chapter-folder-summary">
                      <span>📂 {chapter.name}</span>
                      <span className="folder-count">{chapter.files.length}</span>
                    </summary>
                    <div className="resource-list">
                      {chapter.files.map((r) => (
                        <article className="resource-row" key={r.id}>
                          <div className="resource-info">
                            <div className="resource-name">{r.title}</div>
                            <div className="muted small">{r.kind}{r.year ? ` · ${r.year}` : ''} · {fileSize(r.size_bytes)} · {r.uploader_name || 'Former student'}</div>
                          </div>
                          <div className="resource-actions">
                            <button className="ghost resource-preview" onClick={() => previewFile(r)} disabled={previewingId === r.id}
                              aria-label={`Preview ${r.title}`} title="Preview">
                              {previewingId === r.id ? 'Opening…' : 'Preview'}
                            </button>
                            <button className={`icon-btn${r.bookmarked ? ' on' : ''}`} onClick={() => toggleBookmark(r)}
                              aria-pressed={r.bookmarked} aria-label={`${r.bookmarked ? 'Remove bookmark' : 'Bookmark'}: ${r.title}`} title={r.bookmarked ? 'Remove bookmark' : 'Bookmark'}>
                              <Icon name="bookmark" size={22} />
                            </button>
                            <button className="icon-btn" onClick={() => download(r)} aria-label={`Download ${r.title}`} title="Download"><Icon name="download" /></button>
                            <button className="icon-btn" onClick={() => remove(r)} aria-label={`Delete ${r.title}${r.is_mine ? '' : ' (admin PIN required)'}`} title="Delete"><Icon name="trash" /></button>
                          </div>
                        </article>
                      ))}
                    </div>
                  </details>
                ))}
              </div>
            </details>
          );
        })}
      </section>
      {preview && <FilePreviewModal file={preview} onClose={() => setPreview(null)} onDownload={preview.download} />}
    </section>
  );
}
