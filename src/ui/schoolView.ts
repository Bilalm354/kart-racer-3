import { better, DRILLS, MAX_STARS, nextStarText, scoreText, type Drill } from '../school/drills';
import { schoolBest, schoolStars, totalStars, type SchoolBests, type SchoolResult } from '../school/schoolGlue';
import { $, syncRovingTabindex, type UI } from './ui';

/** The driving school's screens: the star count on the title, the drill grid and a drill's result. */

const starSvg = (on: boolean) =>
  `<svg class="star${on ? ' on' : ''}" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.6l2.9 6 6.5.9-4.7 4.6 1.1 6.5L12 17.5l-5.8 3.1 1.1-6.5L2.6 9.5l6.5-.9z"/></svg>`;
const threeStars = (n: number) => [0, 1, 2].map((i) => starSvg(i < n)).join('');

const COUNT = ['No stars', 'One star', 'Two stars', 'Three stars'] as const;

/** "7/27" with a star on the title's Driving school card. */
export function showStarCount(bests: SchoolBests) {
  $('#title-school-stars').innerHTML = `${starSvg(true)}${totalStars(bests)}/${MAX_STARS}`;
}

/** The nine drills, once; `onPick` when one is tapped. */
export function buildDrillGrid(onPick: (id: string) => void) {
  const grid = $('#school-drills');
  for (const d of DRILLS) {
    const b = document.createElement('button');
    b.className = 'drill';
    b.setAttribute('role', 'radio');
    b.dataset.drill = d.id;
    b.innerHTML = '<b></b><span></span>';
    b.querySelector('b')!.textContent = d.name;
    b.addEventListener('click', () => onPick(d.id));
    grid.appendChild(b);
  }
}

/** Stars on every drill, the picked one yellow, its goal and best under the grid. */
export function renderDrills(bests: SchoolBests, picked: Drill) {
  const grid = $('#school-drills');
  for (const d of DRILLS) {
    const b = grid.querySelector<HTMLElement>(`[data-drill="${d.id}"]`)!;
    const stars = schoolStars(bests, d);
    b.querySelector('span')!.innerHTML = threeStars(stars);
    b.setAttribute('aria-label', `${d.name}, ${COUNT[stars].toLowerCase()}`);
    b.setAttribute('aria-checked', String(d === picked));
  }
  syncRovingTabindex(grid);
  $('#school-goal-name').textContent = picked.name;
  $('#school-goal').textContent = picked.goal;
  const best = schoolBest(bests, picked);
  const top = `Three stars: ${scoreText(picked.measure, picked.limits[2])}`;
  $('#school-best').textContent = best === null ? top : `Your best: ${scoreText(picked.measure, best)}${schoolStars(bests, picked) < 3 ? ` · ${top}` : ''}`;
}

/** The HUD while a drill runs: its name, how it's going and what three stars takes. */
export function schoolHud(d: Drill | null, demo: boolean) {
  document.body.classList.toggle('school', d !== null);
  document.body.classList.toggle('school-demo', demo);
  if (!d) return;
  $('#hud-drill').textContent = d.name;
  $('#school-target').innerHTML = `${threeStars(3)} ${scoreText(d.measure, d.limits[2])}`;
  schoolStatus('');
}

export function schoolStatus(text: string) {
  const el = $('#school-status');
  if (el.textContent !== text) el.textContent = text;
}

/** "Two stars!", the big stars, the score, how far the next star is, and what to do next. */
export function showSchoolResult(ui: UI, r: SchoolResult, next: Drill | null) {
  const { drill, outcome, stars } = r;
  const passed = outcome.passed;
  ui.setResultsSub(`Drill ${r.number} · ${drill.name}`);
  ui.challengeFriend(false);
  ui.showSeries(null);
  ui.showGrandPrix(null);
  ui.hideBoard();
  $('#results-podium').classList.add('hidden');
  $('#results-standings').classList.add('hidden');
  document.body.classList.remove('winner');
  ui.resultButtons('Try again', false);
  $('#results').classList.add('school-run');
  $('#results-title').textContent = passed ? `${COUNT[stars]}!` : 'Not yet';
  $('#results-stars').innerHTML = threeStars(stars);
  $('#results-stars').setAttribute('aria-label', COUNT[stars]);
  $('#results-total').textContent = outcome.passed ? scoreText(drill.measure, outcome.score) : '';
  $('#results-badge').textContent = 'New best!';
  $('#results-badge').classList.toggle('hidden', !r.newBest || r.best === null);
  $('#results-laps').innerHTML = '';
  const more = outcome.passed ? nextStarText(drill, outcome.score) : outcome.why;
  const own = outcome.passed && r.best !== null && better(drill, r.best, outcome.score) ? `Your best: ${scoreText(drill.measure, r.best)}` : '';
  for (const t of [...r.notes, more, own].filter(Boolean)) {
    const li = document.createElement('li');
    li.textContent = t;
    $('#results-laps').appendChild(li);
  }
  // all three stars: on to the next one; otherwise another go is the yellow one
  const done = stars === 3;
  $('#results-again').classList.toggle('primary', !done);
  $('#school-next').classList.toggle('hidden', !passed || !next);
  $('#school-next').classList.toggle('primary', done);
  $('#school-watch').classList.toggle('hidden', passed);
  $('#school-list').classList.remove('hidden');
  $('#school-list').classList.toggle('primary', done && !next);
  ui.show('results');
}
