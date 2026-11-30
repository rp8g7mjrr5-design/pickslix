// The moneyline hedge finder for football: two people (say, two brothers) take opposite sides of one game and
// split whatever comes back. The honest math first: both sides at one book always loses that book's margin, about
// 4-5% of what's staked, whoever wins. The only way the pair is guaranteed to come out ahead is an arbitrage: the
// best price on each side, at two different books, adds up to under 100% implied. This module finds those, sizes
// the stakes so the payout is the same either way, hedges a bet already placed after the line moved, and ranks the
// sides LayLock's model is most sure of for parlay legs (probabilities, not guarantees). Pure.
import { MIN_BOOKS, decimalOdds, toAmerican, type GameBoard, type SideQuote } from "./books.ts";
import type { NflPlayer } from "./nflverse.ts";
import { normName } from "./names.ts";
import { blend, predict, sideChance, teamKey, type Prediction, type Ratings } from "./ratings.ts";
import type { NewsItem, Sport } from "./types.ts";

export const HEDGE_SPORTS: Sport[] = ["NFL", "CFB"];

/** Implied chance a price stands for, vig and all. */
export const implied = (american: number) => 1 / decimalOdds(american);

// ---------- Stake sizing ----------

export interface Split {
  /** Stake on each side, in the order of the prices given. */
  stakes: number[];
  /** What comes back (stake included) whichever side wins. */
  payout: number;
  /** Payout minus everything staked: guaranteed, positive only for an arb. */
  profit: number;
  /** Profit as a share of the total staked. */
  roi: number;
  /** The prices' implied chances added up; under 1 is an arb. */
  impliedSum: number;
}

/** Stakes on every outcome so the payout is the same whichever wins: each stake is the total times its implied share. */
export function equalPayout(total: number, prices: number[]): Split {
  const imp = prices.map(implied);
  const sum = imp.reduce((a, b) => a + b, 0);
  const stakes = imp.map((p) => (total * p) / sum);
  const payout = total / sum;
  return { stakes, payout, profit: payout - total, roi: 1 / sum - 1, impliedSum: sum };
}

export interface BrotherSplit extends Split {
  /** What each person puts in, by their share of the winnings. */
  chipIn: [number, number];
  /** What each person gets back from the pot, whichever side wins. */
  takeHome: [number, number];
  /**
   * Person A bets side 1, person B side 2. The stakes rarely match what each chipped in, so the one betting less
   * hands the other this much before they bet (positive: A pays B; negative: B pays A).
   */
  transfer: number;
}

/**
 * Two people, one bankroll: A takes side 1 at its best book, B takes side 2 at its best book, stakes sized so the
 * pot is the same either way, and the pot is split by `shareA` (half by default).
 */
export function brotherSplit(total: number, priceA: number, priceB: number, shareA = 0.5): BrotherSplit {
  const s = equalPayout(total, [priceA, priceB]);
  const a = Math.min(Math.max(shareA, 0), 1);
  const chipIn: [number, number] = [total * a, total * (1 - a)];
  return { ...s, chipIn, takeHome: [s.payout * a, s.payout * (1 - a)], transfer: s.stakes[1] - chipIn[1] };
}

/** Hedge a bet already placed: how much on the other side, at today's price, pays the same whichever side wins. */
export function hedgeBet(stake: number, price: number, hedgePrice: number) {
  const payout = stake * decimalOdds(price);
  const hedge = payout / decimalOdds(hedgePrice);
  const profit = payout - stake - hedge;
  return { hedge, payout, profit, total: stake + hedge };
}

// ---------- Injuries ----------

export interface InjuryHit {
  player: string;
  pos: string;
  status: "out" | "doubtful" | "questionable";
  /** Points off the team's expected score, after the chance they sit. */
  points: number;
  headline: string;
}

/** Points a team scores without a regular at each spot (NFL; a starting QB is by far the biggest). */
const POS_POINTS: Record<string, number> = { QB: 5.5, RB: 0.8, FB: 0, WR: 1, TE: 0.6 };
const SIT_CHANCE = { out: 1, doubtful: 0.75, questionable: 0.3 };
/** A team's injury hit, at most: past this the market (and the depth chart) already know. */
const MAX_HIT = 8;

/**
 * What the injury report costs a team's expected score, from nflverse usage: only players who were regulars
 * (most of the snaps, played in the last two weeks) count, since anyone hurt longer is already out of the ratings.
 */
export function injuryHits(team: string, news: NewsItem[], players: Record<string, NflPlayer> | undefined, week: number | undefined): InjuryHit[] {
  if (!players) return [];
  const hits: InjuryHit[] = [];
  for (const n of news) {
    if (n.team !== team || (n.kind !== "player_out" && n.kind !== "player_questionable")) continue;
    const p = players[normName(n.player)];
    if (!p || p.team !== team) continue;
    const recent = week === undefined || (p.lastWeek ?? 0) >= week - 1;
    const regular = (p.snapRecent ?? 0) >= (p.pos === "QB" ? 0.6 : 0.55);
    // A QB counts only as the starter, one with high snaps; the backup is nobody's injury hit.
    if (!recent || !regular) continue;
    const status = n.kind === "player_out" ? "out" : /doubtful/i.test(n.headline) ? "doubtful" : "questionable";
    const usage = p.pos === "QB" ? 1 : Math.min(1.5, Math.max(0.5, ((p.tgtRecent ?? 0) + (p.carryRecent ?? 0)) / 0.25));
    const points = (POS_POINTS[p.pos] ?? 0) * usage * SIT_CHANCE[status];
    if (points < 0.2) continue;
    hits.push({ player: n.player, pos: p.pos, status, points: Math.round(points * 10) / 10, headline: n.headline });
  }
  return hits.sort((a, b) => b.points - a.points);
}

export const hitTotal = (hits: InjuryHit[]) => Math.min(MAX_HIT, hits.reduce((a, h) => a + h.points, 0));

// ---------- The scanner ----------

export interface HedgeSide {
  name: string;
  /** No-vig consensus chance. */
  fair: number;
  /** LayLock's chance: the fair one moved toward the model (with the injury report), when the model rates both. */
  chance: number;
  /** The model on its own, injuries in. */
  model?: number;
  best: { book: string; price: number };
  /** Expected profit per $1 at the best price, on LayLock's chance. */
  ev: number;
  form?: string;
  formMargin?: number;
  injuries: InjuryHit[];
  /** Other headlines from the injury report, for reading. */
  news: string[];
}

export interface HedgeGame {
  id: string;
  sport: Sport;
  home: string;
  away: string;
  start: string;
  /** Away first, home second, like the board. */
  sides: [HedgeSide, HedgeSide];
  books: number;
  quotes: { book: string; prices: number[] }[];
  /** The two best prices' implied chances added up. Under 1: an arb. */
  impliedSum: number;
  /** Guaranteed return on the total staked at the best two prices (negative is the cost of covering both sides). */
  coverRoi: number;
  arb: boolean;
  /** Both best prices come from one book, so taking both sides there just pays its margin. */
  sameBook: boolean;
  /** A game the market sees as close to a coin flip (favorite under 60%). */
  close: boolean;
  projected?: { home: number; away: number };
}

/** Coin-flip games: neither side over this fair chance. */
export const CLOSE_GAME = 0.6;

export interface HedgeContext {
  ratings: Ratings | null;
  news: NewsItem[];
  players?: Record<string, NflPlayer>;
  week?: number;
}

/** Each football game's moneyline: best price per side across books, whether covering both pays, and LayLock's read. */
export function scanGames(games: GameBoard[], ctx: HedgeContext): HedgeGame[] {
  const out: HedgeGame[] = [];
  for (const g of games) {
    const m = g.markets.find((x) => x.key === "h2h");
    if (!m || m.sides.length !== 2) continue;
    const away = m.sides.find((s) => s.name !== g.home) ?? m.sides[0];
    const home = m.sides.find((s) => s.name === g.home) ?? m.sides[1];
    const quotes = (m.quotes ?? []).map((q) => {
      const ai = m.sides.indexOf(away);
      const hi = m.sides.indexOf(home);
      return { book: q.book, prices: [q.prices[ai], q.prices[hi]] };
    });

    const r = ctx.ratings;
    const hk = r ? teamKey(r, g.home) : undefined;
    const ak = r ? teamKey(r, g.away) : undefined;
    const hHits = hk ? injuryHits(hk, ctx.news, ctx.players, ctx.week) : [];
    const aHits = ak ? injuryHits(ak, ctx.news, ctx.players, ctx.week) : [];
    let p: Prediction | undefined = r ? predict(r, g.home, g.away) : undefined;
    if (p) p = { ...p, home: Math.max(0.1, p.home - hitTotal(hHits)), away: Math.max(0.1, p.away - hitTotal(aHits)) };
    const modelHome = p ? sideChance(g.sport, p, "h2h", "home") : undefined;

    const side = (s: SideQuote, isHome: boolean, key: string | undefined, hits: InjuryHit[]): HedgeSide => {
      const model = modelHome === undefined || !Number.isFinite(modelHome) ? undefined : isHome ? modelHome : 1 - modelHome;
      const chance = model === undefined || !p ? s.fair : blend(g.sport, s.fair, model, p.games);
      const t = key && r ? r.teams[key] : undefined;
      const named = new Set(hits.map((h) => h.player));
      const news = key ? ctx.news
            .filter((n) => n.team === key && !named.has(n.player) && n.kind === "player_out")
            .sort((a, b) => b.date.localeCompare(a.date))
            .slice(0, 3).map((n) => n.headline) : [];
      return {
        name: s.name,
        fair: s.fair,
        chance,
        model,
        best: s.best,
        ev: chance * decimalOdds(s.best.price) - 1,
        form: t?.form,
        formMargin: t?.formMargin,
        injuries: hits,
        news,
      };
    };
    const sides: [HedgeSide, HedgeSide] = [side(away, false, ak, aHits), side(home, true, hk, hHits)];
    const cover = equalPayout(100, [sides[0].best.price, sides[1].best.price]);
    out.push({
      id: g.id,
      sport: g.sport,
      home: g.home,
      away: g.away,
      start: g.start,
      sides,
      books: m.books,
      quotes,
      impliedSum: cover.impliedSum,
      coverRoi: cover.roi,
      arb: cover.impliedSum < 1 && sides[0].best.book !== sides[1].best.book,
      sameBook: sides[0].best.book === sides[1].best.book,
      close: Math.max(away.fair, home.fair) < CLOSE_GAME,
      projected: p ? { home: p.home, away: p.away } : undefined,
    });
  }
  // Arbs first, then the cheapest games to cover.
  return out.sort((a, b) => Number(b.arb) - Number(a.arb) || a.impliedSum - b.impliedSum);
}

// ---------- Parlay legs ----------

export interface LockPick {
  game: string;
  matchup: string;
  start: string;
  team: string;
  chance: number;
  fair: number;
  model?: number;
  price: number;
  book: string;
  ev: number;
  /** The fair price for that chance, to compare with the book's. */
  fairPrice: number;
}

/**
 * The moneyline sides LayLock gives the best chance to win, one per game, from games with enough books for the
 * price to mean something. A favorite at 80% still loses one game in five; a four-leg parlay of them lands about
 * 40% of the time.
 */
export function topPicks(games: HedgeGame[], n = 6, minChance = 0.6): LockPick[] {
  return games
    .filter((g) => g.books >= MIN_BOOKS)
    .map((g) => {
      const s = g.sides[0].chance >= g.sides[1].chance ? g.sides[0] : g.sides[1];
      return {
        game: g.id,
        matchup: `${g.away} @ ${g.home}`,
        start: g.start,
        team: s.name,
        chance: s.chance,
        fair: s.fair,
        model: s.model,
        price: s.best.price,
        book: s.best.book,
        ev: s.ev,
        fairPrice: toAmerican(s.chance),
      };
    })
    .filter((p) => p.chance >= minChance)
    .sort((a, b) => b.chance - a.chance)
    .slice(0, n);
}

/** Chance every leg wins (treated as unrelated games) and what the prices parlay to. */
export function parlayOf(picks: { chance: number; price: number }[]) {
  const chance = picks.reduce((a, p) => a * p.chance, 1);
  const decimal = picks.reduce((a, p) => a * decimalOdds(p.price), 1);
  return { chance, decimal, price: Math.round(decimal >= 2 ? (decimal - 1) * 100 : -100 / (decimal - 1)), ev: chance * decimal - 1 };
}
