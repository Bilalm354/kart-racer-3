/** Headless 4-kart races per difficulty: npx tsx scripts/race-lab.ts */
import { TrackPath } from '../src/track/trackPath';
import { TRACKS } from '../src/track/tracks';
import { computeWalls } from '../src/track/walls';
import { placePads } from '../src/track/pads';
import { RaceSim, type AiProfile } from '../src/sim/raceSim';
import { DIFFICULTIES, rivalSpecs } from '../src/sim/rivals';

const players: Record<string, Partial<AiProfile> | null> = {
  novice: { drift: false, pace: 0.82, cornerCut: 0.4 },
  griper: { drift: false, pace: 0.95 },
  expert: { drift: true, pace: 0.99 },
};
for (const def of TRACKS) {
  const path = new TrackPath(def);
  for (const d of DIFFICULTIES) {
    for (const [pname, style] of Object.entries(players)) {
      const sim = new RaceSim(path, computeWalls(path), placePads(path), [
        { name: 'You', color: 0, ai: null },
        ...rivalSpecs(d, [1, 2, 3]),
      ], { laps: def.laps, checkpoints: 16, countdown: 3, rubberBand: d === 'easy', easy: d === 'easy' });
      const you = sim.racers[0]!;
      let bumps = 0;
      for (let i = 0; i < 60 * 300 && sim.racers.some((r) => r.finishTime === null); i++) {
        if (pname === 'expert' && sim.sinceGo >= -0.05) sim.pressStart(you);
        const ev = sim.step(1 / 60, sim.driveLike(you, { ...(style ?? {}), itemSkill: style?.drift === false ? 0.3 : 1 }));
        bumps += ev.filter((e) => e.kind === 'bump' && e.withKart).length;
      }
      const order = sim.standings().map((r) => `${r.spec.name} ${r.finishTime?.toFixed(1)}`).join(' | ');
      console.log(def.id, d.padEnd(6), pname.padEnd(7), `place ${you.place}`, order, `kart bumps ${bumps}`);
    }
  }
}
