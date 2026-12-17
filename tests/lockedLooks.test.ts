import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Looks the owner wants kept as they are (DESIGN.md, "Locked looks").
// If one of these fails, ask the owner before changing it, then update the
// snapshot with `npx vitest run tests/lockedLooks.test.ts -u`.

const read = (p: string): string => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const norm = (s: string): string => s.replace(/\s+/g, ' ').trim();
const css = read('src/style.css').replace(/\/\*[\s\S]*?\*\//g, '');

interface Rule { at: string; sel: string; text: string }

/** Every CSS rule with its enclosing @media / @keyframes, flattened to one line. */
const ALL_RULES: Rule[] = (() => {
  const out: Rule[] = [];
  const stack: string[] = [];
  let buf = '';
  for (const ch of css) {
    if (ch === '{') {
      stack.push(norm(buf));
      buf = '';
    } else if (ch === '}') {
      const sel = stack.pop() ?? '';
      if (!sel.startsWith('@')) {
        const at = stack.filter((s) => s.startsWith('@')).join(' ');
        out.push({ at, sel, text: norm(`${at} ${sel} { ${buf} }`) });
      }
      buf = '';
    } else {
      buf += ch;
    }
  }
  return out;
})();

/** Rules whose selector matches `sel`, plus whole @keyframes blocks by name. */
function rules(sel: RegExp, keyframes: string[] = []): string[] {
  const frames = new RegExp(`^@keyframes (${keyframes.join('|') || '$^'})$`);
  return ALL_RULES.filter((r) => sel.test(r.sel) || r.at.split(/(?=@)/).some((a) => frames.test(a.trim()))).map((r) => r.text);
}

/** The source between two markers (start included, end excluded); fails loudly if a marker moved. */
function between(path: string, start: string, end: string): string {
  const src = read(path);
  const a = src.indexOf(start);
  const b = src.indexOf(end, a + start.length);
  if (a < 0 || b < 0) throw new Error(`${path}: marker not found (${a < 0 ? start : end}). Ask the owner before changing this look.`);
  return src.slice(a, b);
}

/** Lines of a file that contain `needle`. */
const lines = (path: string, needle: RegExp): string[] => read(path).split('\n').filter((l) => needle.test(l)).map(norm);

describe('locked looks (ask the owner before changing)', () => {
  it('countdown and GO', () => {
    expect({
      css: rules(/#callout\b/, ['callout', 'callout-fade']),
      calls: lines('src/game.ts', /callout\((String\(e\.value\)|'GO!')/),
      callout: between('src/ui/ui.ts', '  callout(text: string', '  /** A persistent warning'),
    }).toMatchSnapshot();
  });

  it('DOUBLE / TRIPLE BOOST callouts and pink / purple flames', () => {
    expect({
      css: rules(/#boost-vignette|\.touch-btn\.item(\.empty)?\[data-level|\.hud-items\[data-level|\.item\.(chain|cue)/, ['chain-pulse']),
      calls: lines('src/game.ts', /'(DOUBLE|TRIPLE) BOOST!'/),
      exhaust: lines('src/render/effects.ts', /COMBO_(PINK|PURPLE) =/),
      flames: between('src/render/kartModel.ts', '    // Boost flames', '    this.root.add(this.body);'),
      flameUpdate: between('src/render/kartModel.ts', '    // Flames', '    this.root.position.set'),
    }).toMatchSnapshot();
  });

  it('TAP! bubble', () => {
    expect({
      css: rules(/\.item-tip/, ['tip-bob']),
      words: lines('src/game.ts', /TAP!|AGAIN!/),
      setItemTip: between('src/ui/ui.ts', '  setItemTip(text', '\n  }\n'),
    }).toMatchSnapshot();
  });

  it('drift sparks, tyre lines and boost flames on the kart', () => {
    expect({
      colours: between('src/render/effects.ts', 'export const DRIFT_COLORS', '/** Boost exhaust'),
      effects: read('src/render/raceEffects.ts'),
    }).toMatchSnapshot();
  });

  it('title screen', () => {
    expect({
      css: rules(/\.logo|\.title-|\.tagline|\.mode-card|\.daily-card|\.daily-map|\.start-here|\.credit|^#title\b/, ['bob']),
      html: between('index.html', '<div id="title"', '<div id="how"').split('\n').map(norm).filter(Boolean),
    }).toMatchSnapshot();
  });

  it('track cards', () => {
    expect({
      css: rules(/\.track-card|\.setup-tracks/),
      build: between('src/ui/setupFlow.ts', "      b.className = 'track-card';", '      b.addEventListener'),
      miniMap: between('src/ui/ui.ts', 'export function miniMap', 'export const hex'),
    }).toMatchSnapshot();
  });
});
