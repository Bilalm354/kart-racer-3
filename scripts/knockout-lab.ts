/**
 * Whole Knockout runs with the stand-in drivers: how far each gets, how long
 * the wait for last place is. npx tsx scripts/knockout-lab.ts [runs, default 12] [driver]
 */
import { spawn } from 'node:child_process';
import { LAB_DRIVERS, labKnockout } from '../tests/labDrivers';

const args = process.argv.slice(2);
const runs = Number(args.find((a) => /^\d+$/.test(a))) || 12;
const drivers = LAB_DRIVERS.filter((k) => args.includes(k));
if (drivers.length !== 1) {
  // one process per driver
  const all = (drivers.length ? drivers : LAB_DRIVERS).map((k) => new Promise<string>((done) => {
    const p = spawn('npx', ['tsx', process.argv[1]!, String(runs), k], { stdio: ['ignore', 'pipe', 'inherit'] });
    let out = '';
    p.stdout.on('data', (x) => (out += x));
    p.on('close', () => done(out));
  }));
  for (const r of all) console.log((await r).trimEnd());
} else {
  const got = Array.from({ length: runs }, (_, i) => labKnockout(drivers[0]!, i + 1));
  const laps = got.map((g) => g.survived).sort((a, b) => a - b);
  const waits = got.flatMap((g) => g.waits).sort((a, b) => a - b);
  const avg = (a: number[]) => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length);
  console.log(`${drivers[0]!.padEnd(7)} laps survived ${laps.join(' ')} | median ${laps[laps.length >> 1]} | ${(avg(got.map((g) => g.seconds)) / 60).toFixed(1)} min a run | wait avg ${avg(waits).toFixed(1)} s, max ${(waits.at(-1) ?? 0).toFixed(1)} | places ${avg(got.flatMap((g) => g.places)).toFixed(1)}`);
}
