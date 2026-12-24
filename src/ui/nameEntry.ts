import { cleanName } from '../services/leaderboard';
import { load, save } from '../services/storage';
import { $, type UI } from './ui';

/**
 * "NEW ENTRY!": an arcade-style card over the results, asking an unnamed player for their name.
 * Once per device, the first time a run of theirs goes on a board. Skip leaves them as "Racer 1234";
 * after that only the box on the results screen asks.
 */
export class NameEntry {
  private result = '';

  constructor(private readonly ui: UI, onSave: (name: string) => void, onSkip: () => void) {
    $('#name-entry-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const input = $<HTMLInputElement>('#name-entry-input');
      const name = cleanName(input.value);
      if (!name) {
        input.focus();
        return;
      }
      this.close();
      onSave(name);
    });
    const skip = () => {
      this.close();
      onSkip();
    };
    $('#name-entry-skip').addEventListener('click', skip);
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.open) skip();
    });
  }

  private get open(): boolean {
    return this.ui.topDialog() === 'name-entry';
  }

  private close() {
    this.ui.overlay('name-entry', false);
  }

  /** Show it over the results if this device was never asked. `result`: "1:31.204" or "31 points". */
  offer(result: string) {
    if (load<boolean>('nameAsked', false)) return;
    save('nameAsked', true);
    this.result = result;
    $('#name-entry-result').textContent = result;
    $<HTMLInputElement>('#name-entry-input').value = '';
    this.ui.overlay('name-entry', true);
    // on a phone the keyboard waits for a tap on the box, so it never covers the result by itself
    if (!document.body.classList.contains('is-touch')) $('#name-entry-input').focus();
  }

  /** The run's place, once the board has answered: "#3 · 1:31.204". */
  setPlace(place: string) {
    if (this.open) $('#name-entry-result').textContent = `${place} · ${this.result}`;
  }
}
