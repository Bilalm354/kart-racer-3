import { KART_COLORS } from '../render/kartModel';
import { reached } from '../sim/knockout';
import { $, hex, type UI } from './ui';

/** The words and screens of Knockout (docs/knockout-plan.md); the flow is in knockoutGlue.ts. */

export interface GridSpot {
  name: string;
  color: number;
  you: boolean;
}

export interface KnockoutCard {
  title: string;
  note: string;
  /** the next grid, pole first */
  grid: GridSpot[];
  /** "Next lap" / "Round 2" */
  next: string;
}

export interface KnockoutResult {
  survived: number;
  won: number;
  by: { name: string; seconds: number } | null;
  /** best before this run, laps */
  best: number;
}

/** "Best: round 3, lap 4" for the title card, or null before a first lap survived. */
export function bestText(best: number): string | null {
  if (best <= 0) return null;
  const r = reached(best);
  return `Your best: round ${r.round}, lap ${r.lap}.`;
}

/** The title card's line: the rule, then your best once there is one. */
export function showKnockoutBest(best: number) {
  $('#title-knockout-note').textContent = bestText(best) ?? 'Last place is out, every lap.';
}

/** HUD: "ROUND 2 · LAP 3" where the lap count sits; null = not a Knockout. */
export function knockoutHud(at: { round: number; lap: number } | null) {
  document.body.classList.toggle('knockout', at !== null);
  if (at) {
    $('#hud-round').textContent = String(at.round);
    $('#hud-round-lap').textContent = String(at.lap);
  }
  lastPlace(null);
}

/** In last place: a red edge and who to catch; null when safe. */
export function lastPlace(text: string | null) {
  document.body.classList.toggle('knockout-last', text !== null);
  const el = $('#knockout-warn');
  if (text !== null && el.textContent !== text) el.textContent = text;
}

/** Between laps: who's out and the next grid. Null hides it. */
export function knockoutCard(card: KnockoutCard | null) {
  $('#knockout-card').classList.toggle('hidden', !card);
  if (!card) return;
  $('#knockout-title').textContent = card.title;
  $('#knockout-note').textContent = card.note;
  const grid = $('#knockout-grid');
  grid.innerHTML = '';
  for (const k of card.grid) {
    const li = document.createElement('li');
    li.classList.toggle('me', k.you);
    li.style.setProperty('--kart', hex(KART_COLORS[k.color]?.body ?? 0xffffff));
    li.textContent = k.you ? 'You' : k.name;
    grid.appendChild(li);
  }
  $('#knockout-next').textContent = `${card.next}. Tap to go`;
}

export function showKnockoutResults(ui: UI, r: KnockoutResult) {
  const at = reached(r.survived);
  $('#results-title').textContent = 'Knocked out!';
  ui.setResultsSub('Knockout');
  ui.challengeFriend(false);
  ui.showSeries(null);
  ui.showGrandPrix(null);
  ui.hideBoard();
  $('#results-podium').classList.add('hidden');
  $('#results-standings').classList.add('hidden');
  document.body.classList.remove('winner');
  $('#results-total').textContent = `Round ${at.round}, lap ${at.lap}`;
  $('#results-badge').textContent = 'New best!';
  $('#results-badge').classList.toggle('hidden', r.survived <= r.best);
  const laps = $('#results-laps');
  laps.innerHTML = '';
  const lines = [
    `${r.survived} ${r.survived === 1 ? 'lap' : 'laps'} survived, ${r.won} won`,
    ...(r.by ? [`Knocked out by ${r.by.name}${r.by.seconds < 9.95 ? `, by ${Math.max(0.1, r.by.seconds).toFixed(1)} s` : ''}`] : []),
    ...(r.survived <= r.best ? [bestText(r.best)!.replace(/\.$/, '')] : []),
  ];
  for (const t of lines) {
    const li = document.createElement('li');
    li.textContent = t;
    laps.appendChild(li);
  }
  ui.resultButtons('Race again', false);
  ui.show('results');
}
