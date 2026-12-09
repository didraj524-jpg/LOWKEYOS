import { useEffect, useState } from 'react';

const INSTALLED_QUERY = '(display-mode: standalone)';

function isStandalone() {
  return window.matchMedia(INSTALLED_QUERY).matches || navigator.standalone === true;
}

function isAppleMobile() {
  return /iPhone|iPad|iPod/i.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

function supportsWebInstall() {
  return typeof navigator.install === 'function';
}

export default function InstallAppButton({ location = 'menu' }) {
  const [installPrompt, setInstallPrompt] = useState(() => window.campusOsInstallPrompt || null);
  const [showHelp, setShowHelp] = useState(false);
  const appleMobile = isAppleMobile();
  const [canInstall, setCanInstall] = useState(() => supportsWebInstall() || Boolean(window.campusOsInstallPrompt) || appleMobile);
  const [helpMessage, setHelpMessage] = useState('');
  const [installed, setInstalled] = useState(isStandalone);

  useEffect(() => {
    const handleInstallPrompt = () => {
      setInstallPrompt(window.campusOsInstallPrompt || null);
      setCanInstall(true);
      setShowHelp(false);
      setHelpMessage('');
    };
    const handlePromptConsumed = () => {
      setInstallPrompt(null);
      setCanInstall(supportsWebInstall() || appleMobile);
    };
    const handleInstalled = () => {
      setInstalled(true);
      setInstallPrompt(null);
      setShowHelp(false);
    };

    window.addEventListener('campusos:install-prompt-ready', handleInstallPrompt);
    window.addEventListener('campusos:install-prompt-consumed', handlePromptConsumed);
    window.addEventListener('appinstalled', handleInstalled);
    return () => {
      window.removeEventListener('campusos:install-prompt-ready', handleInstallPrompt);
      window.removeEventListener('campusos:install-prompt-consumed', handlePromptConsumed);
      window.removeEventListener('appinstalled', handleInstalled);
    };
  }, []);

  if (installed || (!canInstall && !showHelp)) return null;

  const install = async () => {
    if (supportsWebInstall()) {
      try {
        await navigator.install();
        setInstalled(true);
        setShowHelp(false);
      } catch (error) {
        if (error?.name === 'AbortError') return;
        setHelpMessage('Your browser could not start installation. Please try again later.');
        setShowHelp(true);
      }
      return;
    }

    if (!installPrompt) {
      setHelpMessage(appleMobile
        ? 'On iPhone or iPad, open CampusOS in Safari and use Share → Add to Home Screen.'
        : 'Your browser has not offered an install prompt for CampusOS yet.');
      setShowHelp(true);
      return;
    }
    const promptEvent = installPrompt;
    window.campusOsInstallPrompt = null;
    setInstallPrompt(null);
    window.dispatchEvent(new Event('campusos:install-prompt-consumed'));
    try {
      await promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      if (choice?.outcome === 'accepted') setInstalled(true);
      else {
        setCanInstall(appleMobile);
        setHelpMessage('Installation was cancelled. Your browser may offer it again later.');
        setShowHelp(true);
      }
    } catch {
      setHelpMessage('Your browser could not start installation. Please try again later.');
      setShowHelp(true);
    }
  };

  const helpId = `install-help-${location}`;
  return (
    <div className={`install-app install-app-${location}`}>
      {canInstall && <button
        className="install-app-button"
        type="button"
        onClick={install}
        aria-expanded={showHelp}
        aria-controls={helpId}
        aria-label="Install CampusOS"
      >
        <svg aria-hidden="true" viewBox="0 0 24 24" focusable="false">
          <path d="M12 3v11m0 0 4-4m-4 4-4-4M5 16v4h14v-4" />
        </svg>
        <span>{location === 'topbar' ? 'Install' : 'Install CampusOS'}</span>
      </button>}
      {showHelp && (
        <div className="install-app-help" id={helpId} role="status">
          <span>{helpMessage}</span>
        </div>
      )}
    </div>
  );
}
