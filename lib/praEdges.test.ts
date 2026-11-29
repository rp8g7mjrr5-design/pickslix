import { test } from "node:test";
import assert from "node:assert/strict";
import { praEdges } from "./praEdges.ts";
import type { SlateRow } from "./slateData.ts";

const NOW = Date.parse("2026-11-29T16:00:00Z");
const LATER = "2026-11-29T23:30:00Z";

function row(id: string, line: number, mean: number, extra: Partial<SlateRow> = {}, proj: Partial<SlateRow["projection"]> = {}): SlateRow {
  const pOver = mean > line ? 0.6 : 0.4;
  return {
    id, sport: "NBA", player: `Player ${id}`, team: "DEN", opponent: "LAL", stat: "PRA", line, gameTime: LATER, pick6: true, recent: [],
    projection: {
      propId: id, mean, pOver, pUnder: 1 - pOver, pPush: 0, pick: pOver >= 0.5 ? "OVER" : "UNDER", pickProb: Math.max(pOver, 1 - pOver), edge: 0.1,
      confidence: "high", sampleSize: 20, hitRateLast10: 0.6, reasons: ["r1", "r2", "r3"], status: "ok", dispersion: 1.2, ...proj,
    },
    ...extra,
  } as SlateRow;
}

test("praEdges ranks PRA lines by the gap between projection and line, either way", () => {
  const rows = [
    row("small", 40.5, 42), // +1.5 on 40.5
    row("under", 30.5, 25.5), // -5 on 30.5: the biggest share
    row("over", 45.5, 50.5), // +5 on 45.5
    row("pts", 25.5, 35, { stat: "PTS" }), // not PRA
    row("nfl", 25.5, 35, { sport: "NFL" }),
    row("hurt", 30.5, 20, {}, { injury: "out" }),
    row("started", 30.5, 20, { gameTime: "2026-11-29T16:05:00Z" }),
  ];
  const out = praEdges(rows, NOW);
  assert.deepEqual(out.map((e) => e.player), ["Player under", "Player over", "Player small"]);
  assert.equal(out[0].side, "UNDER");
  assert.equal(out[0].gap, -5);
  assert.equal(out[1].side, "OVER");
  assert.equal(out[0].why.length, 2);
});

test("praEdges restates the books' price at the line and can sort by chance", () => {
  const rows = [row("a", 40.5, 46, {}, { pOver: 0.58, pUnder: 0.42, pick: "OVER", market: { line: 42.5, pOver: 0.5 } }), row("b", 30.5, 32, {}, { pOver: 0.7, pUnder: 0.3, pick: "OVER" })];
  const [a] = praEdges(rows, NOW);
  assert.equal(a.player, "Player a");
  assert.equal(a.booksLine, 42.5);
  assert.ok(a.booksProb! > 0.5);
  assert.equal(praEdges(rows, NOW, "chance")[0].player, "Player b");
});
