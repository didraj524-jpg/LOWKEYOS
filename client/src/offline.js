const OFFLINE_USER_KEY = 'campusos_pwa_user_v1';
const TIMETABLE_KEY_PREFIX = 'campusos_pwa_timetable_v1:';
const OFFLINE_DB_NAME = 'campusos-offline-v1';
const OFFLINE_RESPONSE_LIMIT = 80;

let offlineDbPromise;

function getOfflineDb() {
  if (!('indexedDB' in window)) return Promise.resolve(null);
  if (!offlineDbPromise) {
    offlineDbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(OFFLINE_DB_NAME, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains('responses')) {
          const store = db.createObjectStore('responses', { keyPath: 'key' });
          store.createIndex('userId', 'userId', { unique: false });
          store.createIndex('savedAt', 'savedAt', { unique: false });
        }
      };
      request.onsuccess = () => resolve(request.result);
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
