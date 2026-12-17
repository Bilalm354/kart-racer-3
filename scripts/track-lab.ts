/**
 * Design aid for tracks: prints the numbers the tests care about and draws
 * each layout (road, barriers, start line) to scripts/out/<id>.svg.
 * Usage: npx tsx scripts/track-lab.ts
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { layoutPoints, TrackPath } from '../src/track/trackPath';
import { TRACKS } from '../src/track/tracks';
import { SCRAPYARD } from '../src/track/scrapyard';
import { computeWalls } from '../src/track/walls';

mkdirSync('scripts/out', { recursive: true });
for (const def of [...TRACKS, SCRAPYARD]) {
  const path = new TrackPath(def);
  const half = def.width / 2;
  const radii = path.samples.map((p) => 1 / Math.max(1e-6, Math.abs(p.curvature)));
  const minR = Math.min(...radii);
  const walls = computeWalls(path);
  // closest wall to the centreline (should never be on the road)
  let worstWall = Infinity;
  for (const w of walls) {
    const p = path.project(w.x, w.z);
    worstWall = Math.min(worstWall, Math.abs(p.lateral));
    // and against every sample, in case another part of the track is close
    for (const s of path.samples) worstWall = Math.min(worstWall, Math.hypot(s.x - w.x, s.z - w.z));
  }
  const closure = def.layout ? layoutPoints(def.layout) : null;
  console.log(def.name, {
    length: path.length.toFixed(0),
    minRadius: minR.toFixed(1),
    tightCorners: countCorners(radii, 25),
    worstWallFromCentre: worstWall.toFixed(2),
    needAtLeast: (half + 0.5).toFixed(1),
    closureGap: closure?.gap.toFixed(2),
    headingErrorDeg: closure ? ((closure.headingError * 180) / Math.PI).toFixed(2) : undefined,
  });

  const xs = path.samples.map((p) => -p.x);
  const zs = path.samples.map((p) => -p.z);
  const pad = 30;
  const minX = Math.min(...xs) - pad;
  const minZ = Math.min(...zs) - pad;
  const w = Math.max(...xs) + pad - minX;
  const h = Math.max(...zs) + pad - minZ;
  const line = (pts: { x: number; z: number }[]) => pts.map((p, i) => `${i ? 'L' : 'M'}${(-p.x).toFixed(1)},${(-p.z).toFixed(1)}`).join('') + 'Z';
  const wallSvg = walls.map((s) => {
    const dx = (Math.sin(s.yaw) * s.length) / 2;
    const dz = (Math.cos(s.yaw) * s.length) / 2;
    return `<line x1="${-(s.x - dx)}" y1="${-(s.z - dz)}" x2="${-(s.x + dx)}" y2="${-(s.z + dz)}" />`;
  }).join('');
  const start = path.frameAt(def.startAt * path.length);
  const tight = path.samples.filter((_, i) => radii[i]! < 25).map((p) => `<circle cx="${-p.x}" cy="${-p.z}" r="1.5"/>`).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${minX} ${minZ} ${w} ${h}" width="${w * 2}" height="${h * 2}">
<rect x="${minX}" y="${minZ}" width="${w}" height="${h}" fill="#7cc456"/>
<path d="${line(path.samples)}" fill="none" stroke="#4a4d57" stroke-width="${def.width}" stroke-linejoin="round"/>
<path d="${line(path.samples)}" fill="none" stroke="#fff" stroke-width="0.6" stroke-dasharray="4 4"/>
<g stroke="#e23d3d" stroke-width="1">${wallSvg}</g>
<g fill="#ffd23f">${tight}</g>
<circle cx="${-start.x}" cy="${-start.z}" r="4" fill="#000"/>
</svg>`;
  writeFileSync(`scripts/out/${def.id}.svg`, svg);
}

function countCorners(radii: number[], below: number): number {
  let count = 0;
  for (let i = 0; i < radii.length; i++) {
    if (radii[i]! < below && radii[(i - 1 + radii.length) % radii.length]! >= below) count++;
  }
  return count;
}
