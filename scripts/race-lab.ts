/**
 * Headless 8-kart races per level: who wins, by how much, and how each rival
 * drives. npx tsx scripts/race-lab.ts [races per cell, default 6] [level] [driver] [--daily | --cups]
 */
import { spawn } from 'node:child_process';
import { dailyArchive, dailyDef, dailyId } from '../src/track/daily';
import { CUPS } from '../src/track/cups';
import { TrackPath } from '../src/track/trackPath';
import { TRACKS } from '../src/track/tracks';
import { DIFFICULTIES, habitOf } from '../src/sim/rivals';
import { LAB_DRIVERS, labRace } from '../tests/labDrivers';

const args = process.argv.slice(2);
const races = Number(args.find((a) => /^\d+$/.test(a))) || 6;
const levels = DIFFICULTIES.filter((d) => args.includes(d));
const drivers = LAB_DRIVERS.filter((k) => args.includes(k));
const tracks = args.includes('--daily') ? dailyArchive().slice(0, 5).map((d) => dailyDef(dailyId(d))!) : args.includes('--cups') ? CUPS.slice(1).flatMap((c) => c.tracks) : TRACKS;
const avg = (a: number[]) => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length);

// every level at once, each in its own process: a few times faster
if (levels.length !== 1) {
  const runs = (levels.length ? levels : DIFFICULTIES).map((d) => new Promise<string>((done) => {
    const rest = args.filter((a) => !(DIFFICULTIES as string[]).includes(a));
    const p = spawn('npx', ['tsx', process.argv[1]!, d, ...rest], { stdio: ['ignore', 'pipe', 'inherit'] });
    let out = '';
    p.stdout.on('data', (x) => (out += x));
    p.on('close', () => done(out));
  }));
  for (const r of runs) console.log((await r).trimEnd());
}
for (const d of levels.length === 1 ? levels : []) {
  console.log(`\n== ${d}: ${races} races a track`);
  const rivals = new Map<string, { place: number[]; pct: number[]; wins: number }>();
  for (const kind of drivers.length ? drivers : LAB_DRIVERS) {
    let wins = 0;
    const cells: string[] = [];
    for (const def of tracks) {
      const path = new TrackPath(def);
      const places: number[] = [], gaps: number[] = [], times: number[] = [];
      let bumps = 0, dnf = 0, stuck = 0;
      for (let n = 1; n <= races; n++) {
        const { sim, you } = labRace(def, d, kind, n, {
          path,
          onStep: (_, ev) => {
            for (const e of ev) {
              if (e.kind === 'bump' && e.withKart && e.racer === 0) bumps++;
              if (e.kind === 'unstick') stuck++;
            }
          },
        });
        dnf += sim.racers.filter((r) => r.finishTime === null).length;
        if (you.place === 1) wins++;
        places.push(you.place);
        times.push(you.finishTime ?? 999);
        const best = Math.min(...sim.racers.slice(1).map((r) => r.finishTime ?? 999));
        gaps.push((you.finishTime ?? 999) - best);
        for (const r of sim.racers.slice(1)) {
          const s = rivals.get(r.spec.name) ?? { place: [], pct: [], wins: 0 };
          s.place.push(r.place);
          s.pct.push(((r.finishTime ?? 999) / best - 1) * 100);
          if (r.finishTime === best) s.wins++;
          rivals.set(r.spec.name, s);
        }
      }
      cells.push(`${def.id.slice(0, 16)} P${avg(places).toFixed(1)} ${avg(times).toFixed(1)}s gap ${avg(gaps).toFixed(1)} bumps ${(bumps / races).toFixed(0)}${dnf ? ` DNF ${dnf}` : ''}${stuck ? ` stuck ${stuck}` : ''}`);
    }
    console.log(`${kind.padEnd(7)} wins ${Math.round((100 * wins) / (races * tracks.length))}% | ${cells.join(' | ')}`);
  }
  console.log([...rivals].map(([n, s]) => `${n} (${habitOf(n)}) P${avg(s.place).toFixed(1)} +${avg(s.pct).toFixed(1)}% best ${s.wins}`).join('\n'));
}
