const OFFLINE_USER_KEY = 'campusos_pwa_user_v1';
const TIMETABLE_KEY_PREFIX = 'campusos_pwa_timetable_v1:';
const OFFLINE_DB_NAME = 'campusos-offline-v1';
const OFFLINE_RESPONSE_LIMIT = 80;
const OFFLINE_PREVIEW_LIMIT_BYTES = 100 * 1024 * 1024;

let offlineDbPromise;
let persistentStoragePromise;

// Ask the browser to protect saved previews from automatic storage eviction.
// This is best-effort: browsers can decline or omit the Storage API, while
// IndexedDB caching continues to work normally either way.
export function requestPersistentOfflineStorage() {
  if (!persistentStoragePromise) {
    persistentStoragePromise = (async () => {
      try {
        if (!navigator.storage?.persist) return false;
        return await navigator.storage.persist();
      } catch {
        return false;
      }
    })();
  }
  return persistentStoragePromise;
}

function getOfflineDb() {
  if (!('indexedDB' in window)) return Promise.resolve(null);
  if (!offlineDbPromise) {
    offlineDbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(OFFLINE_DB_NAME, 2);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains('responses')) {
          const store = db.createObjectStore('responses', { keyPath: 'key' });
          store.createIndex('userId', 'userId', { unique: false });
          store.createIndex('savedAt', 'savedAt', { unique: false });
        }
        if (!db.objectStoreNames.contains('previews')) {
          const store = db.createObjectStore('previews', { keyPath: 'key' });
          store.createIndex('userId', 'userId', { unique: false });
        }
        if (!db.objectStoreNames.contains('previewMetadata')) {
          const store = db.createObjectStore('previewMetadata', { keyPath: 'key' });
          store.createIndex('userId', 'userId', { unique: false });
        }
      };
      request.onsuccess = () => {
        request.result.onversionchange = () => request.result.close();
        resolve(request.result);
      };
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('Offline storage is busy'));
    }).catch(() => null);
  }
  return offlineDbPromise;
}

export async function saveOfflineApiResponse(userId, url, data) {
  if (!userId || !url) return null;
  const db = await getOfflineDb();
  if (!db) return null;
  const key = `${userId}:${url}`;
  const savedAt = Date.now();
  await new Promise((resolve) => {
    const transaction = db.transaction('responses', 'readwrite');
    transaction.objectStore('responses').put({ key, userId: String(userId), url, data, savedAt });
    transaction.oncomplete = resolve;
    transaction.onerror = resolve;
    transaction.onabort = resolve;
  });

  // Bound the saved snapshots so searches and filtered lists cannot grow storage forever.
  await new Promise((resolve) => {
    const transaction = db.transaction('responses', 'readwrite');
    const store = transaction.objectStore('responses');
    const request = store.index('userId').getAll(String(userId));
    request.onsuccess = () => {
      const records = request.result.sort((a, b) => a.savedAt - b.savedAt);
      records.slice(0, Math.max(0, records.length - OFFLINE_RESPONSE_LIMIT))
        .forEach((record) => store.delete(record.key));
    };
    transaction.oncomplete = resolve;
    transaction.onerror = resolve;
    transaction.onabort = resolve;
  });
  return savedAt;
}

export async function getOfflineApiResponse(userId, url) {
  if (!userId || !url) return null;
  const db = await getOfflineDb();
  if (!db) return null;
  return new Promise((resolve) => {
    const transaction = db.transaction('responses', 'readonly');
    const request = transaction.objectStore('responses').get(`${userId}:${url}`);
    request.onsuccess = () => resolve(request.result || null);
    request.onerror = () => resolve(null);
  });
}

export async function getOfflinePreview(userId, cacheKey, maxAgeMs) {
  if (!userId || !cacheKey) return null;
  const db = await getOfflineDb();
  if (!db) return null;
  const key = `${userId}:${cacheKey}`;
  return new Promise((resolve) => {
    let preview = null;
    const transaction = db.transaction(['previews', 'previewMetadata'], 'readwrite');
    const previews = transaction.objectStore('previews');
    const metadata = transaction.objectStore('previewMetadata');
    const request = previews.get(key);
    request.onsuccess = () => {
      const record = request.result;
      const now = Date.now();
      if (!record || record.expiresAt <= now || now - record.savedAt > maxAgeMs) {
        previews.delete(key);
        metadata.delete(key);
      } else {
        preview = record.blob;
        metadata.put({ key, userId: String(userId), sizeBytes: record.blob.size, lastAccessedAt: now });
      }
    };
    transaction.oncomplete = () => resolve(preview);
    transaction.onerror = () => resolve(null);
    transaction.onabort = () => resolve(null);
  });
}

export async function saveOfflinePreview(userId, cacheKey, blob, maxAgeMs) {
  if (!userId || !cacheKey || !blob?.size || blob.size > OFFLINE_PREVIEW_LIMIT_BYTES) return;
  await requestPersistentOfflineStorage();
  const db = await getOfflineDb();
  if (!db) return;
  const key = `${userId}:${cacheKey}`;
  const userKey = String(userId);
  const now = Date.now();
  return new Promise((resolve) => {
    const transaction = db.transaction(['previews', 'previewMetadata'], 'readwrite');
    const previews = transaction.objectStore('previews');
    const metadata = transaction.objectStore('previewMetadata');
    const request = metadata.index('userId').getAll(userKey);
    request.onsuccess = () => {
      const records = request.result;
      const retained = records.filter((record) => record.key !== key);
      let totalBytes = blob.size + retained.reduce((sum, record) => sum + Number(record.sizeBytes || 0), 0);
      retained.sort((a, b) => a.lastAccessedAt - b.lastAccessedAt);
      while (totalBytes > OFFLINE_PREVIEW_LIMIT_BYTES && retained.length) {
        const oldest = retained.shift();
        totalBytes -= Number(oldest.sizeBytes || 0);
        metadata.delete(oldest.key);
        previews.delete(oldest.key);
      }

      const expiresAt = now + maxAgeMs;
      previews.put({ key, userId: userKey, blob, savedAt: now, expiresAt });
      metadata.put({ key, userId: userKey, sizeBytes: blob.size, lastAccessedAt: now });
    };
    transaction.oncomplete = resolve;
    transaction.onerror = resolve;
    transaction.onabort = resolve;
  });
}

async function removeOfflineApiResponses(userId) {
  if (!userId) return;
  const db = await getOfflineDb();
  if (!db) return;
  await new Promise((resolve) => {
    const transaction = db.transaction('responses', 'readwrite');
    const store = transaction.objectStore('responses');
    const request = store.index('userId').getAllKeys(String(userId));
    request.onsuccess = () => request.result.forEach((key) => store.delete(key));
    transaction.oncomplete = resolve;
    transaction.onerror = resolve;
    transaction.onabort = resolve;
  });
}

async function removeOfflinePreviews(userId) {
  if (!userId) return;
  const db = await getOfflineDb();
  if (!db) return;
  await new Promise((resolve) => {
    const transaction = db.transaction(['previews', 'previewMetadata'], 'readwrite');
    const previews = transaction.objectStore('previews');
    const metadata = transaction.objectStore('previewMetadata');
    const request = metadata.index('userId').getAllKeys(String(userId));
    request.onsuccess = () => request.result.forEach((key) => {
      previews.delete(key);
      metadata.delete(key);
    });
    transaction.oncomplete = resolve;
    transaction.onerror = resolve;
    transaction.onabort = resolve;
  });
}

export function saveOfflineUser(user) {
  if (!user?.id) return;
  try {
    localStorage.setItem(OFFLINE_USER_KEY, JSON.stringify({
      id: user.id,
      name: user.name,
      email: user.email,
      isAdmin: Boolean(user.isAdmin),
    }));
  } catch {
    // Offline access is optional if the browser cannot persist storage.
  }
}

export function getOfflineUser() {
  try {
    const user = JSON.parse(localStorage.getItem(OFFLINE_USER_KEY) || 'null');
    return user?.id && user?.email ? user : null;
  } catch {
    return null;
  }
}

export function saveOfflineTimetable(userId, personalSlots, officialSlots) {
  if (!userId || !Array.isArray(personalSlots) || !Array.isArray(officialSlots)) return;
  try {
    localStorage.setItem(`${TIMETABLE_KEY_PREFIX}${userId}`, JSON.stringify({
      personalSlots,
      officialSlots,
      savedAt: Date.now(),
    }));
  } catch {
    // Keep the online timetable usable if device storage is unavailable or full.
  }
}

export function getOfflineTimetable(userId) {
  if (!userId) return null;
  try {
    const data = JSON.parse(localStorage.getItem(`${TIMETABLE_KEY_PREFIX}${userId}`) || 'null');
    if (!Array.isArray(data?.personalSlots) || !Array.isArray(data?.officialSlots)) return null;
    return data;
  } catch {
    return null;
  }
}

export function clearOfflineData() {
  const userId = getOfflineUser()?.id;
  removeOfflineApiResponses(userId).catch(() => {});
  removeOfflinePreviews(userId).catch(() => {});
  try {
    localStorage.removeItem(OFFLINE_USER_KEY);
    for (let index = localStorage.length - 1; index >= 0; index -= 1) {
      const key = localStorage.key(index);
      if (key?.startsWith(TIMETABLE_KEY_PREFIX)) localStorage.removeItem(key);
    }
  } catch {
    // Logout still clears the authentication token if storage cleanup fails.
  }
}
