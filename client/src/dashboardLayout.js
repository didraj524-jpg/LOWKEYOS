export const WIDGETS = {
  next: { title: 'Next class', size: 'large' },
  deadlines: { title: 'Due next', size: 'small' },
  actions: { title: 'Quick actions', size: 'full' },
  tools: { title: 'Study tools', size: 'full' },
  schedule: { title: 'Today’s timetable', size: 'large' },
  campus: { title: 'Around campus', size: 'small' },
  notes: { title: 'My notes', size: 'small' },
  pyqs: { title: 'PYQs', size: 'small' },
  questions: { title: 'Course Q&A', size: 'small' },
  courses: { title: 'My courses', size: 'small' },
  summary: { title: 'Today’s totals', size: 'small' },
};

export const SIZES = ['small', 'medium', 'large', 'full'];
export const DEFAULT_LAYOUT = ['next', 'deadlines', 'actions', 'tools', 'schedule', 'campus']
  .map((id) => ({ id, size: WIDGETS[id].size }));

export function cleanLayout(value) {
  if (!Array.isArray(value)) return DEFAULT_LAYOUT.map((item) => ({ ...item }));
  const seen = new Set();
  return value.flatMap((item) => {
    if (!item || !Object.hasOwn(WIDGETS, item.id) || seen.has(item.id)) return [];
    seen.add(item.id);
    return [{ id: item.id, size: SIZES.includes(item.size) ? item.size : WIDGETS[item.id].size }];
  });
}

export function loadLayout(userId) {
  try {
    return cleanLayout(JSON.parse(localStorage.getItem('campusos:dashboard:v1:' + userId)));
  } catch {
    return cleanLayout(null);
  }
}

export function saveLayout(userId, layout) {
  try { localStorage.setItem('campusos:dashboard:v1:' + userId, JSON.stringify(cleanLayout(layout))); }
  catch { /* The current session still works if storage is unavailable. */ }
}
