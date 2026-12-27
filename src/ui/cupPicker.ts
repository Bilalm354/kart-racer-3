/**
 * Setup's cup step (Quick race > Grand Prix, docs/cups-plan.md): a card per
 * cup with its four tracks and the trophies won, and the trophies on the
 * difficulty step's cards.
 */
import { DIFFICULTIES, type Difficulty } from '../sim/rivals';
import { CUPS } from '../track/cups';
import { loadTrophies, trophyIcon, trophyOf } from './trophies';
import { miniMap, syncRovingTabindex, wireRadioGroup } from './ui';

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
/** each card's colour, mixed with ink like a track card's */
const GROUND: Record<string, string> = { classic: '#7ac74f', coast: '#f0b45a', ember: '#e8603c', summit: '#6fb4ea' };

/** "Easy gold, Medium no trophy, ..." for screen readers */
const trophyWords = (cup: string) => {
  const t = loadTrophies();
  return DIFFICULTIES.map((d) => `${d} ${trophyOf(t, cup, d) ?? 'no trophy'}`).join(', ');
};

/** Fill the cup step; `pick` when a card is tapped (it only selects). */
export function buildCups(pick: (id: string) => void): void {
  const grid = $('#setup-cups');
  for (const c of CUPS) {
    const b = document.createElement('button');
    b.className = 'cup-card';
    b.setAttribute('role', 'radio');
    b.dataset.cup = c.id;
    b.style.setProperty('--ground', GROUND[c.id] ?? '#7ac74f');
    b.innerHTML = `<b></b><span class="cup-trophies"></span><span class="cup-maps">${c.tracks.map((t) => miniMap(t, true)).join('')}</span>`;
    b.querySelector('b')!.textContent = c.name;
    b.addEventListener('click', () => pick(c.id));
    grid.appendChild(b);
  }
  wireRadioGroup(grid);
}

/** The picked cup checked, every card's trophies up to date. */
export function renderCups(picked: string): void {
  const t = loadTrophies();
  const grid = $('#setup-cups');
  grid.querySelectorAll<HTMLElement>('[data-cup]').forEach((b) => {
    const id = b.dataset.cup!;
    b.setAttribute('aria-checked', String(id === picked));
    b.setAttribute('aria-label', `${b.querySelector('b')!.textContent}: ${trophyWords(id)}`);
    b.querySelector('.cup-trophies')!.innerHTML = DIFFICULTIES.map((d) => trophyIcon(trophyOf(t, id, d))).join('');
  });
  syncRovingTabindex(grid);
}

/** The difficulty cards show this cup's trophies; null (a single race): none. */
export function renderLevelTrophies(cup: string | null): void {
  const t = loadTrophies();
  document.querySelectorAll<HTMLElement>('#setup [data-difficulty]').forEach((b) => {
    b.querySelector('.level-trophy')?.remove();
    if (!cup) return;
    const medal = trophyOf(t, cup, b.dataset.difficulty as Difficulty);
    const el = document.createElement('span');
    el.className = 'level-trophy';
    el.innerHTML = trophyIcon(medal);
    if (medal) {
      el.setAttribute('role', 'img');
      el.setAttribute('aria-label', `${medal} trophy`);
    }
    b.appendChild(el);
  });
}
