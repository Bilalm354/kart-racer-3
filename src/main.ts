import './style.css';
import { Game } from './game';
import { MEADOW_LOOP } from './track/tracks';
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
  const ui = new UI();
  ui.show('loading');
  if (!webglAvailable()) {
    ui.setLoadingText('This game needs WebGL, which your browser has turned off or does not support.');
    document.querySelector('.spinner')?.remove();
    return;
  }
  try {
    const canvas = document.querySelector<HTMLCanvasElement>('#scene')!;
    const game = new Game(canvas, MEADOW_LOOP);
    game.start();
    game.showTitle();
  } catch (err) {
    console.error(err);
    ui.setLoadingText('Something went wrong while loading. Try refreshing the page.');
    document.querySelector('.spinner')?.remove();
  }
}

void main();
