import './style.css';
import { Game } from './game';
import { startAnalytics } from './services/analytics';
import { TRACKS } from './track/tracks';
import { UI } from './ui/ui';

function webglAvailable(): boolean {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}

async function main() {
  startAnalytics();
  const ui = new UI();
  ui.show('loading');
  if (!webglAvailable()) {
    ui.setLoadingText('This game needs WebGL, which your browser has turned off or does not support.');
    document.querySelector('.spinner')?.remove();
    return;
  }
  try {
    // let the loading screen paint before the heavy work starts
    await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
    const canvas = document.querySelector<HTMLCanvasElement>('#scene')!;
    const game = new Game(canvas, TRACKS);
    await game.prepare();
    game.start();
    game.showTitle();
    registerServiceWorker();
  } catch (err) {
    console.error(err);
    ui.setLoadingText('Something went wrong while loading. Try refreshing the page.');
    document.querySelector('.spinner')?.remove();
  }
}

/** Offline play and "install app" (public/sw.js). Production builds only: dev has no stable assets to cache. */
function registerServiceWorker() {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('/sw.js').catch((e: unknown) => console.info('No offline mode:', e));
}

void main();
