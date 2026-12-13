import { describe, expect, it } from 'vitest';
import { ChaseCamera } from '../src/render/chaseCamera';
import { createKartState, TUNING } from '../src/sim/kartPhysics';

/** A kart at top speed mid-boost, after a hard hit, filmed for one second. */
function film(reduceMotion: boolean) {
  const cam = new ChaseCamera();
  cam.reduceMotion = reduceMotion;
  cam.resize(1280, 720);
  const k = createKartState();
  k.vz = TUNING.maxSpeed;
  k.boostPower = 1;
  let maxJitter = 0;
  let prev: number | null = null;
  for (let i = 0; i < 60; i++) {
    if (i === 10) cam.addShake(1);
    k.z += k.vz / 60;
    cam.update(k, 1 / 60, i / 60);
    // sideways movement of the camera: the kart drives straight along +Z, so any is shake
    if (prev !== null) maxJitter = Math.max(maxJitter, Math.abs(cam.camera.position.x - prev));
    prev = cam.camera.position.x;
  }
  return { fov: cam.camera.fov, maxJitter };
}

describe('reduced motion camera', () => {
  it('does not shake and barely widens the view at speed', () => {
    const full = film(false);
    const calm = film(true);
    expect(full.maxJitter).toBeGreaterThan(0.05);
    expect(calm.maxJitter).toBeLessThan(1e-9);
    // landscape base FOV is 68: full motion swings it by ~18 degrees, reduced by a quarter of that
    expect(full.fov - 68).toBeGreaterThan(12);
    expect(calm.fov - 68).toBeLessThan(5);
  });
});
