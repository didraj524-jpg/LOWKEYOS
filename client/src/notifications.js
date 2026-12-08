import { api } from './api.js';

export const markActivityRead = (type) => api.post(`/notifications/read/${type}`)
  .then(() => window.dispatchEvent(new Event('campusos:notifications-read')))
  .catch(() => {});
