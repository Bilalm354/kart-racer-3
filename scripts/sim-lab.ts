/** Runs the autopilot round each track and prints lap times: npx tsx scripts/sim-lab.ts */
import { TrackPath } from '../src/track/trackPath';
import { TRACKS } from '../src/track/tracks';
import { autopilot, type AutopilotOptions } from '../src/sim/autopilot';
import { createKartState, forwardSpeed, stepKart } from '../src/sim/kartPhysics';
import { Race } from '../src/sim/race';

function sim(def: (typeof TRACKS)[number], opts: AutopilotOptions) {
  const path = new TrackPath(def);
  const dt = 1 / 60;
  const startS = def.startAt * path.length;
  const f = path.frameAt(startS - 8);
  const kart = createKartState(f.x, f.z, path.yawAt(startS - 8));
  const race = new Race({ laps: def.laps, trackLength: path.length, startS, checkpointCount: 12, countdownSeconds: 0.01 });
  let proj = path.project(kart.x, kart.z);
  let worst = '';
  let maxLat = 0, boosts = 0, minSpeed = 99, drifts = 0, driftTime = 0;
  for (let i = 0; i < 60 * 300 && race.phase !== 'finished'; i++) {
    const surface = Math.abs(proj.lateral) <= def.width / 2 ? 'road' : 'grass';
    const ev = stepKart(kart, autopilot(kart, path, proj.s, opts), { surface, onBoostPad: false }, dt);
    boosts += ev.filter((e) => e.type === 'boost').length;
    drifts += ev.filter((e) => e.type === 'drift-start').length;
    if (kart.driftDir) driftTime += dt;
    kart.x += kart.vx * dt; kart.z += kart.vz * dt; kart.vy = 0;
    const next = path.project(kart.x, kart.z, proj.index);
    race.update(dt, proj.s, next.s);
    proj = next;
    if (race.lap > 1) minSpeed = Math.min(minSpeed, forwardSpeed(kart));
    if (Math.abs(proj.lateral) > maxLat && race.lap > 1) worst = `s=${proj.s.toFixed(0)} lat=${proj.lateral.toFixed(1)} v=${forwardSpeed(kart).toFixed(1)}`;
    maxLat = Math.max(maxLat, Math.abs(proj.lateral));
  }
  return { worst, laps: race.lapTimes.map((t) => (t / 1000).toFixed(2)).join(' '), finished: race.phase === 'finished', maxLat: maxLat.toFixed(1), boosts, drifts, driftTime: driftTime.toFixed(1), minSpeed: minSpeed.toFixed(1) };
}
for (const def of TRACKS) {
  console.log(def.name, 'grip ', sim(def, { drift: false }));
  console.log(def.name, 'drift', sim(def, { drift: true }));
}
