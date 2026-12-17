import { isIos, standalone } from '../services/push';
import type { UI } from './ui';

type InstallPrompt = Event & { prompt(): Promise<unknown> };

/**
 * "Install app" on the title (under the cards) and in Settings > Game. Shown until the game is installed:
 * Chrome / Android / desktop when the browser offers its prompt, iPhone Safari always (it opens #install,
 * the Add to Home Screen steps, since Safari has no prompt). Never inside the installed app.
 */
export function bindInstall(ui: UI, on: (sel: string, fn: (el: HTMLElement) => void) => void) {
  let prompt: InstallPrompt | null = null;
  let installed = standalone();
  const ios = isIos();
  const sync = () => {
    const show = !installed && (prompt !== null || ios);
    document.querySelectorAll('[data-action="install"]').forEach((b) => b.classList.toggle('hidden', !show));
  };
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    prompt = e as InstallPrompt;
    sync();
  });
  window.addEventListener('appinstalled', () => {
    installed = true;
    prompt = null;
    sync();
  });
  on('[data-action="install"]', () => {
    if (prompt) {
      const p = prompt;
      prompt = null; // a prompt can only be shown once; Chrome fires beforeinstallprompt again if dismissed
      void p.prompt();
      sync();
    } else if (ios) ui.overlay('install', true);
  });
  on('#install [data-action="close"]', () => ui.overlay('install', false));
  sync();
}
