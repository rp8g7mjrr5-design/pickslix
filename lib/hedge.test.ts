import { test } from "node:test";
import assert from "node:assert/strict";
import { parseGameMarkets } from "./books.ts";
import { brotherSplit, equalPayout, hedgeBet, injuryHits, parlayOf, scanGames, topPicks } from "./hedge.ts";
import { sampleOddsJson, sampleRatings } from "./sampleBooks.ts";
import type { NewsItem } from "./types.ts";

const near = (a: number, b: number, eps = 0.01) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);

const game = (books: [string, number, number][]) => [
  {
    id: "g1",
    commence_time: "2026-12-07T18:00:00Z",
    home_team: "Green Bay Packers",
    away_team: "Detroit Lions",
    bookmakers: books.map(([key, home, away]) => ({
      key,
      markets: [{ key: "h2h", outcomes: [{ name: "Green Bay Packers", price: home }, { name: "Detroit Lions", price: away }] }],
    })),
  },
];

test("both sides at one book lose its margin whoever wins", () => {
  const s = equalPayout(200, [-110, -110]);
  near(s.stakes[0], 100);
  near(s.payout, 190.91);
  assert.ok(s.profit < 0);
  near(s.roi, -0.0455, 0.001);
});

test("best prices at two books under 100% implied is an arb with an equal payout", () => {
  const s = equalPayout(100, [115, 105]);
  assert.ok(s.impliedSum < 1);
  near(s.stakes[0] * 2.15, s.payout);
  near(s.stakes[1] * 2.05, s.payout);
  assert.ok(s.profit > 0);
});

test("brother split: stakes, take-home and the transfer that evens what each put in", () => {
  const r = brotherSplit(200, 115, 105);
  near(r.stakes[0] + r.stakes[1], 200);
  near(r.takeHome[0], r.payout / 2);
  // B bets more than the $100 they put in, so A sends the difference.
  near(r.transfer, r.stakes[1] - 100);
  const lop = brotherSplit(200, 115, 105, 0.7);
  near(lop.chipIn[0], 140);
  near(lop.takeHome[0], lop.payout * 0.7);
});

test("hedging a bet after the line moves locks the same payout either way", () => {
  const h = hedgeBet(50, 200, -150);
  near(h.payout, 150);
  near(h.hedge * (1 + 100 / 150), 150);
  assert.ok(h.profit > 0);
});

test("scanner finds the best price per side across books and flags a cross-book arb", () => {
  const games = parseGameMarkets(game([["draftkings", -105, -115], ["fanduel", -120, 112], ["betmgm", -110, -110]]), "NFL");
  assert.ok(games[0].markets[0].quotes?.length === 3);
  const [g] = scanGames(games, { ratings: null, news: [] });
  assert.equal(g.sides[0].name, "Detroit Lions");
  assert.equal(g.sides[0].best.price, 112);
  assert.equal(g.sides[0].best.book, "FanDuel");
  assert.equal(g.sides[1].best.price, -105);
  assert.equal(g.sides[1].best.book, "DraftKings");
  assert.ok(g.arb && g.coverRoi > 0);
  assert.ok(g.close);
  // Quotes line up with the sides (away first).
  assert.deepEqual(g.quotes.find((q) => q.book === "FanDuel")?.prices, [112, -120]);
});

test("no arb when one book has both best prices", () => {
  const [g] = scanGames(parseGameMarkets(game([["draftkings", -110, -110], ["fanduel", -115, -115], ["betmgm", -120, -105]]), "NFL"), { ratings: null, news: [] });
  assert.ok(!g.arb);
  assert.ok(g.coverRoi < 0);
});

test("injured regulars cost points; backups and long-term absences don't", () => {
  const news: NewsItem[] = [
    { id: "1", date: "2026-11-28", player: "Jordan Love", team: "GB", kind: "player_out", headline: "Jordan Love (Knee) out" },
    { id: "2", date: "2026-11-28", player: "Malik Willis", team: "GB", kind: "player_out", headline: "Malik Willis out" },
    { id: "3", date: "2026-11-28", player: "Josh Jacobs", team: "GB", kind: "player_questionable", headline: "Josh Jacobs (Ankle) questionable" },
    { id: "4", date: "2026-10-01", player: "Christian Watson", team: "GB", kind: "player_out", headline: "Christian Watson out" },
  ];
  const players = {
    "jordan love": { team: "GB", pos: "QB", games: 12, snapRecent: 1, lastWeek: 13 },
    "malik willis": { team: "GB", pos: "QB", games: 3, snapRecent: 0.05, lastWeek: 13 },
    "josh jacobs": { team: "GB", pos: "RB", games: 12, snapRecent: 0.7, carryRecent: 0.65, tgtRecent: 0.08, lastWeek: 13 },
    "christian watson": { team: "GB", pos: "WR", games: 4, snapRecent: 0.8, tgtRecent: 0.2, lastWeek: 5 },
  };
  const hits = injuryHits("GB", news, players, 13);
  assert.deepEqual(hits.map((h) => h.player), ["Jordan Love", "Josh Jacobs"]);
  near(hits[0].points, 5.5);
  assert.equal(hits[1].status, "questionable");
});

test("a starting QB out moves LayLock's chance away from that team", () => {
  const ratings = sampleRatings("NFL")!;
  const games = parseGameMarkets(sampleOddsJson("NFL"), "NFL");
  const base = scanGames(games, { ratings, news: [] });
  const kc = base.find((g) => g.home === "Kansas City Chiefs")!;
  const key = Object.keys(ratings.teams).find((k) => ratings.teams[k].name === "Chiefs")!;
  const hurt = scanGames(games, {
    ratings,
    news: [{ id: "x", date: "2026-11-28", player: "Patrick Mahomes", team: key, kind: "player_out", headline: "Patrick Mahomes out" }],
    players: { "patrick mahomes": { team: key, pos: "QB", games: 12, snapRecent: 1, lastWeek: 13 } },
    week: 13,
  }).find((g) => g.home === "Kansas City Chiefs")!;
  assert.ok(hurt.sides[1].model! < kc.sides[1].model! - 0.1);
  assert.ok(hurt.sides[1].chance < kc.sides[1].chance);
  assert.equal(hurt.sides[1].injuries[0].player, "Patrick Mahomes");
});

test("surest picks are one side per game, most likely first, and the parlay multiplies out", () => {
  const ratings = sampleRatings("NFL");
  const games = scanGames(parseGameMarkets(sampleOddsJson("NFL"), "NFL"), { ratings, news: [] });
  const picks = topPicks(games);
  assert.ok(picks.length >= 2);
  assert.equal(new Set(picks.map((p) => p.game)).size, picks.length);
  for (let i = 1; i < picks.length; i++) assert.ok(picks[i - 1].chance >= picks[i].chance);
  assert.ok(picks.every((p) => p.chance >= 0.6));
  const par = parlayOf([{ chance: 0.8, price: -300 }, { chance: 0.7, price: -200 }]);
  near(par.chance, 0.56);
  near(par.decimal, (4 / 3) * 1.5);
  assert.equal(par.price, 100);
});
