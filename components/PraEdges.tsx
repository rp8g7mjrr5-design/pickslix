"use client";
// NBA PRA (points + rebounds + assists) lines ranked by the biggest gap between LayLock's projection and the line,
// over or under. Folded until opened, so the board doesn't scan PRA lines for people who never look.
import Link from "next/link";
import { useEffect, useState } from "react";
import { pct } from "@/lib/format.ts";
import type { PraEdge, PraSort } from "@/lib/praEdges.ts";
import { getProKey, proHeaders } from "@/lib/proClient.ts";
import type { SlipLeg } from "@/lib/storage.ts";
import type { Prop } from "@/lib/types.ts";

type Day = "today" | "tomorrow";

interface Data {
  day: Day;
  edges: PraEdge[];
  count: number;
  locked: boolean;
  stopped?: string;
  games?: number;
}

const OPEN_KEY = "pickslix:pra:open";

/** Same id the board gives a hand-entered line (lib/providers.ts). */
const propId = (player: string, stat: string) => `custom-${player}-${stat}`.toLowerCase().replace(/[^a-z0-9]+/g, "-");

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" });

const signed = (x: number) => `${x > 0 ? "+" : ""}${x.toFixed(1)}`;

function emptyText(d: Data): string {
  const when = d.day === "tomorrow" ? "tomorrow" : "today";
  if (d.stopped === "no games left today" || d.stopped === "no games that day") return `No NBA games left ${when}.`;
  if (d.stopped === "no Odds API key") return "PRA lines need the Odds API key set up.";
  if (d.stopped?.startsWith("saving credits")) return `LayLock is saving its odds lookups for the auto slips right now, so PRA lines load closer to tip-off.`;
  return d.day === "tomorrow" ? "Tomorrow's PRA lines aren't posted yet. They usually go up overnight." : "No PRA lines are posted yet. Pick 6 usually posts them the morning of the games.";
}

export default function PraEdges({ slip, onPick }: { slip: SlipLeg[]; onPick: (prop: Prop, side: "OVER" | "UNDER", prob: number) => void }) {
  const [open, setOpen] = useState(false);
  const [day, setDay] = useState<Day>("today");
  const [sort, setSort] = useState<PraSort>("gap");
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    try {
      if (localStorage.getItem(OPEN_KEY) === "1" || location.hash === "#pra") setOpen(true);
    } catch {
      if (location.hash === "#pra") setOpen(true);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    let live = true;
    const load = () => {
      setData(null);
      setFailed(false);
      fetch(`/api/pra?day=${day}&sort=${sort}`, { headers: proHeaders() })
        .then((r) => (r.ok ? (r.json() as Promise<Data>) : Promise.reject()))
        .then((d) => live && setData(d))
        .catch(() => live && setFailed(true));
    };
    load();
    let key = getProKey();
    const onChange = () => {
      if (getProKey() === key) return;
      key = getProKey();
      load();
    };
    window.addEventListener("pickslix:change", onChange);
    return () => {
      live = false;
      window.removeEventListener("pickslix:change", onChange);
    };
  }, [open, day, sort]);

  const toggle = () => {
    const next = !open;
    setOpen(next);
    try {
      localStorage.setItem(OPEN_KEY, next ? "1" : "0");
    } catch {}
  };

  const hidden = data ? data.count - data.edges.length : 0;

  return (
    <section className="edges pra" id="pra" aria-label="Biggest PRA edges">
      <button className="prahead" onClick={toggle} aria-expanded={open}>
        <span>
          <h2>Biggest PRA edges</h2>
          <small className="muted">NBA points + rebounds + assists, ranked by how far our projection sits from the line.</small>
        </span>
        <span className="prachev" aria-hidden>
          {open ? "−" : "+"}
        </span>
      </button>
      {open && (
        <>
          <div className="pracontrols">
            <div className="seg" role="group" aria-label="Day">
              {(["today", "tomorrow"] as Day[]).map((d) => (
                <button key={d} className={day === d ? "on" : ""} onClick={() => setDay(d)}>
                  {d === "today" ? "Today" : "Tomorrow"}
                </button>
              ))}
            </div>
            <div className="seg" role="group" aria-label="Sort">
              <button className={sort === "gap" ? "on" : ""} onClick={() => setSort("gap")}>
                Biggest gap
              </button>
              <button className={sort === "chance" ? "on" : ""} onClick={() => setSort("chance")}>
                Best chance
              </button>
            </div>
          </div>
          {!data && <p className="muted">{failed ? "Couldn't load PRA lines. Try again in a minute." : "Scanning PRA lines…"}</p>}
          {data && !data.edges.length && <p className="muted">{emptyText(data)}</p>}
          {data?.edges.map((e) => {
            const prop: Prop = { id: propId(e.player, e.stat), sport: e.sport, player: e.player, team: e.team, opponent: e.opponent, stat: e.stat, line: e.line, gameTime: e.gameTime };
            const added = slip.some((l) => l.propId === prop.id && l.side === e.side);
            const over = e.side === "OVER";
            return (
              <div key={e.id} className="edge praedge">
                <div className={`pragap ${over ? "pos" : "neg"}`} title="Projection minus the line">
                  <b>{signed(e.gap)}</b>
                  <small>{Math.round(Math.abs(e.gapPct) * 100)}%</small>
                </div>
                <div>
                  <strong>{e.player}</strong>
                  <span className="edgeline">
                    <b className={over ? "pos" : "neg"}>{over ? "More" : "Less"}</b> than {e.line} PRA · projected {e.projection}
                  </span>
                  <small>
                    model {pct(e.prob)}
                    {e.booksProb !== undefined && ` · books ${pct(e.booksProb)}`}
                    {e.booksLine !== undefined && e.booksLine !== e.line && ` (books at ${e.booksLine})`}
                    {e.hitRateLast10 > 0 && ` · cleared ${pct(e.hitRateLast10)} of last 10`}
                    {!e.pick6 && " · sportsbook line"}
                  </small>
                  <small className="muted">
                    {e.team} vs {e.opponent} · {when(e.gameTime)}
                  </small>
                </div>
                <button className={added ? "ghost small" : "small"} onClick={() => onPick(prop, e.side, e.prob)}>
                  {added ? "Added ✓" : "Add"}
                </button>
              </div>
            );
          })}
          {data?.locked && hidden > 0 && (
            <div className="softcta">
              <strong>
                {hidden} more PRA line{hidden === 1 ? "" : "s"} ranked
              </strong>
              <Link href="/pro" className="button small">
                Unlock with Pro
              </Link>
            </div>
          )}
        </>
      )}
    </section>
  );
}
