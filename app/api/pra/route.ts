import { NextResponse } from "next/server";
import { checkPass, proRequired } from "@/lib/pro.ts";
import { praEdges, type PraSort } from "@/lib/praEdges.ts";
import { praSlate } from "@/lib/slateData.ts";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Free taste once Pro is set up: the top few, and a count of the rest. */
const FREE_ROWS = 3;

/**
 * NBA PRA lines ranked by the gap between LayLock's projection and the line, with the side it favors.
 * ?day=tomorrow for tomorrow's lines posted so far; ?sort=chance ranks by the model's chance instead.
 */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const day = q.get("day") === "tomorrow" ? "tomorrow" : "today";
  const sort: PraSort = q.get("sort") === "chance" ? "chance" : "gap";
  const slate = await praSlate(day).catch(() => null);
  const edges = slate ? praEdges(slate.rows, Date.now(), sort) : [];
  const locked = proRequired() && !(await checkPass(req.headers.get("x-pro-key")));
  return NextResponse.json({
    day,
    sort,
    date: slate?.date,
    at: slate?.at,
    edges: locked ? edges.slice(0, FREE_ROWS) : edges.slice(0, 40),
    count: edges.length,
    locked,
    stopped: slate?.report?.stopped ?? slate?.report?.error,
    games: slate?.report?.games,
  });
}
