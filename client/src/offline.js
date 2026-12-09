const OFFLINE_USER_KEY = 'campusos_pwa_user_v1';
const TIMETABLE_KEY_PREFIX = 'campusos_pwa_timetable_v1:';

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
