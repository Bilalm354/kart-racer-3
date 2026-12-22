import { describe, expect, it } from 'vitest';
import { shareText } from '../src/ui/dailyFlow';
import { challengeText } from '../src/ui/challengeFlow';
import { todayUtc } from '../src/track/daily';
import { rampageShareText } from '../src/ui/boardFlow';

describe('share messages dare a friend to beat the time', () => {
  it('daily: today, with the place', () => {
    expect(shareText(todayUtc(), 28900, 1)).toBe("I did today's Kart Racer track in 0:28.900 (#1). Think you can beat it? 🏁");
  });
  it('daily: an older day, no place', () => {
    expect(shareText('2026-12-01', 41235, null)).toBe('I did the 1 Dec Kart Racer daily in 0:41.235. Think you can beat it? 🏁');
  });
  it('challenge: you lead, someone else leads, nobody yet', () => {
    const leader = { name: 'Ada', totalMs: 91204 };
    expect(challengeText('Meadow Loop', leader, true)).toMatch(/^I did 3 laps of Meadow Loop in .*Think you can beat it\?/);
    expect(challengeText('Meadow Loop', leader, false)).toMatch(/^Ada did 3 laps of Meadow Loop in /);
    expect(challengeText('Meadow Loop', null, false)).toMatch(/^Race me on Meadow Loop/);
  });
});

describe('Rampage share message', () => {
  it('counts the karts wrecked', () => {
    expect(rampageShareText(23, 47, 'Scrapyard')).toBe('I wrecked 23 karts in 47 s at the Scrapyard. Think you can beat it? 🏁');
    expect(rampageShareText(1, 31, 'Scrapyard')).toBe('I wrecked 1 kart in 31 s at the Scrapyard. Think you can beat it? 🏁');
  });
});
