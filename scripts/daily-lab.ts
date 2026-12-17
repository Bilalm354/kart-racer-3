/**
 * Daily tracks over many dates: rerolls, length, corners, and (with --sim)
 * an autopilot lap with and without drifting.
 *   npx tsx scripts/daily-lab.ts [days] [--sim]
 */
import { autopilot } from '../src/sim/autopilot';
import { createKartState, stepKart } from '../src/sim/kartPhysics';
import { Race } from '../src/sim/race';
import { DAILY_LAUNCH, generateDaily as dailyTrack } from '../src/track/daily';
import { layoutPoints, TrackPath } from '../src/track/trackPath';

const days = Number(process.argv[2] ?? 30);
const sim = process.argv.includes('--sim');

function lap(path: TrackPath, drift: boolean) {
  const def = path.def;
  const startS = def.startAt * path.length;
  const spawnS = path.wrap(startS - 8);
  const f = path.frameAt(spawnS);
  const kart = createKartState(f.x, f.z, path.yawAt(spawnS));
  const race = new Race({ laps: 1, trackLength: path.length, startS, checkpointCount: 12, countdownSeconds: 0.01 });
  let proj = path.project(kart.x, kart.z);
  let maxLat = 0;
  for (let i = 0; i < 60 * 120 && race.phase !== 'finished'; i++) {
    const surface = Math.abs(proj.lateral) <= def.width / 2 ? 'road' : 'grass';
    stepKart(kart, autopilot(kart, path, proj.s, { drift }), { surface, onBoostPad: false }, 1 / 60);
    kart.x += kart.vx / 60;
    kart.z += kart.vz / 60;
    const next = path.project(kart.x, kart.z, proj.index);
    race.update(1 / 60, proj.s, next.s);
    proj = next;
    maxLat = Math.max(maxLat, Math.abs(proj.lateral));
  }
  return { done: race.phase === 'finished', ms: race.lapTimes[0] ?? 0, maxLat };
}

const t0 = Date.parse(`${DAILY_LAUNCH}T00:00:00Z`);
let worst = 0;
for (let d = 0; d < days; d++) {
  const date = new Date(t0 + d * 86_400_000).toISOString().slice(0, 10);
  const a = performance.now();
  const t = dailyTrack(date);
  const ms = performance.now() - a;
  worst = Math.max(worst, ms);
  const path = new TrackPath(t.def);
  const gap = layoutPoints(t.def.layout!).gap;
  let line = `${date} ${t.def.theme?.padEnd(7)} ${path.length.toFixed(0)} m rerolls ${String(t.rerolls).padStart(2)} gap ${gap.toFixed(3)} ${ms.toFixed(0)} ms | ${t.corners.map((c) => c.name.split('-')[0]).join(', ')}`;
  if (sim) {
    const g = lap(path, false);
    const dr = lap(path, true);
    line += ` | grip ${g.done ? (g.ms / 1000).toFixed(1) : 'DNF'} drift ${dr.done ? (dr.ms / 1000).toFixed(1) : 'DNF'} (${(100 * (1 - dr.ms / g.ms)).toFixed(1)}%) lat ${Math.max(g.maxLat, dr.maxLat).toFixed(1)}`;
  }
  console.log(line);
}
console.log('slowest generation', worst.toFixed(0), 'ms');
