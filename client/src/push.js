import { api, getToken } from './api.js';

function decodeKey(key) {
  const base64 = (key + '='.repeat((4 - key.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
}

export const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

export async function enablePush(requestPermission = false) {
  if (!pushSupported() || !getToken()) return false;
  let permission = Notification.permission;
  if (permission === 'default' && requestPermission) permission = await Notification.requestPermission();
  if (permission !== 'granted') return false;
  const registration = await navigator.serviceWorker.ready;
  const { publicKey } = await api.get('/notifications/push-key');
  const subscription = await registration.pushManager.getSubscription()
    || await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: decodeKey(publicKey) });
  await api.post('/notifications/push-subscription', { subscription: subscription.toJSON() });
  return true;
}

export async function disablePush() {
  if (!pushSupported() || !getToken()) return;
  const registration = await navigator.serviceWorker.getRegistration();
  const subscription = await registration?.pushManager.getSubscription();
  if (subscription) await api.del('/notifications/push-subscription?endpoint=' + encodeURIComponent(subscription.endpoint));
}
