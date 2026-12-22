/**
 * Driving school: how the example driver and stand-ins for people do in every
 * drill, to set the star limits. Usage: npx tsx scripts/school-lab.ts [drill]
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { demoInput, demoPress, runDrill } from '../src/school/demo';
import { DRILLS, scoreText, starsFor } from '../src/school/drills';
import { SCHOOL } from '../src/track/school';
import { layoutPoints, TrackPath } from '../src/track/trackPath';
import { computeWalls } from '../src/track/walls';
import { schoolDriver } from '../tests/schoolDrivers';

const path = new TrackPath(SCHOOL);
const walls = computeWalls(path);
const minR = Math.min(...path.samples.map((p) => 1 / Math.max(1e-6, Math.abs(p.curvature))));
console.log(`length ${path.length.toFixed(0)} m, tightest ${minR.toFixed(1)} m, gap ${layoutPoints(SCHOOL.layout!).gap.toFixed(2)} m`);
for (const d of DRILLS.filter((x) => !process.argv[2] || x.id === process.argv[2])) {
  const show = (o: ReturnType<typeof runDrill>['outcome']) => (o.passed ? `${scoreText(d.measure, o.score)} ${'*'.repeat(starsFor(d, o.score))}` : `x ${o.why}`);
  let level = 0;
  const demo = runDrill(path, walls, d, demoInput, demoPress, (_s, run) => (level = run.bestLevel));
  console.log(`\n${d.name}  limits ${d.limits.join(' / ')}\n  example  ${show(demo.outcome)}  (sparks ${level})`);
  for (const kind of ['quick', 'learner'] as const) {
    const runs = Array.from({ length: 12 }, (_, i) => {
      const { drive, press } = schoolDriver(kind, i + 1);
      return runDrill(path, walls, d, drive, press).outcome;
    });
    console.log(`  ${kind.padEnd(8)} ${runs.map(show).join(' | ')}`);
  }
  mkdirSync('scripts/out', { recursive: true });
  writeFileSync(`scripts/out/school-${d.id}.json`, JSON.stringify(demo.ghost));
}
