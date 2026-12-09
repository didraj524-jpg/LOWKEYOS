// All communication with the Express backend goes through this file.
import { getOfflineUser, getOfflineApiResponse, saveOfflineApiResponse } from './offline.js';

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
    if (canCacheOffline(method, url)) {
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
  if (!res.ok) throw new Error(data?.error || `Request failed (${res.status})`);
  if (canCacheOffline(method, url) && data !== null) {
    const cachedUser = getOfflineUser();
    if (cachedUser?.id) await saveOfflineApiResponse(cachedUser.id, url, data).catch(() => {});
  }
  return data;
}

export const api = {
  get: (url) => request('GET', url),
  post: (url, json) => request('POST', url, { json }),
  put: (url, json) => request('PUT', url, { json }),
  patch: (url, json) => request('PATCH', url, { json }),
  del: (url, headers) => request('DELETE', url, { headers }),
  upload: (url, form, headers) => request('POST', url, { form, headers }),
  uploadPut: (url, form, headers) => request('PUT', url, { form, headers }),

  async previewBlobUrl(url) {
    const token = getToken();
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
    return URL.createObjectURL(await res.blob());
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
