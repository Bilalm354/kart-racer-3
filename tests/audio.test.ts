import { describe, expect, it } from 'vitest';
import { effectiveSong, type Song } from '../src/audio/music';
import { isInTunnel, Sound } from '../src/audio/sound';

describe('music Final Lap lift', () => {
  const sample: Song = {
    bpm: 130,
    chords: [[48, 64, 67, 72]],
    arp: [1, 2, 3, -1],
    bass: [0, 8],
    lead: 'square',
  };

  it('keeps base tempo, key, and cutoff on normal laps', () => {
    const eff = effectiveSong(sample, false);
    expect(eff.bpm).toBe(130);
    expect(eff.semitone).toBe(0);
    expect(eff.cutoffScale).toBe(1);
  });

  it('boosts tempo by 10%, lifts by +1 semitone, and opens cutoff on the final lap', () => {
    const eff = effectiveSong(sample, true);
    expect(eff.bpm).toBeCloseTo(143, 6);
    expect(eff.semitone).toBe(1);
    expect(eff.cutoffScale).toBeCloseTo(1.15, 6);
  });
});

describe('isInTunnel', () => {
  it('detects whether track distance falls within tunnel arches', () => {
    expect(isInTunnel(500, 1000, undefined)).toBe(false);
    expect(isInTunnel(500, 0, [0.4, 0.6])).toBe(false);
    expect(isInTunnel(550, 1000, [0.52, 0.575])).toBe(true);
    expect(isInTunnel(1550, 1000, [0.52, 0.575])).toBe(true);
    expect(isInTunnel(500, 1000, [0.52, 0.575])).toBe(false);
    expect(isInTunnel(980, 1000, [0.95, 0.05])).toBe(true);
    expect(isInTunnel(20, 1000, [0.95, 0.05])).toBe(true);
    expect(isInTunnel(500, 1000, [0.95, 0.05])).toBe(false);
  });
});

describe('Sound before unlock()', () => {
  it('handles all dynamic audio calls safely with no AudioContext', () => {
    const sound = new Sound();
    expect(() => {
      sound.setTheme('jungle');
      sound.setFinalLap(true);
      sound.boost(1, 'drift');
      sound.boost(1, 'pad');
      sound.boost(2, 'item');
      sound.boost(3, 'item');
      sound.updateEngine(0.9, 1, 2, true, true, true);
      sound.setFinalLap(false);
    }).not.toThrow();
  });
});
