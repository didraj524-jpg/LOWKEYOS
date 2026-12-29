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

// Legacy editor labels remain available to the list controls.
export const SIZES = ['small', 'medium', 'large', 'full'];
export const GRID_COLUMNS = 12;
// Half-height rows give the edge grips a genuinely intermediate resize step.
export const GRID_ROW = 12;
export const MAX_GRID_ROWS = 160;
const widths = { small: 4, medium: 6, large: 8, full: 12 };
const heights = { next: 20, deadlines: 20, actions: 6, tools: 14, schedule: 24, campus: 20 };
const clamp = (n, min, max) => Math.max(min, Math.min(max, n));

export function dimensions(id, size = WIDGETS[id]?.size) {
  return { w: widths[size] || 4, h: heights[id] || 5 };
}
export function intersects(a, b) {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}
// Find the first free position, keeping existing widgets in place.
export function placeWidget(item, occupied) {
  for (let y = 0; ; y++) {
    for (let x = 0; x <= GRID_COLUMNS - item.w; x++) {
      const candidate = { ...item, x, y };
      if (!occupied.some((other) => intersects(candidate, other))) return candidate;
    }
  }
}
export function cleanLayout(value) {
  if (!Array.isArray(value)) return cleanLayout(['next', 'deadlines', 'actions', 'tools', 'schedule', 'campus'].map((id) => ({ id, size: WIDGETS[id].size })));
  const result = [];
  for (const item of value) {
    if (!item || !Object.hasOwn(WIDGETS, item.id) || result.some((other) => other.id === item.id)) continue;
    const size = SIZES.includes(item.size) ? item.size : WIDGETS[item.id].size;
    const defaults = dimensions(item.id, size);
    const w = Number.isInteger(item.w) ? clamp(item.w, 2, GRID_COLUMNS) : defaults.w;
    const h = Number.isInteger(item.h) ? clamp(item.h, 3, MAX_GRID_ROWS) : defaults.h;
    let widget = { id: item.id, size, w, h };
    if (Number.isInteger(item.x) && Number.isInteger(item.y)) {
      widget = { ...widget, x: clamp(item.x, 0, GRID_COLUMNS - w), y: clamp(item.y, 0, 2000) };
    }
    if (widget.x === undefined || result.some((other) => intersects(widget, other))) widget = placeWidget(widget, result);
    result.push(widget);
  }
  return result;
}
export const DEFAULT_LAYOUT = cleanLayout(null);
const layoutKey = (userId) => `campusos:dashboard:v2:${userId}`;
const legacyLayoutKey = (userId) => `campusos:dashboard:v1:${userId}`;
export function hasSavedLayout(userId) {
  try {
    return Array.isArray(JSON.parse(localStorage.getItem(layoutKey(userId))))
      || Array.isArray(JSON.parse(localStorage.getItem(legacyLayoutKey(userId))));
  }
  catch { return false; }
}
export function clearLayout(userId) {
  try { localStorage.removeItem(layoutKey(userId)); localStorage.removeItem(legacyLayoutKey(userId)); }
  catch { /* Storage can be unavailable. */ }
}
export function phoneDefaultLayout() {
  let y = 0;
  return ['next', 'deadlines', 'actions', 'tools', 'schedule', 'campus'].map((id) => {
    const h = heights[id];
    const item = { id, size: WIDGETS[id].size, x: 0, y, w: GRID_COLUMNS, h };
    y += h;
    return item;
  });
}
export function loadLayout(userId) {
  try {
    const current = JSON.parse(localStorage.getItem(layoutKey(userId)) || 'null');
    if (Array.isArray(current)) return cleanLayout(current);
    const legacy = JSON.parse(localStorage.getItem(legacyLayoutKey(userId)) || 'null');
    if (!Array.isArray(legacy)) return cleanLayout(null);
    const migrated = cleanLayout(legacy.map((item) => ({
      ...item,
      ...(Number.isInteger(item?.y) ? { y: item.y * 2 } : {}),
      ...(Number.isInteger(item?.h) ? { h: item.h * 2 } : {}),
    })));
    try { localStorage.setItem(layoutKey(userId), JSON.stringify(migrated)); } catch { /* Keep the usable migrated layout in memory. */ }
    return migrated;
  }
  catch { return cleanLayout(null); }
}
export function saveLayout(userId, layout) {
  try { localStorage.setItem(layoutKey(userId), JSON.stringify(cleanLayout(layout))); }
  catch { /* Storage can be unavailable in private browsing. */ }
}

// Expand displayed widgets to fit their content and resolve collisions downward.
export function fitLayout(layout, minimums = {}, mobile = false) {
  const placed = [];
  for (const item of [...layout].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const min = minimums[item.id] || 0;
    const w = mobile ? Math.max(item.w, 6) : Math.max(4, item.w);
    const next = { ...item, w, h: Math.max(item.h, min), x: Math.min(item.x, GRID_COLUMNS - w) };
    while (placed.some((other) => intersects(next, other))) {
      next.y = Math.max(...placed.filter((other) => intersects(next, other)).map((other) => other.y + other.h));
    }
    placed.push(next);
  }
  return placed;
}
