import { atan2, cos, sin } from '../core/detMath.js';
import { hashString, ITEM_RULES } from './items.js';
import { forwardSpeed, TUNING, type KartInput } from './kartPhysics.js';
import { RACE_CHECKPOINTS, RaceSim, UNSTICK, GLANCE } from './raceSim.js';
import { RAMPAGE_LAPS, REPLAY_VERSION } from './replay.js';
import { DIFFICULTIES, rivalSpecs } from './rivals.js';
import { EASY_RULES } from './easy.js';
import { RAMPAGE, rampageRivals } from './rampage.js';
import { huntInput } from './rampageHunter.js';
import { placePads } from '../track/pads.js';
import { TrackPath } from '../track/trackPath.js';
import type { TrackDef } from '../track/tracks.js';
import { computeWalls } from '../track/walls.js';

/**
 * A short fingerprint of everything that decides a time trial on a track:
 * the track's shape and pads, the handling numbers, the boost-box rules, and
 * how the simulation actually behaves. Personal bests, ghosts and leaderboard
 * entries are filed under it, so when any of that changes old times simply
 * stop showing (they are kept, not deleted) instead of competing with times
 * set under different rules.
 *
 * "How it behaves" comes from a probe: a short scripted drive whose result
 * is hashed. Change the physics code, collisions or lap timing and the probe
 * ends somewhere else, so the fingerprint changes even if no number did.
 * It deliberately doesn't use the AI, so retuning rivals keeps the times.
 *
 * Computed by scripts/gen-track-rules.ts into src/shared/trackRules.ts (a
 * test fails when that file is stale), so the game and the server agree
 * without running the probe at load time.
 */
export function rulesetId(def: TrackDef): string {
  // what drives the race, not how it looks (undefined fields drop out of JSON)
  const shape = { ...def, name: undefined, palette: undefined, theme: undefined, scenery: undefined };
  const config = JSON.stringify({ shape, TUNING, ITEM_RULES, RACE_CHECKPOINTS, REPLAY_VERSION, UNSTICK, GLANCE });
  return (hashString(`${config}|${probe(def)}`) >>> 0).toString(16).padStart(8, '0');
}

/** Drive a fixed, simple script round the track and describe where it ended up. */
function probe(def: TrackDef): string {
  const path = new TrackPath(def);
  const sim = new RaceSim(path, computeWalls(path), placePads(path), [{ name: 'probe', color: 0, ai: null }], {
    laps: def.laps,
    checkpoints: RACE_CHECKPOINTS,
    countdown: 1,
  });
  const you = sim.racers[0]!;
  const dt = 1 / 60;
  let items = 0;
  let boosts = 0;
  for (let i = 0; i < 60 * 75 && you.finishTime === null; i++) {
    if (i === 55) sim.pressStart(you);
    const k = you.kart;
    // follow the centreline a little ahead: crude on purpose, it only has to be fixed
    const ahead = path.frameAt(you.proj.s + 10);
    const want = atan2(ahead.x - k.x, ahead.z - k.z);
    const err = atan2(sin(want - k.yaw), cos(want - k.yaw));
    const v = forwardSpeed(k);
    const tight = Math.abs(path.frameAt(you.proj.s + 25).tx * ahead.tz - path.frameAt(you.proj.s + 25).tz * ahead.tx) > 0.25;
    const input: KartInput = {
      throttle: tight && v > 22 ? 0 : 1,
      brake: tight && v > 26 ? 1 : 0,
      steer: Math.max(-1, Math.min(1, -err * 2.5)),
      drift: tight && Math.abs(err) > 0.05,
      item: i % 240 < 2,
    };
    for (const e of sim.step(dt, input)) {
      if (e.kind === 'item' && e.e === 'pickup') items++;
      if (e.kind === 'kart' && e.e.type === 'boost') boosts++;
    }
  }
  const k = you.kart;
  const r = (n: number) => n.toFixed(4);
  return [you.race.lapTimes.join(','), you.race.lap, r(k.x), r(k.z), r(k.yaw), r(k.vx), r(k.vz), items, boosts].join('|');
}

/**
 * A second fingerprint for races against the bots: the rivals' settings and
 * how they actually drive (a probe race per difficulty). Bot-race laps on the
 * leaderboard also need this to match, so retuning the AI (or Easy's
 * rules, sim/easy.ts: only bot races use them) retires them while
 * Time Trial and online laps, which never meet an AI, keep showing.
 */
export function aiRulesetId(def: TrackDef): string {
  const specs = DIFFICULTIES.map((d) => rivalSpecs(d, [1, 2, 3]));
  const probes = DIFFICULTIES.map((d) => aiProbe(def, d));
  return (hashString(`${rulesetId(def)}|${JSON.stringify(specs)}|${JSON.stringify(EASY_RULES)}|${probes.join('/')}`) >>> 0).toString(16).padStart(8, '0');
}

/** The bots race for 25 s while a scripted player crawls along; where they end up. */
function aiProbe(def: TrackDef, difficulty: (typeof DIFFICULTIES)[number]): string {
  const path = new TrackPath(def);
  const sim = new RaceSim(path, computeWalls(path), placePads(path), [{ name: 'probe', color: 0, ai: null }, ...rivalSpecs(difficulty, [1, 2, 3])], {
    laps: def.laps,
    checkpoints: RACE_CHECKPOINTS,
    countdown: 1,
    rubberBand: difficulty === 'easy',
    easy: difficulty === 'easy',
  });
  const dt = 1 / 60;
  for (let i = 0; i < 60 * 26; i++) sim.step(dt, { throttle: i % 120 < 60 ? 1 : 0, brake: 0, steer: 0, drift: false });
  const r = (n: number) => n.toFixed(4);
  return sim.racers.map((x) => [r(x.kart.x), r(x.kart.z), r(x.kart.yaw), x.items].join(',')).join(';');
}

/**
 * Rampage's fingerprint (docs/rampage-plan.md): the track's own ruleset plus
 * the takedown rules, the CPU karts, and a probe run where a scripted hunter
 * rams them for 30 s. Rampage scores are filed under it.
 */
export function rampageRulesetId(def: TrackDef): string {
  const path = new TrackPath(def);
  const sim = new RaceSim(path, computeWalls(path), placePads(path), [{ name: 'probe', color: 0, ai: null }, ...rampageRivals([1, 2, 3])], {
    laps: RAMPAGE_LAPS,
    checkpoints: RACE_CHECKPOINTS,
    countdown: 1,
    rampage: true,
  });
  const you = sim.racers[0]!;
  for (let i = 0; i < 60 * 31; i++) sim.step(1 / 60, huntInput(sim, you));
  const r = (n: number) => n.toFixed(4);
  const st = sim.rampage!;
  const probe = [st.score, st.takedowns, st.bestChain, ...sim.racers.map((x) => [r(x.kart.x), r(x.kart.z), r(x.kart.yaw), x.items, r(x.wreck)].join(','))].join(';');
  return (hashString(`${rulesetId(def)}|${JSON.stringify(RAMPAGE)}|${JSON.stringify(rampageRivals([1, 2, 3]))}|${probe}`) >>> 0).toString(16).padStart(8, '0');
}
