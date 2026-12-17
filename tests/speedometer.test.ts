import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The owner loves the speedometer number as it is. This locks its look:
// if it fails, ask the owner before changing the expected values (DESIGN.md).

const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const ui = readFileSync(new URL('../src/ui/ui.ts', import.meta.url), 'utf8');

const norm = (s: string): string => s.replace(/\s+/g, ' ').trim();

/** Every rule whose selector matches `test`, as "[@media ...] selector { decls }". */
function rules(test: RegExp): string[] {
  const out: string[] = [];
  const stack: string[] = [];
  let buf = '';
  for (const ch of css) {
    if (ch === '{') {
      stack.push(norm(buf));
      buf = '';
    } else if (ch === '}') {
      const sel = stack.pop() ?? '';
      if (!sel.startsWith('@') && test.test(sel)) {
        const media = stack.filter((s) => s.startsWith('@')).join(' ');
        out.push(norm(`${media} ${sel} { ${buf} }`));
      }
      buf = '';
    } else {
      buf += ch;
    }
  }
  return out;
}

function decl(selector: string, prop: string): string | undefined {
  const re = new RegExp(`(?:^|[;{]\\s*)${prop}\\s*:\\s*([^;]+)`);
  for (const r of rules(new RegExp(`^${selector.replace(/[.#]/g, '\\$&')}$`))) {
    const m = re.exec(r.slice(r.indexOf('{')));
    if (m) return norm(m[1]!);
  }
  return undefined;
}

describe('speedometer styling (ask the owner before changing)', () => {
  it('keeps every .speed rule exactly', () => {
    expect(rules(/(^|[\s,>+~])\.speed\b/)).toEqual([
      '.speed { font-size: 2.6rem; font-weight: 900; font-style: italic; line-height: 1; }',
      '.speed small { font-size: 0.4em; margin-left: 4px; font-style: normal; }',
      '@media (max-width: 600px) .speed { font-size: 2rem; }',
    ]);
  });

  it('keeps the inherited shadow, digits and font', () => {
    expect(decl('.hud-bottom', 'text-shadow')).toBe('0 3px 0 var(--ink)');
    expect(decl('#hud', 'font-variant-numeric')).toBe('tabular-nums');
    expect(decl(':root', '--ink')).toBe('#1f2a44');
    expect(decl(':root', '--font')).toBe(
      "'Nunito', 'Avenir Next', 'Segoe UI Rounded', 'SF Pro Rounded', ui-rounded, system-ui, sans-serif",
    );
  });

  it('keeps the markup and the whole-number km/h', () => {
    expect(html).toContain('<div class="speed"><span id="hud-speed">0</span><small>km/h</small></div>');
    expect(ui).toContain("set('speed', '#hud-speed', String(Math.round(d.speedKmh)));");
  });
});
