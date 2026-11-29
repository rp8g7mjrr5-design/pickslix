// Basketball PRA (points + rebounds + assists) lines, ranked by how far the model's projection sits from the line.
// A big gap either way is a discrepancy: More when the projection is above the line, Less when it's below.
// Pure: the slate is loaded in slateData.ts.
import { sideChance } from "./clv.ts";
import type { SlateRow } from "./slateData.ts";
import type { Sport, StatKey } from "./types.ts";

export interface PraEdge {
  id: string;
  sport: Sport;
  player: string;
  team: string;
  opponent: string;
  stat: StatKey;
  line: number;
  gameTime: string;
  /** The side the projection favors. */
  side: "OVER" | "UNDER";
  /** LayLock's projection for the night. */
  projection: number;
  /** projection - line: positive leans More, negative leans Less. */
  gap: number;
  /** The gap as a share of the line, so a 6-point gap on a 20.5 line ranks above one on a 45.5 line. */
  gapPct: number;
  /** The model's chance for `side`. */
  prob: number;
  /** The sportsbooks' chance for `side` at this line, and the line they deal, when they've priced it. */
  booksProb?: number;
  booksLine?: number;
  /** The line is the pick'em app's own, not a sportsbook stand-in. */
  pick6: boolean;
  confidence: "low" | "medium" | "high";
  hitRateLast10: number;
  /** One or two reasons from the model, for the card. */
  why: string[];
}

export type PraSort = "gap" | "chance";

export const BASKETBALL: Sport[] = ["NBA", "CBB"];
/** Too close to the start and there's no time to act. */
const LEAD_MS = 10 * 60_000;

const round1 = (x: number) => Math.round(x * 10) / 10;

/** Every basketball line for `stat` (PRA by default), biggest discrepancy first. */
export function praEdges(rows: SlateRow[], now = Date.now(), sort: PraSort = "gap", stat: StatKey = "PRA"): PraEdge[] {
  const out: PraEdge[] = [];
  for (const r of rows) {
    const p = r.projection;
    if (r.stat !== stat || !BASKETBALL.includes(r.sport) || p.status !== "ok" || p.injury === "out") continue;
    if (!(Date.parse(r.gameTime ?? "") - now > LEAD_MS)) continue;
    const gap = p.mean - r.line;
    const side = p.pick;
    const d = p.dispersion && p.dispersion > 0 ? p.dispersion : 1.2;
    const booksProb = p.market ? sideChance(p.market, r.line, side, d) : undefined;
    out.push({
      id: `${r.id}:${r.line}`,
      sport: r.sport,
      player: r.player,
      team: r.team,
      opponent: r.opponent,
      stat: r.stat,
      line: r.line,
      gameTime: r.gameTime!,
      side,
      projection: round1(p.mean),
      gap: round1(gap),
      gapPct: r.line > 0 ? gap / r.line : 0,
      prob: side === "OVER" ? p.pOver : p.pUnder,
      booksProb,
      booksLine: p.market?.line,
      pick6: r.pick6,
      confidence: p.confidence,
      hitRateLast10: p.hitRateLast10,
      why: p.reasons.slice(0, 2),
    });
  }
  return out.sort(sort === "chance" ? (a, b) => b.prob - a.prob : (a, b) => Math.abs(b.gapPct) - Math.abs(a.gapPct) || b.prob - a.prob);
}
