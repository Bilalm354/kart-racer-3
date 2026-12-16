/**
 * Who you passed and who passed you on a daily board. Pure (no DOM, no
 * storage): BoardFlow and RivalAlert keep the snapshots and ask these.
 */

export interface BoardRow {
  name: string;
  totalMs: number;
}

/** A row's identity on a board: a name can post a better time, which is a new row ahead. */
export const rowKey = (r: BoardRow) => `${r.name.toLowerCase()}|${r.totalMs}`;

const isMe = (r: BoardRow, me: BoardRow) => r.name.toLowerCase() === me.name.toLowerCase();

/** The rows ahead of you, as keys (the snapshot kept after you post or see the alert). */
export function aheadOf(top: BoardRow[], me: BoardRow): string[] {
  return top.filter((r) => !isMe(r, me) && r.totalMs < me.totalMs).map(rowKey);
}

/** The players your new time passed (slower than it, faster than your old one), closest first. */
export function passed(top: BoardRow[], me: BoardRow, prevMs: number | null): BoardRow[] {
  if (prevMs === null || prevMs <= me.totalMs) return [];
  return top.filter((r) => !isMe(r, me) && r.totalMs > me.totalMs && r.totalMs < prevMs).sort((a, b) => a.totalMs - b.totalMs);
}

/** Rows now ahead of you that weren't when you last looked, closest to you first. */
export function newlyAhead(top: BoardRow[], me: BoardRow, seen: string[]): BoardRow[] {
  const old = new Set(seen);
  return top.filter((r) => !isMe(r, me) && r.totalMs < me.totalMs && !old.has(rowKey(r))).sort((a, b) => b.totalMs - a.totalMs);
}

/** "Ada" / "Ada and Bo" / "Ada and 2 others" */
export function namesOf(rows: BoardRow[]): string {
  const [a, b] = rows;
  if (!a) return '';
  if (!b) return a.name;
  return rows.length === 2 ? `${a.name} and ${b.name}` : `${a.name} and ${rows.length - 1} others`;
}
