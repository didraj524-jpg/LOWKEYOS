import { useQuickAction } from '../components/useQuickAction.js';
import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import Icon from '../components/Icon.jsx';
import LibraryIcon from '../components/LibraryIcon.jsx';
import FilePreviewModal from '../components/FilePreviewModal.jsx';
import { usePageActivation } from '../components/usePageActivation.js';
import { fileSize } from '../format.js';
import LoadingSkeleton from '../components/LoadingSkeleton.jsx';
import ExpandableSearch from '../components/ExpandableSearch.jsx';
import { rankSmartMatches } from '../search.js';

const FILTERS = [['all', 'All'], ['Notes', 'Notes'], ['PYQ', 'PYQs'], ['saved', 'Saved']];
const EMPTY_FORM = { title: '', subject: '', chapter: '', kind: 'PYQ', year: '' };
const formatSeconds = (milliseconds) => `${(Math.max(0, milliseconds || 0) / 1000).toFixed(1)}s`;
const NEW_FILE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const isRecentlyUploaded = (createdAt) => {
  const age = Date.now() - new Date(createdAt).getTime();
  return age >= 0 && age < NEW_FILE_WINDOW_MS;
};

function UploadForm({ onDone, onCancel, folders, location }) {
  const [form, setForm] = useState(() => ({ ...EMPTY_FORM, ...location }));
  const [file, setFile] = useState(null);
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(null);
  const [compressionInfo, setCompressionInfo] = useState(null);
  const [uploadOriginal, setUploadOriginal] = useState(false);
  const [duplicates, setDuplicates] = useState([]);
  const [stepTimes, setStepTimes] = useState({});
  const stepTimesRef = useRef({});
  const compressionJob = useRef(null);
  const uploadController = useRef(null);
  const cancelRequested = useRef(false);
  const update = (field) => (e) => setForm({ ...form, [field]: e.target.value });
  const existingChapters = folders.find((folder) => folder.subject.trim().toLocaleLowerCase() === form.subject.trim().toLocaleLowerCase())?.chapters || [];
  const normalizedChapters = [...new Set(existingChapters.filter(Boolean))];

  useEffect(() => {
    // Wake a sleeping free-tier server when the upload form opens, before Submit.
    fetch('/api/health', { cache: 'no-store' }).catch(() => {});
  }, []);

  useEffect(() => {
    const subject = form.subject.trim();
    if (!subject) { setDuplicates([]); return undefined; }
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams({ subject, kind: form.kind });
      if (form.year) params.set('year', form.year);
      api.get(`/resources?${params}`).then((data) => {
        const normalizedSubject = subject.toLocaleLowerCase();
        setDuplicates((data.resources || []).filter((item) =>
          item.kind === form.kind
          && item.subject.trim().toLocaleLowerCase() === normalizedSubject
          && String(item.year || '') === String(form.year || ''),
        ));
      }).catch(() => setDuplicates([]));
    }, 350);
    return () => window.clearTimeout(timer);
  }, [form.subject, form.kind, form.year]);

  useEffect(() => {
    if (!busy) return undefined;
    const warnBeforeLeaving = (event) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warnBeforeLeaving);
    return () => window.removeEventListener('beforeunload', warnBeforeLeaving);
  }, [busy]);

  const finishCompression = (job, result) => {
    if (job.result) return;
    job.result = { ...result, durationMs: result.durationMs ?? Math.round(performance.now() - job.startedAt) };
    job.worker?.terminate();
    job.worker = null;
    job.resolve(job.result);
    if (compressionJob.current === job) setCompressionInfo(job.result);
  };

  const stopCompression = () => {
    const job = compressionJob.current;
    if (!job) return;
    finishCompression(job, { status: 'original', file: job.file, reason: 'Compression stopped; using the original PDF.' });
    compressionJob.current = null;
  };

  const startPdfCompression = (selectedFile, kind = form.kind, force = false) => {
    stopCompression();
    setCompressionInfo(null);
    if (!selectedFile || kind !== 'PYQ' || !/\.pdf$/i.test(selectedFile.name) || (uploadOriginal && !force)) return;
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
          const nextInfo = { status: 'checking', phase: event.data.phase, percent: event.data.percent, file: selectedFile };
          setCompressionInfo(nextInfo);
          setUploadProgress((current) => current?.phase === 'compressing'
            ? { phase: 'compressing', percent: event.data.percent }
            : current);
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
        durationMs: Math.round(performance.now() - job.startedAt),
      });
    };
    worker.onerror = () => finishCompression(job, {
      status: 'original', file: selectedFile, reason: 'Optimization failed; using the original PDF.',
    });
    let storedMbps = 5;
    try { storedMbps = Number(localStorage.getItem('campusos_pyq_upload_mbps')); }
    catch { /* Use the default estimate if browser storage is unavailable. */ }
    const pdfFile = selectedFile.type === 'application/pdf'
      ? selectedFile
      : new File([selectedFile], selectedFile.name, { type: 'application/pdf', lastModified: selectedFile.lastModified });
    worker.postMessage({
      file: pdfFile,
      estimatedUploadMbps: Number.isFinite(storedMbps) && storedMbps > 0 ? storedMbps : 5,
    });
  };

  useEffect(() => () => {
    stopCompression();
    uploadController.current?.abort();
  }, []);

  const uploadMbps = (bytes, startedAt) => {
    const seconds = Math.max(0.1, (performance.now() - startedAt) / 1000);
    const measured = Math.min(500, Math.max(0.1, (bytes * 8) / seconds / 1_000_000));
    try {
      const previous = Number(localStorage.getItem('campusos_pyq_upload_mbps'));
      const smoothed = Number.isFinite(previous) && previous > 0 ? previous * 0.7 + measured * 0.3 : measured;
      localStorage.setItem('campusos_pyq_upload_mbps', String(smoothed));
    } catch { /* Use the default estimate if browser storage is unavailable. */ }
  };

  const recordTimes = (next) => {
    stepTimesRef.current = { ...stepTimesRef.current, ...next };
    setStepTimes(stepTimesRef.current);
  };

  const prepareUploadFile = async (originalFile) => {
    const job = compressionJob.current;
    if (uploadOriginal || form.kind !== 'PYQ' || !/\.pdf$/i.test(originalFile.name) || !job || job.file !== originalFile) return originalFile;
    let result = job.result;
    if (!result) {
      const waitStartedAt = performance.now();
      setUploadProgress({ phase: 'compressing', percent: compressionInfo?.percent || 0 });
      result = await job.promise;
      recordTimes({ waitingMs: Math.round(performance.now() - waitStartedAt) });
    }
    return result?.status === 'compressed' ? result.file : originalFile;
  };

  const submit = async (e) => {
    e.preventDefault();
    if (!file) return setError('Choose a file to upload');
    if (file.size > 50 * 1024 * 1024) return setError('File must be 50 MB or smaller');
    setError('');
    stepTimesRef.current = {};
    setStepTimes({});
    cancelRequested.current = false;
    const controller = new AbortController();
    uploadController.current = controller;
    const { signal } = controller;
    const totalStartedAt = performance.now();
    let targetKey = null;
    let activeMultipart = null;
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
      controller.abort();
      uploadController.current = null;
      return;
    }

    const throwIfCancelled = () => {
      if (signal.aborted) throw new Error('The upload was cancelled.');
    };
    const uploadThroughServer = async () => {
      const data = new FormData();
      Object.entries(form).forEach(([k, v]) => v && data.append(k, v));
      data.append('file', uploadFile);
      progress({ phase: 'sending', percent: 0 });
      const startedAt = performance.now();
      await api.uploadWithProgress('/resources', data, progress, { 'X-Upload-PIN': pin }, { signal });
      uploadMbps(uploadFile.size, startedAt);
      recordTimes({ sendingMs: Math.round(performance.now() - startedAt) });
    };

    let uploadFile = file;
    try {
      uploadFile = await prepareUploadFile(file);
      throwIfCancelled();
      const compressionResult = compressionJob.current?.file === file ? compressionJob.current.result : null;
      const compressionMs = compressionResult?.durationMs || 0;
      recordTimes({ compressionMs });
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
      throwIfCancelled();
      targetKey = uploadTarget?.key || null;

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
        activeMultipart = multipart || null;

        if (multipart) {
          const sentParts = new Array(multipart.parts.length).fill(0);
          let nextPartIndex = 0;
          let multipartFailed = false;
          const uploadPart = async () => {
            while (!multipartFailed && nextPartIndex < multipart.parts.length) {
              throwIfCancelled();
              const index = nextPartIndex++;
              const { partNumber } = multipart.parts[index];
              const start = (partNumber - 1) * multipart.partSize;
              const blob = uploadFile.slice(start, Math.min(uploadFile.size, start + multipart.partSize));
              let uploadUrl = multipart.parts[index].uploadUrl;
              let lastError;
              for (let attempt = 0; attempt < 3; attempt += 1) {
                throwIfCancelled();
                try {
                  await api.uploadPartToUrl(uploadUrl, blob, (loaded) => {
                    sentParts[index] = loaded;
                    const sent = sentParts.reduce((sum, value) => sum + value, 0);
                    progress({ phase: 'sending', percent: Math.min(99, Math.floor((sent / uploadFile.size) * 100)) });
                  }, { signal });
                  lastError = null;
                  break;
                } catch (err) {
                  lastError = err;
                  if (signal.aborted) throw err;
                  if (attempt < 2) {
                    const refreshed = await api.post('/resources/multipart-part-url', {
                      key: uploadTarget.key, uploadId: multipart.uploadId, partNumber,
                    }, { 'X-Upload-PIN': pin });
                    uploadUrl = refreshed.uploadUrl;
                    sentParts[index] = 0;
                  }
                }
              }
              if (lastError) { multipartFailed = true; throw lastError; }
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
            recordTimes({ sendingMs: Math.round(performance.now() - transferStartedAt) });
            progress({ phase: 'processing', percent: 100 });
            await api.post('/resources/finish-multipart-upload', {
              key: uploadTarget.key,
              uploadId: multipart.uploadId,
            }, { 'X-Upload-PIN': pin });
            directUploadSucceeded = true;
            activeMultipart = null;
          } catch (err) {
            await api.post('/resources/abort-multipart-upload', {
              key: uploadTarget.key,
              uploadId: multipart.uploadId,
            }, { 'X-Upload-PIN': pin }).catch(() => {});
            activeMultipart = null;
            if (signal.aborted) throw err;
          }
        }

        if (!directUploadSucceeded) {
          const transferStartedAt = performance.now();
          for (let attempt = 0; attempt < 2; attempt += 1) {
            throwIfCancelled();
            try {
              progress({ phase: 'sending', percent: 0 });
              const signedUrl = attempt === 0
                ? uploadTarget
                : await api.post('/resources/refresh-upload-url', { key: uploadTarget.key }, { 'X-Upload-PIN': pin });
              await api.uploadToUrl(signedUrl.uploadUrl, uploadFile, signedUrl.contentType, progress, { signal });
              directUploadSucceeded = true;
              break;
            } catch (err) {
              if (signal.aborted) throw err;
            }
          }
          if (directUploadSucceeded) {
            uploadMbps(uploadFile.size, transferStartedAt);
            recordTimes({ sendingMs: Math.round(performance.now() - transferStartedAt) });
          } else {
            await api.post('/resources/abort-upload', { key: uploadTarget.key }, { 'X-Upload-PIN': pin }).catch(() => {});
            await uploadThroughServer();
          }
        }

        if (directUploadSucceeded) {
          progress({ phase: 'finalizing', percent: 100 });
          const savingStartedAt = performance.now();
          await api.post('/resources/complete-upload', { ...metadata, key: uploadTarget.key }, { 'X-Upload-PIN': pin });
          recordTimes({ savingMs: Math.round(performance.now() - savingStartedAt) });
        }
      }
      throwIfCancelled();
      const times = { ...stepTimesRef.current, ...(compressionResult?.durationMs ? { compressionMs: compressionResult.durationMs } : {}) };
      const summary = { ...times, finalBytes: uploadFile.size, originalBytes: file.size, completedAt: new Date().toISOString(), totalMs: Math.round(performance.now() - totalStartedAt) };
      try { localStorage.setItem('campusos_last_pyq_upload_timing', JSON.stringify(summary)); }
      catch { /* The on-screen summary still works without browser storage. */ }
      onDone(summary);
    } catch (err) {
      if (activeMultipart && targetKey) await api.post('/resources/abort-multipart-upload', {
        key: targetKey, uploadId: activeMultipart.uploadId,
      }, { 'X-Upload-PIN': pin }).catch(() => {});
      if (targetKey) await api.post('/resources/abort-upload', { key: targetKey }, { 'X-Upload-PIN': pin }).catch(() => {});
      setError(signal.aborted || cancelRequested.current ? 'Upload cancelled. Temporary upload data was discarded.' : err.message);
      setBusy(false);
      setUploadProgress(null);
    } finally {
      if (uploadController.current === controller) uploadController.current = null;
    }
  };

  const cancelUpload = () => {
    cancelRequested.current = true;
    stopCompression();
    uploadController.current?.abort();
  };

  return (
    <form className="dropzone" onSubmit={submit}>
      {location?.subject ? <p className="library-upload-destination"><strong>Uploading to</strong> {location.subject}{location.chapter ? ` / ${location.chapter}` : ' / General'}</p>
        : <p className="muted small">Choose a subject and optional chapter for this file.</p>}
      <div className="form-row">
        <label className="field" style={{ flexBasis: 260 }}>Title
          <input className="in" value={form.title} onChange={update('title')} required maxLength={150} placeholder="e.g. End-sem paper 2025" />
        </label>
        {!location?.subject && <label className="field">Subject folder
          <input className="in" list="campusos-subject-folders" value={form.subject} onChange={update('subject')} required maxLength={100} placeholder="Choose existing or type new…" />
          <datalist id="campusos-subject-folders">{folders.map((folder) => <option key={folder.subject} value={folder.subject} />)}</datalist>
        </label>}
        {!location?.subject && <label className="field">Chapter folder (optional)
          <input className="in" list="campusos-chapter-folders" value={form.chapter} onChange={update('chapter')} maxLength={100} placeholder="Choose existing or type new…" />
          <datalist id="campusos-chapter-folders">{normalizedChapters.map((chapter) => <option key={chapter} value={chapter} />)}</datalist>
        </label>}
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
        <div className="field" style={{ flexBasis: 260 }}>
          <label htmlFor="resource-upload-file">File (PDF, PNG, JPG or WEBP, up to 50 MB)</label>
          <input id="resource-upload-file" className="in" type="file" accept=".pdf,.png,.jpg,.jpeg,.webp" onChange={(event) => {
            const selected = event.target.files?.[0] || null;
            setFile(selected);
            startPdfCompression(selected);
          }} style={{ padding: '8px 12px' }} />
          {file && <span className="muted small">Selected: {fileSize(file.size)}</span>}
          {file?.type === 'application/pdf' && form.kind === 'PYQ' && (
            <label className="small upload-original-toggle">
              <input type="checkbox" role="switch" aria-checked={uploadOriginal} checked={uploadOriginal} onChange={(event) => {
                const useOriginal = event.target.checked;
                setUploadOriginal(useOriginal);
                if (useOriginal) {
                  stopCompression();
                  setCompressionInfo({ status: 'original', file, reason: 'Original PDF selected; scan quality will be preserved.' });
                } else {
                  startPdfCompression(file, form.kind, true);
                }
              }} />
              <span className="toggle-switch-track" aria-hidden="true" />
              <span>Upload original PDF (preserve scan quality)</span>
            </label>
          )}
          {compressionInfo?.status === 'checking' && <span className="muted small" role="status">
            Checking a sample and optimizing this PYQ in the background{compressionInfo.phase ? ` · ${compressionInfo.phase}` : ''}{Number.isFinite(compressionInfo.percent) ? ` · ${compressionInfo.percent}%` : ''}…
          </span>}
          {compressionInfo?.status === 'compressed' && <span className="muted small" role="status">
            PDF ready: {fileSize(file.size)} → {fileSize(compressionInfo.file.size)} ({Math.round(compressionInfo.savings)}% smaller). Upload will start with this file.
          </span>}
          {compressionInfo?.status === 'original' && compressionInfo.reason && <span className="muted small" role="status">
            PDF ready to upload · {fileSize(file?.size || 0)}. {compressionInfo.reason}
          </span>}
        </div>
      </div>
      {duplicates.length > 0 && <div className="card" role="status">
        <strong>Possible duplicate</strong>: {duplicates.length} {form.kind === 'PYQ' ? 'paper' : 'notes file'}{duplicates.length === 1 ? '' : 's'} already exist for {form.subject}{form.year ? ` (${form.year})` : ''}. Check the list before sharing another copy.
      </div>}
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
          {Object.keys(stepTimes).length > 0 && <span className="muted small">
            Steps so far: compression {formatSeconds(stepTimes.compressionMs)} · waiting {formatSeconds(stepTimes.waitingMs)} · sending {formatSeconds(stepTimes.sendingMs)} · saving {formatSeconds(stepTimes.savingMs)}
          </span>}
        </div>
      )}
      <div className="form-row">
        <button className="btn" disabled={busy}>{busy ? 'Uploading…' : 'Share with everyone'}</button>
        <button type="button" className="ghost" onClick={busy ? cancelUpload : onCancel}>{busy ? 'Cancel upload' : 'Cancel'}</button>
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
  const [uploadLocation, setUploadLocation] = useState(null);
  const [newFolder, setNewFolder] = useState(null);
  const [folderName, setFolderName] = useState('');
  const [openFolder, setOpenFolder] = useState(null);
  const [reload, setReload] = useState(0);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState(null);
  const [previewingId, setPreviewingId] = useState(null);
  const [lastUploadSummary, setLastUploadSummary] = useState(null);
  const [searchPending, setSearchPending] = useState(false);
  const [unreadFiles, setUnreadFiles] = useState([]);
  const [fuzzyFallback, setFuzzyFallback] = useState(false);

  useEffect(() => {
    let active = true;
    const refresh = () => api.get('/notifications').then((data) => {
      if (active) setUnreadFiles(data.unreadFiles || []);
    }).catch(() => {});
    refresh();
    window.addEventListener('campusos:notifications-read', refresh);
    window.addEventListener('campusos:shared-update', refresh);
    window.addEventListener('focus', refresh);
    return () => { active = false; window.removeEventListener('campusos:notifications-read', refresh); window.removeEventListener('campusos:shared-update', refresh); window.removeEventListener('focus', refresh); };
  }, []);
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
    let active = true;
    const params = new URLSearchParams();
    if (!q.trim()) params.set('order', 'oldest');
    if (q.trim()) params.set('q', q.trim());
    if (filter === 'Notes' || filter === 'PYQ') params.set('kind', filter);
    if (filter === 'saved') params.set('saved', 'true');
    if (subject) params.set('subject', subject);
    if (chapter) params.set('chapter', chapter);
    if (year) params.set('year', year);
    setSearchPending(Boolean(q.trim()));
    setFuzzyFallback(false);
    const t = setTimeout(async () => {
      try {
        const result = await api.get(`/resources?${params}`);
        let found = result.resources || [];
        let suggested = false;
        if (!found.length && q.trim()) {
          const broadParams = new URLSearchParams(params);
          broadParams.delete('q');
          broadParams.set('limit', '300');
          const broadResult = await api.get(`/resources?${broadParams}`);
          found = rankSmartMatches(broadResult.resources || [], q, (resource) => `${resource.title} ${resource.subject} ${resource.chapter || ''} ${resource.kind} ${resource.year || ''}`).slice(0, 16);
          suggested = found.length > 0;
        }
        if (active) {
          setItems(found);
          setFuzzyFallback(suggested);
          setError('');
        }
      } catch (err) {
        if (active) setError(err.message);
      } finally {
        if (active) setSearchPending(false);
      }
    }, q.trim() ? 180 : 0);
    return () => { active = false; clearTimeout(t); };
  }, [q, filter, subject, chapter, year, reload]);

  const clearFilters = () => {
    setQ(''); setFilter('all'); setSubject(''); setChapter(''); setYear('');
  };

  const openUpload = (location = {}) => {
    setNewFolder(null);
    setUploadLocation({ ...(filter === 'Notes' ? { kind: 'Notes' } : {}), ...location });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  useQuickAction('upload-pyq', () => openUpload({ kind: 'PYQ' }));
  const startFolder = (subjectName = '') => {
    setFolderName('');
    setNewFolder({ subject: subjectName });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const prepareFolder = (event) => {
    event.preventDefault();
    const name = folderName.trim();
    if (!name || !newFolder) return;
    openUpload(newFolder.subject ? { subject: newFolder.subject, chapter: name } : { subject: name });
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

  const markFileRead = (id) => {
    if (!unreadFiles.some((file) => String(file.id) === String(id))) return;
    api.post(`/notifications/read-file/${id}`).then(() => {
      setUnreadFiles((files) => files.filter((file) => String(file.id) !== String(id)));
      window.dispatchEvent(new Event('campusos:notifications-read'));
    }).catch(() => {});
  };
  const markFolderRead = (subjectName, chapterName = '') => {
    const normalize = (value) => value.trim().toLocaleLowerCase();
    const ids = unreadFiles.filter((file) => normalize(file.subject) === normalize(subjectName)
      && (!chapterName || normalize(file.chapter) === normalize(chapterName))).map((file) => file.id);
    if (!ids.length) return;
    const save = async () => {
      for (let i = 0; i < ids.length; i += 1000) {
        const batch = ids.slice(i, i + 1000);
        await api.post('/notifications/read-files', { ids: batch });
        const read = new Set(batch.map(String));
        setUnreadFiles((files) => files.filter((file) => !read.has(String(file.id))));
      }
      window.dispatchEvent(new Event('campusos:notifications-read'));
    };
    save().catch(() => {});
  };
  const download = (item) => {
    markFileRead(item.id);
    return api.download(`/resources/${item.id}/download`, item.file_name).catch((e) => setError(e.message));
  };

  const previewFile = async (item) => {
    setError('');
    setPreviewingId(item.id);
    try {
      const blobUrl = await api.previewUrl(`/resources/${item.id}/download?inline=true`, {
        version: `${item.created_at}:${item.size_bytes}:${item.file_name}`,
      });
      setPreview({ blobUrl, name: item.file_name, contentType: item.mime_type, download: () => api.download(`/resources/${item.id}/download`, item.file_name) });
      markFileRead(item.id);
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

  const renderFile = (r, showLocation = false) => (
    <article className="resource-row" key={r.id}>
      {r.mime_type === 'application/pdf' && isRecentlyUploaded(r.created_at) && <span className="library-new-corner">New</span>}
      <LibraryIcon type="document" mime={r.mime_type} />
      <div className="resource-info">
        <div className="resource-name">{r.title}</div>
        {showLocation && <div className="resource-location">{r.subject} / {r.chapter?.trim() || 'General'}</div>}
        <div className="muted small">{r.kind}{r.year ? ` · ${r.year}` : ''} · {fileSize(r.size_bytes)} · {r.uploader_name || 'Former student'}</div>
      </div>
      <div className="resource-actions">
        <button className="ghost resource-preview" onClick={() => previewFile(r)} disabled={previewingId === r.id}
          aria-label={`Preview ${r.title}`} title="Preview">{previewingId === r.id ? 'Opening…' : 'Preview'}</button>
        <button className={`icon-btn${r.bookmarked ? ' on' : ''}`} onClick={() => toggleBookmark(r)}
          aria-pressed={r.bookmarked} aria-label={`${r.bookmarked ? 'Remove bookmark' : 'Bookmark'}: ${r.title}`} title={r.bookmarked ? 'Remove bookmark' : 'Bookmark'}>
          <Icon name="bookmark" size={22} />
        </button>
        <button className="icon-btn" onClick={() => download(r)} aria-label={`Download ${r.title}`} title="Download"><Icon name="download" /></button>
        <button className="icon-btn" onClick={() => remove(r)} aria-label={`Delete ${r.title}${r.is_mine ? '' : ' (admin PIN required)'}`} title="Delete"><Icon name="trash" /></button>
      </div>
    </article>
  );

  return (
    <section className="page library-page">
      <div className="page-head">
        <h1>Notes and PYQs</h1>
        <div className="library-folder-actions">
          <button className="ghost" onClick={() => { setUploadLocation(null); startFolder(); }}>New subject folder</button>
          <button className="btn" onClick={() => openUpload()}>Share a file</button>
        </div>
      </div>

      {newFolder && <form className="dropzone" onSubmit={prepareFolder}>
        <label className="field">{newFolder.subject ? `New chapter in ${newFolder.subject}` : 'New subject folder name'}
          <input className="in" autoFocus required maxLength={100} value={folderName} onChange={(event) => setFolderName(event.target.value)} />
        </label>
        <p className="muted small">The folder appears for everyone after you share its first file.</p>
        <div className="library-folder-actions"><button className="btn">Continue to upload</button>
          <button className="ghost" type="button" onClick={() => setNewFolder(null)}>Cancel</button></div>
      </form>}
      {uploadLocation && (
        <UploadForm
          onCancel={() => setUploadLocation(null)}
          folders={folders}
          location={uploadLocation}
          onDone={(summary) => {
            setLastUploadSummary(summary); setUploadLocation(null); clearFilters();
            setOpenFolder({ subject: uploadLocation.subject || '', chapter: uploadLocation.chapter || 'General' });
            setReload((n) => n + 1);
          }}
        />
      )}
      {lastUploadSummary && <p className="success" role="status">
        Upload complete · {fileSize(lastUploadSummary.originalBytes)} → {fileSize(lastUploadSummary.finalBytes)}. Compression {formatSeconds(lastUploadSummary.compressionMs)}, waiting {formatSeconds(lastUploadSummary.waitingMs)}, sending {formatSeconds(lastUploadSummary.sendingMs)}, saving {formatSeconds(lastUploadSummary.savingMs)}.
      </p>}

      <section className="library-tools">
        <ExpandableSearch className="library-search" label="Search notes and papers" placeholder="Search files, subjects, or chapters" value={q} onChange={setQ} suggestions={folders.flatMap((folder) => [folder.subject, ...(folder.chapters || [])])} />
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
        {(!items || searchPending) && <LoadingSkeleton variant="rows" count={3} label={searchPending ? 'Searching files' : 'Loading files'} />}
        {items && !searchPending && fuzzyFallback && <p className="muted small library-result-count">No exact matches. Showing the closest matches.</p>}
        {items && !searchPending && !fuzzyFallback && visibleItems.length > 0 && <p className="muted small library-result-count">{visibleItems.length} {visibleItems.length === 1 ? 'file' : 'files'} found</p>}
        {items && !searchPending && visibleItems.length === 0 && (
          <p className="empty">
            {filter === 'saved' && !q && !subject && !chapter && !year ? 'You have not saved anything yet. Tap the bookmark on a file.' : hasFilters ? 'Nothing matches these filters yet.' : 'No files yet. Be the first to share one.'}
          </p>
        )}
        {!searchPending && q.trim() && visibleItems.length > 0 && <div className="library-search-results">
          {visibleItems.map((resource) => renderFile(resource, true))}
        </div>}
        {!searchPending && !q.trim() && visibleItems.length > 0 && Object.values(visibleItems.reduce((groups, resource) => {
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
            <details className="subject-folder" key={subject.name.toLocaleLowerCase()}
              open={openFolder?.subject === subject.name}>
              <summary className="subject-folder-summary" onClick={(event) => {
                event.preventDefault();
                setOpenFolder((current) => current?.subject === subject.name ? null : { subject: subject.name, chapter: '' });
              }}>
                <span className="folder-title"><LibraryIcon type="subject" folder={subject.name} /> {subject.name}</span>
                <span className="folder-count">{subject.files.length} {subject.files.length === 1 ? 'file' : 'files'}</span>
                {unreadFiles.filter((file) => file.subject.trim().toLowerCase() === subject.name.toLowerCase()).length > 0 && <span className="library-unread-badge" aria-label="Unread files">{unreadFiles.filter((file) => file.subject.trim().toLowerCase() === subject.name.toLowerCase()).length}</span>}
              </summary>
              <div className="chapter-list">
                <div className="library-folder-actions">
                  <button className="ghost" onClick={() => openUpload({ subject: subject.name })}>Add file</button>
                  <button className="ghost" onClick={() => { setUploadLocation(null); startFolder(subject.name); }}>New chapter folder</button>
                </div>
                {chapters.map((chapter) => (
                  <details className="chapter-folder" key={chapter.name.toLocaleLowerCase()}
                    open={openFolder?.subject === subject.name && openFolder?.chapter === chapter.name}>
                    <summary className="chapter-folder-summary" onClick={(event) => {
                      event.preventDefault();
                      if (openFolder?.chapter !== chapter.name) markFolderRead(subject.name, chapter.name);
                      setOpenFolder((current) => ({ subject: subject.name, chapter: current?.chapter === chapter.name ? '' : chapter.name }));
                    }}>
                      <span className="folder-title"><LibraryIcon type="chapter" folder={`${subject.name}/${chapter.name}`} /> {chapter.name}</span>
                      <span className="folder-count">{chapter.files.length}</span>
                      {unreadFiles.filter((file) => file.subject.trim().toLowerCase() === subject.name.toLowerCase() && file.chapter.toLowerCase() === chapter.name.toLowerCase()).length > 0 && <span className="library-unread-badge" aria-label="Unread files">{unreadFiles.filter((file) => file.subject.trim().toLowerCase() === subject.name.toLowerCase() && file.chapter.toLowerCase() === chapter.name.toLowerCase()).length}</span>}
                    </summary>
                    <div className="resource-list">
                      <button className="ghost" onClick={() => openUpload({ subject: subject.name, chapter: chapter.name === 'General' ? '' : chapter.name })}>Add file to this folder</button>
                      {[...chapter.files].sort((a, b) => new Date(a.created_at) - new Date(b.created_at) || Number(a.id) - Number(b.id)).map((r) => renderFile(r))}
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
