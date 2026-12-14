/**
 * Who leads a challenge. Shared by the game and /api/challenges, so the board
 * the server sends and the one the game would draw always agree. Pure: no
 * imports, no DOM.
 *
 * Winning: best single lap. A tie goes to the second-best lap, then the
 * third (no lap counts as slower than any lap), then to whoever set their
 * best lap first.
 */

export interface RankAttempt {
  /** who made it: the server uses the device hash */
  player: string;
  name: string;
  lapMs: number;
  /** ISO time it was stored */
  createdAt: string;
}

export interface BoardRow {
  player: string;
  /** the name on their latest attempt */
  name: string;
  /** every lap they set, fastest first */
  laps: number[];
  /** when they set their best lap (ISO) */
  bestAt: string;
}

/** Negative if `a` ranks above `b`. */
export function compareRows(a: BoardRow, b: BoardRow): number {
  const n = Math.max(a.laps.length, b.laps.length);
  for (let i = 0; i < n; i++) {
    const la = a.laps[i] ?? Infinity;
    const lb = b.laps[i] ?? Infinity;
    if (la !== lb) return la < lb ? -1 : 1;
  }
  if (a.bestAt !== b.bestAt) return a.bestAt < b.bestAt ? -1 : 1;
  return 0;
}

/** One row per player, best first. */
export function rankBoard(attempts: readonly RankAttempt[]): BoardRow[] {
  const byPlayer = new Map<string, RankAttempt[]>();
  for (const a of attempts) {
    const list = byPlayer.get(a.player);
    if (list) list.push(a);
    else byPlayer.set(a.player, [a]);
  }
  const rows: BoardRow[] = [];
  for (const [player, list] of byPlayer) {
    const byTime = [...list].sort((x, y) => (x.createdAt < y.createdAt ? -1 : x.createdAt > y.createdAt ? 1 : 0));
    // the earliest attempt among the fastest ones
    const best = byTime.reduce((b, a) => (a.lapMs < b.lapMs ? a : b));
    rows.push({
      player,
      name: byTime[byTime.length - 1]!.name,
      laps: list.map((a) => a.lapMs).sort((x, y) => x - y),
      bestAt: best.createdAt,
    });
  }
  return rows.sort(compareRows);
}
