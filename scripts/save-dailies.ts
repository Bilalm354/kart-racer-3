/**
 * Saves every daily track from launch to today (UTC) that isn't saved yet
 * into src/track/dailySaved.ts, so the generator can change without moving
 * a past board. Saved days are never rewritten. Run by the "Save daily
 * tracks" workflow each day; run it yourself before changing the generator.
 *   npx tsx scripts/save-dailies.ts [--through YYYY-MM-DD]
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { DAILY_LAUNCH, fromSaved, generateDaily, isDate, savedOf, todayUtc } from '../src/track/daily';
import { SAVED_DAILIES } from '../src/track/dailySaved';

const FILE = new URL('../src/track/dailySaved.ts', import.meta.url);
const flag = process.argv.indexOf('--through');
const through = flag > 0 ? process.argv[flag + 1]! : todayUtc();
if (!isDate(through)) throw new Error(`Not a date: ${through}`);

const saved = { ...SAVED_DAILIES };
const added: string[] = [];
for (let t = Date.parse(`${DAILY_LAUNCH}T00:00:00Z`); todayUtc(t) <= through; t += 86_400_000) {
  const date = todayUtc(t);
  if (saved[date]) continue;
  const track = generateDaily(date);
  const entry = savedOf(track);
  // the saved data must rebuild exactly the generated track
  const again = JSON.stringify(fromSaved(date, entry).def);
  if (again !== JSON.stringify(track.def)) throw new Error(`${date} does not rebuild exactly from its saved data`);
  saved[date] = entry;
  added.push(date);
}

if (!added.length) {
  console.log(`Nothing to save: every day to ${through} is saved.`);
} else {
  const src = readFileSync(FILE, 'utf8');
  const head = src.slice(0, src.indexOf('export const SAVED_DAILIES'));
  const rows = Object.keys(saved)
    .sort()
    .map((d) => `  '${d}': ${JSON.stringify(saved[d])},`);
  writeFileSync(FILE, `${head}export const SAVED_DAILIES: Record<string, SavedDaily> = {\n${rows.join('\n')}\n};\n`);
  console.log(`Saved ${added.join(', ')}.`);
}
