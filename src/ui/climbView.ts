import { CLIMB, levelName, type ClimbResult, type ClimbRun } from '../sim/climb';
import { $, UI } from './ui';

/** The words and screens of Climb (docs/climb-plan.md); the flow is in climbGlue.ts. */

/** Rows of the ladder between races. */
const ROWS = 6;

/** The title card's line: the idea, then how far you got once there is a best. */
export function showClimbBest(best: number) {
  $('#title-climb-note').textContent = best > 0 ? `Your best: race ${best + 1}, ${levelName(best + 1)}.` : 'Every race, quicker karts.';
}

/** HUD: "RACE 4" beside the lap; null = not a Climb. */
export function climbHud(race: number | null) {
  document.body.classList.toggle('climb', race !== null);
  if (race !== null) $('#hud-race').textContent = String(race);
  climbWarn(null);
}

/** Outside the top 3 on the last lap: who to catch; null when safe. */
export function climbWarn(text: string | null) {
  const el = $('#climb-warn');
  if (el.textContent !== (text ?? '')) el.textContent = text ?? '';
  el.classList.toggle('hidden', text === null);
}

/** The races to show: the one on next, up to three before it, the rest after. */
export function ladder(race: number): number[] {
  const first = Math.max(1, race - 3);
  return Array.from({ length: ROWS }, (_, i) => first + i);
}

/** Between races: how you did, the ladder and the next race. */
export function showClimbCard(ui: UI, run: ClimbRun, r: ClimbResult, best: number) {
  const place = UI.ordinal(r.place);
  $('#climb-title').textContent = r.through ? (r.place === 1 ? 'You won!' : `${place}! You're through`) : `${place}. One more try`;
  $('#climb-note').textContent = r.through
    ? `Next: ${run.track.name}, a new track. Top ${CLIMB.through} goes through.`
    : `${r.missedBy.toFixed(1)} s off ${UI.ordinal(CLIMB.through)}. Same race again, and your only retry.`;
  const list = $('#climb-ladder');
  list.innerHTML = '';
  for (const race of ladder(run.race)) {
    const li = document.createElement('li');
    const n = document.createElement('b');
    n.textContent = String(race);
    const side = document.createElement('i');
    const done = run.places[race - 1];
    if (done !== undefined) side.textContent = `${UI.ordinal(done)} ✓`;
    else if (race === run.race) {
      li.className = 'now';
      side.textContent = r.through ? 'Next' : 'Retry';
    } else {
      li.className = 'later';
      if (best > 0 && race === best + 1) side.textContent = 'Your best';
    }
    li.append(n, levelName(race), side);
    list.appendChild(li);
  }
  $('#climb-go').textContent = r.through ? `Start race ${run.race}` : `Retry race ${run.race}`;
  ui.show('climb');
}

export function showClimbResults(ui: UI, run: ClimbRun, r: ClimbResult, best: number) {
  $('#results-title').textContent = 'Run over!';
  ui.setResultsSub('Climb');
  ui.challengeFriend(false);
  ui.showSeries(null);
  ui.showGrandPrix(null);
  ui.hideBoard();
  $('#results-podium').classList.add('hidden');
  $('#results-standings').classList.add('hidden');
  document.body.classList.remove('winner');
  $('#results-total').textContent = `Race ${run.race}`;
  $('#results-badge').textContent = 'New best!';
  $('#results-badge').classList.toggle('hidden', run.cleared <= best);
  const lines = [
    `${run.cleared} ${run.cleared === 1 ? 'race' : 'races'} cleared, ${run.won} won`,
    `${levelName(run.race)}: ${UI.ordinal(r.place)}, ${r.missedBy.toFixed(1)} s off ${UI.ordinal(CLIMB.through)}`,
    ...(best > 0 && run.cleared <= best ? [`Your best: race ${best + 1}`] : []),
  ];
  const list = $('#results-laps');
  list.innerHTML = '';
  for (const t of lines) {
    const li = document.createElement('li');
    li.textContent = t;
    list.appendChild(li);
  }
  ui.resultButtons('New run', false);
  ui.show('results');
}
