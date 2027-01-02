import { useEffect, useRef, useState } from 'react';

interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export function InstallOptions() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [prompt, setPrompt] = useState<InstallPromptEvent | null>(null);
  const native = Boolean((window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.()) || /Electron\//.test(navigator.userAgent);
  useEffect(() => {
    const capture = (event: Event) => {
      event.preventDefault();
      setPrompt(event as InstallPromptEvent);
    };
    const installed = () => setPrompt(null);
    window.addEventListener('beforeinstallprompt', capture);
    window.addEventListener('appinstalled', installed);
    return () => {
      window.removeEventListener('beforeinstallprompt', capture);
      window.removeEventListener('appinstalled', installed);
    };
  }, []);

  const install = async () => {
    if (!prompt) return;
    await prompt.prompt();
    await prompt.userChoice;
    setPrompt(null);
    dialog.current?.close();
  };

  if (native) return null;

  return <>
    <button className="btn btn-mini" onClick={() => dialog.current?.showModal()}>Install options</button>
    <dialog ref={dialog} className="install-dialog" aria-labelledby="install-title">
      <h2 id="install-title">Install LumaCast Studio</h2>
      <p>Install the web studio from a supported browser over HTTPS.</p>
      {prompt && <button className="btn btn-primary" onClick={() => void install()}>Install web app</button>}
      <p><strong>Android</strong> · In Chrome, open the menu and choose Install app or Add to Home screen.</p>
      <p><strong>Mac</strong> · In Safari, choose File → Add to Dock if available. In Chrome, use the install option in the address bar or menu.</p>
      <p className="muted small">This installs a web app. Native APK and macOS installer packages are not included.</p>
      <button className="btn" onClick={() => dialog.current?.close()}>Close</button>
    </dialog>
  </>;
}
