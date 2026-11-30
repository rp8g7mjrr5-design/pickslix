import { NextResponse } from "next/server";
import { fetchGameMarkets, parseGameMarkets } from "@/lib/books.ts";
import { fetchInjuries } from "@/lib/espn.ts";
import { HEDGE_SPORTS, scanGames, topPicks } from "@/lib/hedge.ts";
import { loadNflContext } from "@/lib/nflData.ts";
import { oddsEnabled, oddsHold } from "@/lib/odds.ts";
import { getProvider } from "@/lib/providers.ts";
import { loadRatings } from "@/lib/ratingsData.ts";
import { sampleOddsJson, sampleRatings } from "@/lib/sampleBooks.ts";
import { toSport, type Sport } from "@/lib/types.ts";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * The football moneyline hedge finder (?sport=NFL or CFB): every upcoming game's best price per side across the
 * books, whether covering both sides pays (an arb) or costs, and LayLock's chance for each side from the team
 * ratings, recent form and the injury report. Uses the same cached odds call as the sportsbook page (no new credits).
 */
export async function GET(req: Request) {
  const asked = toSport(new URL(req.url).searchParams.get("sport"));
  const sport: Sport = HEDGE_SPORTS.includes(asked) ? asked : "NFL";
  const sample = getProvider().name === "sample";
  if (!sample && !oddsEnabled()) return NextResponse.json({ enabled: false, sport, games: [], picks: [] });
  let failed = false;
  const [markets, ratings, news, nfl] = await Promise.all([
    sample
      ? { games: parseGameMarkets(sampleOddsJson(sport), sport) }
      : fetchGameMarkets(sport).catch((e) => {
          console.error(e);
          failed = true;
          return null;
        }),
    sample ? sampleRatings(sport) : loadRatings(sport).catch(() => null),
    sample ? [] : fetchInjuries(sport).catch(() => []),
    // Usage (who's a starter) is only in nflverse, so college injuries are listed but not priced.
    !sample && sport === "NFL" ? loadNflContext().catch(() => null) : null,
  ]);
  const players = nfl?.players;
  const week = players ? Math.max(0, ...Object.values(players).map((p) => p.lastWeek ?? 0)) || undefined : undefined;
  const now = Date.now();
  const games = scanGames((markets?.games ?? []).filter((g) => Date.parse(g.start) > now), { ratings, news, players, week });
  const hold = markets ? null : await oddsHold();
  const problem = hold?.reason === "credits"
    ? "Odds API credits are used up for the month, so there are no prices until they reset."
    : hold?.reason === "paused"
      ? "The Odds API turned LayLock away, so odds calls are paused for an hour."
      : failed
        ? "The odds call failed. It will try again on the next load."
        : undefined;
  return NextResponse.json({ enabled: true, sample, sport, problem, games, picks: topPicks(games), rated: Boolean(ratings), injuriesPriced: Boolean(players) });
}
