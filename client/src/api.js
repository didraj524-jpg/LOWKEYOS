// All communication with the Express backend goes through this file.
import {
  getOfflineUser, getOfflineApiResponse, getOfflinePreview,
  saveOfflineApiResponse, saveOfflinePreview,
} from './offline.js';

const DEFAULT_PREVIEW_CACHE_AGE_MS = 180 * 24 * 60 * 60 * 1000;
const GET_CACHE_AGE_MS = 4_000;
const getCache = new Map();
// Keep recently opened previews in memory as well as IndexedDB. This avoids
// repeated disk reads and coalesces two sections opening the same file at once.
const PREVIEW_MEMORY_LIMIT_BYTES = 64 * 1024 * 1024;
const previewMemory = new Map();
const previewFetches = new Map();
const previewStreamUrls = new Map();
const previewUrlFetches = new Map();
let previewMemoryBytes = 0;
let previewGeneration = 0;

function clearPreviewMemory() {
  previewGeneration += 1;
  previewMemory.clear();
  previewFetches.clear();
  previewStreamUrls.clear();
  previewUrlFetches.clear();
  previewMemoryBytes = 0;
}

function rememberPreview(key, blob, maxAgeMs) {
  if (!blob?.size || blob.size > PREVIEW_MEMORY_LIMIT_BYTES) return;
  const previous = previewMemory.get(key);
  if (previous) previewMemoryBytes -= previous.blob.size;
  previewMemory.delete(key);
  previewMemory.set(key, { blob, expiresAt: Date.now() + maxAgeMs });
  previewMemoryBytes += blob.size;
  while (previewMemoryBytes > PREVIEW_MEMORY_LIMIT_BYTES && previewMemory.size) {
    const oldestKey = previewMemory.keys().next().value;
    const oldest = previewMemory.get(oldestKey);
    previewMemoryBytes -= oldest.blob.size;
    previewMemory.delete(oldestKey);
  }
}

const TOKEN_KEY = 'campusos_token';

export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const setToken = (token) => {
  if (getToken() !== (token || null)) clearPreviewMemory();
  token ? localStorage.setItem(TOKEN_KEY, token) : localStorage.removeItem(TOKEN_KEY);
};

// AuthProvider registers a function here that logs the user out when the server says 401.
let onUnauthorized = () => {};
export const setUnauthorizedHandler = (fn) => { onUnauthorized = fn; };

export function invalidateGetCache() {
  getCache.clear();
}

const OFFLINE_CACHEABLE_PATHS = new Set([
  '/dashboard', '/timetable', '/timetable/official', '/deadlines', '/deadlines/official',
  '/board/posts', '/board/quota', '/polls', '/resources', '/resources/folders', '/support',
]);
const canCacheOffline = (method, url) => method === 'GET' && OFFLINE_CACHEABLE_PATHS.has(url.split('?')[0]);
const directQuery = (url) => `${url}${url.includes('?') ? '&' : '?'}direct=true`;

function emitApiOnline() {
  window.dispatchEvent(new Event('campusos:api-online'));
}

async function readCachedResponse(url) {
  const cachedUser = getOfflineUser();
  if (!cachedUser?.id) return null;
  const record = await getOfflineApiResponse(cachedUser.id, url);
  if (record) {
    window.dispatchEvent(new CustomEvent('campusos:offline-data', { detail: { savedAt: record.savedAt } }));
    return record.data;
  }
  return null;
}

async function request(method, url, { json, form, headers: extraHeaders = {} } = {}) {
  const headers = {};
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  Object.assign(headers, extraHeaders);

  let body;
  if (json !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(json);
  } else if (form) {
    body = form; // the browser sets the multipart Content-Type itself
  }

  let res;
  try {
    res = await fetch(`/api${url}`, { method, headers, body });
  } catch {
    if (!navigator.onLine && canCacheOffline(method, url)) {
      const cached = await readCachedResponse(url);
      if (cached !== null) return cached;
    }
    throw new Error('Cannot reach the server. Check your internet connection.');
  }

  emitApiOnline();

  if (res.status === 401 && token) onUnauthorized();

  if (res.status === 204) return null;
  const isJson = (res.headers.get('content-type') || '').includes('application/json');
  const data = isJson ? await res.json() : null;
  if (!res.ok) {
    const error = new Error(data?.error || `Request failed (${res.status})`);
    error.status = res.status;
    throw error;
  }
  if (canCacheOffline(method, url) && data !== null) {
    const cachedUser = getOfflineUser();
    if (cachedUser?.id) await saveOfflineApiResponse(cachedUser.id, url, data).catch(() => {});
  }
  return data;
}

async function cachedGet(url) {
  const token = getToken() || '';
  const key = `${token}:${url}`;
  const current = getCache.get(key);
  if (current && current.expiresAt > Date.now()) return current.promise;
  const promise = request('GET', url).catch((error) => {
    getCache.delete(key);
    throw error;
  });
  while (getCache.size >= 100) getCache.delete(getCache.keys().next().value);
  getCache.set(key, { expiresAt: Date.now() + GET_CACHE_AGE_MS, promise });
  return promise;
}

async function mutate(method, url, options = {}) {
  const result = await request(method, url, options);
  invalidateGetCache();
  return result;
}

async function subscribeLiveUpdates(onUpdate) {
  let stopped = false;
  let activeController = null;

  const connect = async () => {
    if (stopped || activeController || document.visibilityState !== 'visible' || !navigator.onLine) return;
    const controller = new AbortController();
    activeController = controller;
    try {
      const token = getToken();
      if (!token) return;
      const response = await fetch('/api/events', {
        headers: { Authorization: `Bearer ${token}`, Accept: 'text/event-stream' },
        cache: 'no-store',
        signal: controller.signal,
      });
      if (response.status === 401) onUnauthorized();
      if (!response.ok || !response.body) throw new Error('Live update stream unavailable');
      invalidateGetCache();
      onUpdate({ kind: 'reconnected' });
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      while (!stopped) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const frames = buffer.split(/\r?\n\r?\n/);
        buffer = frames.pop() || '';
        for (const frame of frames) {
          const dataLine = frame.split(/\r?\n/).find((line) => line.startsWith('data:'));
          if (!dataLine) continue;
          try {
            const event = JSON.parse(dataLine.slice(5).trim());
            invalidateGetCache();
            onUpdate(event);
          } catch { /* Ignore malformed event frames and keep the stream alive. */ }
        }
      }
      if (!stopped && document.visibilityState === 'visible' && navigator.onLine) throw new Error('Live update stream ended');
    } catch {
      // Reconnect on foreground/network recovery or the next real API request.
      // Avoid a retry timer that would keep Render's free service awake.
    } finally {
      if (activeController === controller) activeController = null;
    }
  };

  const handleActivity = () => {
    if (stopped) return;
    if (document.visibilityState === 'visible' && navigator.onLine) {
      connect();
    } else {
      const controller = activeController;
      activeController = null;
      controller?.abort();
    }
  };
  document.addEventListener('visibilitychange', handleActivity);
  window.addEventListener('online', handleActivity);
  window.addEventListener('offline', handleActivity);
  window.addEventListener('focus', handleActivity);
  window.addEventListener('campusos:api-online', handleActivity);
  const stop = () => {
    stopped = true;
    document.removeEventListener('visibilitychange', handleActivity);
    window.removeEventListener('online', handleActivity);
    window.removeEventListener('offline', handleActivity);
    window.removeEventListener('focus', handleActivity);
    window.removeEventListener('campusos:api-online', handleActivity);
    activeController?.abort();
  };
  connect();
  return stop;
}

export const api = {
  get: cachedGet,
  post: (url, json, headers) => mutate('POST', url, { json, headers }),
  put: (url, json) => mutate('PUT', url, { json }),
  patch: (url, json) => mutate('PATCH', url, { json }),
  del: (url, headers) => mutate('DELETE', url, { headers }),
  subscribeLiveUpdates,
  upload: (url, form, headers) => mutate('POST', url, { form, headers }),
  uploadWithProgress: (url, form, onProgress = () => {}, extraHeaders = {}, { signal } = {}) => new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const token = getToken();
    xhr.open('POST', `/api${url}`);
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    Object.entries(extraHeaders).forEach(([name, value]) => xhr.setRequestHeader(name, value));
    xhr.upload.addEventListener('progress', (event) => {
      if (!event.lengthComputable) return;
      onProgress({ phase: 'sending', percent: Math.min(100, Math.round((event.loaded / event.total) * 100)) });
    });
    xhr.upload.addEventListener('load', () => onProgress({ phase: 'processing', percent: 100 }));
    xhr.addEventListener('load', () => {
      emitApiOnline();
      if (xhr.status === 401 && token) onUnauthorized();
      if (xhr.status === 204) {
        resolve(null);
        return;
      }
      const isJson = (xhr.getResponseHeader('content-type') || '').includes('application/json');
      let data = null;
      if (isJson) {
        try { data = JSON.parse(xhr.responseText); }
        catch { reject(new Error('The server returned an invalid response.')); return; }
      }
      if (xhr.status < 200 || xhr.status >= 300) {
        reject(new Error(data?.error || `Request failed (${xhr.status})`));
        return;
      }
      invalidateGetCache();
      resolve(data);
    });
    xhr.addEventListener('error', () => reject(new Error('Cannot reach the server. Check your internet connection.')));
    xhr.addEventListener('abort', () => reject(new Error('The upload was cancelled.')));
    if (signal?.aborted) { reject(new Error('The upload was cancelled.')); return; }
    signal?.addEventListener('abort', () => xhr.abort(), { once: true });
    xhr.send(form);
  }),
  uploadToUrl: (url, file, contentType, onProgress = () => {}, { signal } = {}) => new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.setRequestHeader('Content-Type', contentType);
    xhr.upload.addEventListener('progress', (event) => {
      if (!event.lengthComputable) return;
      onProgress({ phase: 'sending', percent: Math.min(100, Math.round((event.loaded / event.total) * 100)) });
    });
    xhr.upload.addEventListener('load', () => onProgress({ phase: 'processing', percent: 100 }));
    xhr.addEventListener('load', () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new Error(`Object storage rejected the upload (${xhr.status}).`));
    });
    xhr.addEventListener('error', () => reject(new Error('Direct upload could not connect to storage.')));
    xhr.addEventListener('abort', () => reject(new Error('The upload was cancelled.')));
    if (signal?.aborted) { reject(new Error('The upload was cancelled.')); return; }
    signal?.addEventListener('abort', () => xhr.abort(), { once: true });
    xhr.send(file);
  }),
  uploadPartToUrl: (url, part, onProgress = () => {}, { signal } = {}) => new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.upload.addEventListener('progress', (event) => {
      if (event.lengthComputable) onProgress(Math.min(part.size, event.loaded));
    });
    xhr.addEventListener('load', () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new Error(`Object storage rejected an upload part (${xhr.status}).`));
    });
    xhr.addEventListener('error', () => reject(new Error('Direct upload could not connect to storage.')));
    xhr.addEventListener('abort', () => reject(new Error('The upload was cancelled.')));
    if (signal?.aborted) { reject(new Error('The upload was cancelled.')); return; }
    signal?.addEventListener('abort', () => xhr.abort(), { once: true });
    xhr.send(part);
  }),
  uploadPut: (url, form, headers) => mutate('PUT', url, { form, headers }),

  async previewBlobUrl(url, { version = '', maxAgeMs = DEFAULT_PREVIEW_CACHE_AGE_MS } = {}) {
    const token = getToken();
    const userId = getOfflineUser()?.id;
    const generation = previewGeneration;
    const cacheKey = `${generation}:${userId || 'session'}:${url}::${version}`;
    const memory = previewMemory.get(cacheKey);
    if (memory && memory.expiresAt > Date.now()) {
      previewMemory.delete(cacheKey);
      previewMemory.set(cacheKey, memory);
      return URL.createObjectURL(memory.blob);
    }
    if (memory) {
      previewMemoryBytes -= memory.blob.size;
      previewMemory.delete(cacheKey);
    }

    let pending = previewFetches.get(cacheKey);
    if (!pending) {
      pending = (async () => {
        let blob = userId
          ? await getOfflinePreview(userId, `${url}::${version}`, maxAgeMs).catch(() => null)
          : null;
        if (!blob) {
          let res;
          const headers = token ? { Authorization: `Bearer ${token}` } : {};
          try {
            res = await fetch(`/api${directQuery(url)}`, { headers });
            if (res.ok && (res.headers.get('content-type') || '').includes('application/json')) {
              const direct = await res.json();
              if (direct?.url) {
                try { res = await fetch(direct.url, { mode: 'cors' }); }
                catch { res = null; }
                if (!res?.ok) res = await fetch(`/api${url}`, { headers });
              } else res = await fetch(`/api${url}`, { headers });
            }
          } catch {
            try { res = await fetch(`/api${url}`, { headers }); }
            catch { throw new Error('Cannot reach the server. Check your internet connection.'); }
          }
          if (res.status === 401 && token) onUnauthorized();
          if (!res.ok) {
            const data = (res.headers.get('content-type') || '').includes('application/json') ? await res.json() : null;
            throw new Error(data?.error || 'Could not preview this file');
          }
          blob = await res.blob();
          // Open the preview immediately; persistence is background work and
          // must not keep a large PDF/image waiting on an IndexedDB write.
          if (userId) saveOfflinePreview(userId, `${url}::${version}`, blob, maxAgeMs).catch(() => {});
        }
        if (generation === previewGeneration) rememberPreview(cacheKey, blob, maxAgeMs);
        return blob;
      })();
      previewFetches.set(cacheKey, pending);
    }
    try {
      const blob = await pending;
      return URL.createObjectURL(blob);
    } finally {
      if (previewFetches.get(cacheKey) === pending) previewFetches.delete(cacheKey);
    }
  },

  // Prefer a signed storage URL for a cold cache. The browser can render images
  // directly and its PDF viewer can request pages/ranges without first buffering
  // the entire document in JavaScript. Existing cached previews stay instant/offline.
  async previewUrl(url, { version = '', maxAgeMs = DEFAULT_PREVIEW_CACHE_AGE_MS } = {}) {
    const token = getToken();
    const userId = getOfflineUser()?.id;
    const generation = previewGeneration;
    const cacheKey = `${generation}:${userId || 'session'}:${url}::${version}`;
    const memory = previewMemory.get(cacheKey);
    if (!navigator.onLine) {
      if (memory && memory.expiresAt > Date.now()) {
        previewMemory.delete(cacheKey);
        previewMemory.set(cacheKey, memory);
        return URL.createObjectURL(memory.blob);
      }
      if (memory) {
        previewMemoryBytes -= memory.blob.size;
        previewMemory.delete(cacheKey);
      }
    }
    const stream = previewStreamUrls.get(cacheKey);
    if (stream && stream.expiresAt > Date.now()) return stream.url;
    if (stream) previewStreamUrls.delete(cacheKey);

    // Online, prefer the signed URL even when an older full-file blob exists:
    // that is what lets the browser render progressively instead of hiding the
    // stream behind a stale cache hit. The saved copy remains the offline fallback.
    if (!navigator.onLine && userId) {
      const cached = await getOfflinePreview(userId, `${url}::${version}`, maxAgeMs).catch(() => null);
      if (cached) {
        if (generation === previewGeneration) rememberPreview(cacheKey, cached, maxAgeMs);
        return URL.createObjectURL(cached);
      }
    }

    let pending = previewUrlFetches.get(cacheKey);
    if (!pending) {
      pending = (async () => {
        const headers = token ? { Authorization: `Bearer ${token}` } : {};
        try {
          const response = await fetch(`/api${directQuery(url)}`, { headers });
          if (response.status === 401 && token) onUnauthorized();
          if (response.ok && (response.headers.get('content-type') || '').includes('application/json')) {
            const direct = await response.json();
            if (direct?.url) {
              if (generation === previewGeneration) previewStreamUrls.set(cacheKey, { url: direct.url, expiresAt: Date.now() + 14 * 60 * 1000 });
              return direct.url;
            }
          }
          if (response.ok) {
            const blob = await response.blob();
            if (userId) saveOfflinePreview(userId, `${url}::${version}`, blob, maxAgeMs).catch(() => {});
            if (generation === previewGeneration) rememberPreview(cacheKey, blob, maxAgeMs);
            return URL.createObjectURL(blob);
          }
        } catch { /* Use the authenticated blob path as a compatibility fallback. */ }
        if (userId) {
          const cached = await getOfflinePreview(userId, `${url}::${version}`, maxAgeMs).catch(() => null);
          if (cached) return URL.createObjectURL(cached);
        }
        return this.previewBlobUrl(url, { version, maxAgeMs });
      })();
      previewUrlFetches.set(cacheKey, pending);
    }
    try { return await pending; }
    finally {
      if (previewUrlFetches.get(cacheKey) === pending) previewUrlFetches.delete(cacheKey);
    }
  },

  // Downloads need the login header, so we fetch the file and save it ourselves.
  async download(url, fileName) {
    const headers = { Authorization: `Bearer ${getToken()}` };
    let res = await fetch(`/api${directQuery(url)}`, { headers });
    if (!res.ok) res = await fetch(`/api${url}`, { headers });
    if (!res.ok) throw new Error('Could not download this file');
    const link = document.createElement('a');
    if ((res.headers.get('content-type') || '').includes('application/json')) {
      const direct = await res.json();
      if (direct?.url) {
        link.href = direct.url;
        link.rel = 'noopener';
        link.download = fileName;
        link.click();
        return;
      }
    }
    const blobUrl = URL.createObjectURL(await res.blob());
    link.href = blobUrl;
    link.download = fileName;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
  },
};
