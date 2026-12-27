/**
 * Whole Climb runs with the stand-in drivers: races cleared, minutes a run, how often each race is cleared.
 * npx tsx scripts/climb-lab.ts [runs, default 12] [driver]
 */
import { spawn } from 'node:child_process';
import { CLIMB } from '../src/sim/climb';
import { LAB_DRIVERS, labClimb } from '../tests/labDrivers';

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
  const got = Array.from({ length: runs }, (_, i) => labClimb(drivers[0]!, i + 1));
  const cleared = got.map((g) => g.cleared).sort((a, b) => a - b);
  const races = got.flatMap((g) => g.races);
  const top = Math.max(...races.map((r) => r.race));
  const rate = Array.from({ length: top }, (_, i) => {
    const at = races.filter((r) => r.race === i + 1);
    return `${i + 1}: ${Math.round((100 * at.filter((r) => r.place <= CLIMB.through).length) / at.length)}%`;
  });
  console.log(`${drivers[0]!.padEnd(7)} cleared ${cleared.join(' ')} | median ${cleared[cleared.length >> 1]} | ${(got.reduce((a, g) => a + g.seconds, 0) / runs / 60).toFixed(1)} min a run | through ${rate.join(', ')}`);
}
