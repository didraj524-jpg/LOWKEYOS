export const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

// JavaScript counts Sunday as 0; CampusOS counts Monday as 0.
export const todayIndex = () => (new Date().getDay() + 6) % 7;

const trimZero = (t) => t.replace(/^0/, '');
export const timeRange = (start, end) => `${trimZero(start)} – ${trimZero(end)}`;

// "2026-12-11" -> a Date at local midnight (avoids the time-zone shift of new Date("2026-12-11")).
const parseDate = (iso) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
};

export const todayISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// Turns a due date into a friendly label plus a tone ('late' | 'soon' | '') used for colour.
export function dueLabel(iso, done = false) {
  if (!iso) return { text: 'No date', tone: '' };
  const days = Math.round((parseDate(iso) - parseDate(todayISO())) / 86400000);
  const pretty = parseDate(iso).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
  if (done) return { text: pretty, tone: '' };
  if (days < 0) return { text: `Overdue · ${pretty}`, tone: 'late' };
  if (days === 0) return { text: 'Today', tone: 'soon' };
  if (days === 1) return { text: 'Tomorrow', tone: 'soon' };
  return { text: pretty, tone: '' };
}

export const fileSize = (bytes) =>
  bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
