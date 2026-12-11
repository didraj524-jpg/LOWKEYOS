// All communication with the Express backend goes through this file.
import {
  getOfflineUser, getOfflineApiResponse, getOfflinePreview,
  saveOfflineApiResponse, saveOfflinePreview,
} from './offline.js';

const DEFAULT_PREVIEW_CACHE_AGE_MS = 180 * 24 * 60 * 60 * 1000;

const TOKEN_KEY = 'campusos_token';

export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const setToken = (token) =>
  token ? localStorage.setItem(TOKEN_KEY, token) : localStorage.removeItem(TOKEN_KEY);

// AuthProvider registers a function here that logs the user out when the server says 401.
let onUnauthorized = () => {};
export const setUnauthorizedHandler = (fn) => { onUnauthorized = fn; };

const OFFLINE_CACHEABLE_PATHS = new Set([
  '/dashboard', '/timetable', '/timetable/official', '/deadlines', '/deadlines/official',
  '/board/posts', '/board/quota', '/polls', '/resources', '/resources/folders', '/support',
]);
const canCacheOffline = (method, url) => method === 'GET' && OFFLINE_CACHEABLE_PATHS.has(url.split('?')[0]);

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

export const api = {
  get: (url) => request('GET', url),
  post: (url, json, headers) => request('POST', url, { json, headers }),
  put: (url, json) => request('PUT', url, { json }),
  patch: (url, json) => request('PATCH', url, { json }),
  del: (url, headers) => request('DELETE', url, { headers }),
  upload: (url, form, headers) => request('POST', url, { form, headers }),
  uploadWithProgress: (url, form, onProgress = () => {}, extraHeaders = {}) => new Promise((resolve, reject) => {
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
      resolve(data);
    });
    xhr.addEventListener('error', () => reject(new Error('Cannot reach the server. Check your internet connection.')));
    xhr.addEventListener('abort', () => reject(new Error('The upload was cancelled.')));
    xhr.send(form);
  }),
  uploadToUrl: (url, file, contentType, onProgress = () => {}) => new Promise((resolve, reject) => {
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
    xhr.send(file);
  }),
  uploadPut: (url, form, headers) => request('PUT', url, { form, headers }),

  async previewBlobUrl(url, { version = '', maxAgeMs = DEFAULT_PREVIEW_CACHE_AGE_MS } = {}) {
    const token = getToken();
    const userId = getOfflineUser()?.id;
    const cacheKey = `${url}::${version}`;
    if (userId) {
      const cachedBlob = await getOfflinePreview(userId, cacheKey, maxAgeMs).catch(() => null);
      if (cachedBlob) return URL.createObjectURL(cachedBlob);
    }
    let res;
    try {
      res = await fetch(`/api${url}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    } catch {
      throw new Error('Cannot reach the server. Check your internet connection.');
    }
    if (res.status === 401 && token) onUnauthorized();
    if (!res.ok) {
      const data = (res.headers.get('content-type') || '').includes('application/json') ? await res.json() : null;
      throw new Error(data?.error || 'Could not preview this file');
    }
    const blob = await res.blob();
    if (userId) await saveOfflinePreview(userId, cacheKey, blob, maxAgeMs).catch(() => {});
    return URL.createObjectURL(blob);
  },

  // Downloads need the login header, so we fetch the file and save it ourselves.
  async download(url, fileName) {
    const res = await fetch(`/api${url}`, { headers: { Authorization: `Bearer ${getToken()}` } });
    if (!res.ok) throw new Error('Could not download this file');
    const blobUrl = URL.createObjectURL(await res.blob());
    const link = document.createElement('a');
    link.href = blobUrl;
    link.download = fileName;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
  },
};
