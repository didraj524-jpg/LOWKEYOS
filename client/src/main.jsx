import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App.jsx';
import { AuthProvider } from './auth.jsx';
import './styles.css';

// Capture the native install event before React mounts, since browsers may
// dispatch it early in page startup. The button can then use it on a tap.
window.campusOsInstallPrompt = null;
window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  window.campusOsInstallPrompt = event;
  window.dispatchEvent(new Event('campusos:install-prompt-ready'));
});

const savedTheme = localStorage.getItem('lowkeyos_theme') || 'light';
document.documentElement.dataset.theme = savedTheme;

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <App />
      </AuthProvider>
    </BrowserRouter>
  </React.StrictMode>,
);

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((error) => {
      console.error('CampusOS offline support could not start:', error);
    });
  });
}
