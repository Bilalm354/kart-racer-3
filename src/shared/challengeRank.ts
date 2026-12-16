/**
 * Who leads a challenge. Shared by the game and /api/challenges, so the board
 * the server sends and the one the game would draw always agree. Pure: no
 * imports, no DOM.
 *
 * Winning: best 3-lap total. A tie goes to whoever set that total first.
 */

export interface RankAttempt {
  /** who made it: the server uses the device hash */
  player: string;
  name: string;
  /** the run's 3-lap total */
  totalMs: number;
  /** ISO time it was stored */
  createdAt: string;
}

export interface BoardRow {
  player: string;
  /** the name on their latest attempt */
  name: string;
  /** their best total */
  totalMs: number;
  /** how many runs they've done */
  tries: number;
  /** when they set their best total (ISO) */
  bestAt: string;
}

/** Negative if `a` ranks above `b`. */
export function compareRows(a: BoardRow, b: BoardRow): number {
  if (a.totalMs !== b.totalMs) return a.totalMs < b.totalMs ? -1 : 1;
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
    const best = byTime.reduce((b, a) => (a.totalMs < b.totalMs ? a : b));
    rows.push({ player, name: byTime[byTime.length - 1]!.name, totalMs: best.totalMs, tries: list.length, bestAt: best.createdAt });
  }
  return rows.sort(compareRows);
}
