"use client";
// The football moneyline hedge finder: two people take opposite sides of a close game and split what comes back.
// Shows, per game, the best price on each side across the books and whether covering both sides pays (an arb) or
// costs (the usual case), sizes each person's stake so the pot is the same whoever wins, hedges a bet already placed,
// and lists the moneylines LayLock is surest of for parlay legs.
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { fmtAmerican } from "@/lib/books.ts";
import { pct } from "@/lib/format.ts";
import { HEDGE_SPORTS, brotherSplit, hedgeBet, parlayOf, type HedgeGame, type HedgeSide, type LockPick } from "@/lib/hedge.ts";
import type { Sport } from "@/lib/types.ts";

interface Data {
  enabled: boolean;
  sample?: boolean;
  sport: Sport;
  problem?: string;
  games: HedgeGame[];
  picks: LockPick[];
  rated?: boolean;
  injuriesPriced?: boolean;
}

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" });
const short = (team: string) => team.split(" ").slice(-1)[0];
const money = (x: number) => `${x < 0 ? "−" : ""}$${Math.abs(x).toFixed(2)}`;
const signed = (x: number) => `${x >= 0 ? "+" : "−"}${Math.abs(x * 100).toFixed(1)}%`;
const parsePrice = (v: string) => {
  const n = Number(v.replace(/[+\s]/g, ""));
  return Number.isFinite(n) && Math.abs(n) >= 100 ? n : undefined;
};
const VALUE_EV = 0.02;

function load<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
}
function save(key: string, v: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {}
}

export default function Hedge() {
  const [sport, setSport] = useState<Sport>("NFL");
  const [data, setData] = useState<Data | null>(null);
  const [pickedId, setPickedId] = useState<string>();
  const [openBooks, setOpenBooks] = useState<string>();
  const [onlyClose, setOnlyClose] = useState(false);

  useEffect(() => {
    let live = true;
    setData(null);
    setPickedId(undefined);
    fetch(`/api/hedge?sport=${sport}`)
      .then((r) => r.json() as Promise<Data>)
      .then((d) => live && setData(d))
      .catch(() => live && setData({ enabled: true, sport, problem: "Couldn't reach LayLock's server. Check your connection and reload.", games: [], picks: [] }));
    return () => {
      live = false;
    };
  }, [sport]);

  const games = useMemo(() => (data?.games ?? []).filter((g) => !onlyClose || g.close || g.arb), [data, onlyClose]);
  const arbs = (data?.games ?? []).filter((g) => g.arb);
  const picked = data?.games.find((g) => g.id === pickedId) ?? arbs[0] ?? data?.games.find((g) => g.close) ?? data?.games[0];

  return (
    <div className="sbpage hedgepage">
      <div className="hero">
        <div>
          <h1>Hedge finder</h1>
          <p className="muted">Split a football moneyline with a friend: one of you on each side, the pot shared whoever wins.</p>
        </div>
      </div>

      <section className="hedgetruth">
        <strong>The honest math</strong>
        <p>
          Betting both sides at the same book loses that book&apos;s margin every time, usually 4 to 5% of what you put in, whoever wins. You only
          come out ahead for sure when two <em>different</em> books disagree enough that the best price on each side adds up to under 100%. That&apos;s
          an arb, and it&apos;s rare and gone fast. Everything else here is a probability, not a lock.
        </p>
      </section>

      <div className="hedgebar">
        <div className="seg" role="group" aria-label="Sport">
          {HEDGE_SPORTS.map((s) => (
            <button key={s} className={sport === s ? "on" : ""} onClick={() => setSport(s)} aria-pressed={sport === s}>
              {s === "CFB" ? "College" : s}
            </button>
          ))}
        </div>
        <label className="hedgetoggle">
          <input type="checkbox" checked={onlyClose} onChange={(e) => setOnlyClose(e.target.checked)} /> Close games only
        </label>
      </div>

      {!data ? (
        <p className="muted">Loading odds…</p>
      ) : !data.enabled ? (
        <section className="sbempty">
          <strong>The hedge finder needs an Odds API key</strong>
          <p className="muted">
            Add <code>ODDS_API_KEY</code> to turn it on. It uses the same cached moneyline call as the sportsbook page, so it costs no extra credits.{" "}
            <Link href="/setup">Setup check</Link>
          </p>
        </section>
      ) : (
        <>
          {data.sample && <p className="fine">Demo odds. With live data and an Odds API key the prices come from the books.</p>}
          {data.problem && <p className="note">{data.problem}</p>}

          {picked && <Splitter key={picked.id} game={picked} />}

          {data.games.length > 0 && <HedgeOne games={data.games} />}

          <section className="sbgames">
            <h2>{sport === "CFB" ? "College" : "NFL"} moneylines</h2>
            <small className="muted">
              {arbs.length
                ? `${arbs.length} game${arbs.length === 1 ? "" : "s"} where covering both sides pays no matter who wins. Prices move fast; check both books before betting.`
                : "No arbs right now: covering both sides of any game costs a little. The cheapest games to cover are first."}
            </small>
            {!games.length && <p className="muted">No {sport} games priced right now.</p>}
            {games.map((g) => (
              <GameCard
                key={g.id}
                g={g}
                on={picked?.id === g.id}
                onSplit={() => {
                  setPickedId(g.id);
                  document.querySelector(".hedgesplit")?.scrollIntoView({ behavior: "smooth", block: "start" });
                }}
                booksOpen={openBooks === g.id}
                onBooks={() => setOpenBooks(openBooks === g.id ? undefined : g.id)}
              />
            ))}
          </section>

          <Picks picks={data.picks} />

          <p className="fine">
            LayLock&apos;s chance starts from the books&apos; prices with the margin taken out (Pinnacle and BetOnline counting double), then moves part of
            the way toward its team model: ratings fitted to this season&apos;s scores with recent games weighted more
            {data.injuriesPriced ? ", minus points for regulars on the injury report (a starting QB out is worth about 5.5)" : ""}. The books know more
            than any ratings model, so the model only nudges their price.
            {sport === "CFB" && " College injury reports are listed but not priced in, since there's no snap data to tell starters from backups."} Not
            every book is legal in every state, and books can limit accounts that arb them. 21+. Bet what you can afford to lose.
          </p>
        </>
      )}
    </div>
  );
}

function SideLine({ s, fav }: { s: HedgeSide; fav: boolean }) {
  const value = s.ev >= VALUE_EV;
  return (
    <div className={`hedgeside ${value ? "hedgevalue" : ""}`}>
      <div className="hedgesidetop">
        <strong>{s.name}</strong>
        <span className="hedgeprice">
          {fmtAmerican(s.best.price)} <small>{s.best.book}</small>
        </span>
      </div>
      <div className="hedgebarline" aria-hidden>
        <i style={{ width: `${Math.round(s.chance * 100)}%` }} className={fav ? "fav" : ""} />
      </div>
      <small>
        LayLock <b>{pct(s.chance)}</b> · books {pct(s.fair)}
        {s.model !== undefined && ` · model ${pct(s.model)}`}
        {value && <b className="pos"> · value {signed(s.ev)}</b>}
      </small>
      {s.form && (
        <small>
          Last {s.form.length}: <span className="hedgeform">{s.form.split("").map((c, i) => <b key={i} className={c === "W" ? "pos" : c === "L" ? "neg" : ""}>{c}</b>)}</span>
          {s.formMargin !== undefined && ` (${s.formMargin >= 0 ? "+" : ""}${s.formMargin} a game)`}
        </small>
      )}
      {s.injuries.map((h) => (
        <small key={h.player} className="hedgeinj">
          {h.pos} {h.player} {h.status} · −{h.points} pts
        </small>
      ))}
      {s.news.slice(0, s.injuries.length ? 1 : 2).map((n) => (
        <small key={n} className="hedgenews">
          {n.length > 120 ? `${n.slice(0, 117)}…` : n}
        </small>
      ))}
    </div>
  );
}

function GameCard({ g, on, onSplit, booksOpen, onBooks }: { g: HedgeGame; on: boolean; onSplit: () => void; booksOpen: boolean; onBooks: () => void }) {
  const fav = g.sides[0].chance >= g.sides[1].chance ? 0 : 1;
  return (
    <div className={`sbgame hedgegame ${g.arb ? "arb" : ""} ${on ? "on" : ""}`}>
      <div className="sbgamehead">
        <strong>
          {g.away} <span className="muted">@</span> {g.home}
        </strong>
        <small>
          {g.projected && `LayLock: ${short(g.away)} ${Math.round(g.projected.away)}, ${short(g.home)} ${Math.round(g.projected.home)} · `}
          {when(g.start)}
        </small>
      </div>
      <div className="edgetags">
        {g.arb ? <span className="edgetag free">Arb {signed(g.coverRoi)} guaranteed</span> : <span className="edgetag hedgecost">Covering both {signed(g.coverRoi)}</span>}
        {g.close && <span className="edgetag soft">Close game</span>}
        {g.sameBook && <span className="edgetag ripple">Best prices at one book</span>}
      </div>
      <div className="hedgesides">
        <SideLine s={g.sides[0]} fav={fav === 0} />
        <SideLine s={g.sides[1]} fav={fav === 1} />
      </div>
      <div className="hedgeactions">
        <button className={on ? "small" : "ghost small"} onClick={onSplit}>
          {on ? "In the split calculator ✓" : "Split this game"}
        </button>
        {g.quotes.length > 0 && (
          <button className="ghost small" onClick={onBooks} aria-expanded={booksOpen}>
            {booksOpen ? "Hide books" : `All ${g.quotes.length} books`}
          </button>
        )}
      </div>
      {booksOpen && (
        <table className="hedgebooks">
          <thead>
            <tr>
              <th>Book</th>
              <th>{short(g.away)}</th>
              <th>{short(g.home)}</th>
              <th>Margin</th>
            </tr>
          </thead>
          <tbody>
            {g.quotes.map((q) => {
              const hold = q.prices.reduce((a, p) => a + 1 / (p > 0 ? 1 + p / 100 : 1 + 100 / -p), 0) - 1;
              return (
                <tr key={q.book}>
                  <td>{q.book}</td>
                  {q.prices.map((p, i) => (
                    <td key={i} className={p === g.sides[i].best.price ? "pos" : ""}>
                      {fmtAmerican(p)}
                    </td>
                  ))}
                  <td className="muted">{(hold * 100).toFixed(1)}%</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}

/** Two people, one game: stake sizes for an equal pot either way, and who owes whom before betting. */
function Splitter({ game }: { game: HedgeGame }) {
  const [names, setNames] = useState<[string, string]>(["Me", "My brother"]);
  const [total, setTotal] = useState("200");
  const [share, setShare] = useState("50");
  const [swap, setSwap] = useState(false);
  const [prices, setPrices] = useState<[string, string]>(["", ""]);
  useEffect(() => setNames(load("pickslix.hedge.names", ["Me", "My brother"])), []);
  const setName = (i: 0 | 1, v: string) => {
    const next: [string, string] = i === 0 ? [v, names[1]] : [names[0], v];
    setNames(next);
    save("pickslix.hedge.names", next);
  };
  // Person A takes side `a`; swapping puts A on the other team.
  const a = swap ? 1 : 0;
  const b = 1 - a;
  const sideA = game.sides[a];
  const sideB = game.sides[b];
  const pA = parsePrice(prices[0]) ?? sideA.best.price;
  const pB = parsePrice(prices[1]) ?? sideB.best.price;
  const bank = Math.max(0, Number(total) || 0);
  const r = brotherSplit(bank, pA, pB, (Number(share) || 0) / 100);
  const pays = r.profit >= 0;
  const [nA, nB] = [names[0] || "Person A", names[1] || "Person B"];
  return (
    <section className="sbparlay hedgesplit">
      <div className="sliphead">
        <h2>Split calculator</h2>
        <span className="count">
          {short(game.away)} @ {short(game.home)}
        </span>
      </div>
      <div className="inputs">
        <label>
          Name
          <input value={names[0]} onChange={(e) => setName(0, e.target.value)} />
        </label>
        <label>
          Name
          <input value={names[1]} onChange={(e) => setName(1, e.target.value)} />
        </label>
      </div>
      <div className="inputs">
        <label>
          Total between you $
          <input type="number" inputMode="decimal" min={0} value={total} onChange={(e) => setTotal(e.target.value)} />
        </label>
        <label>
          Pot share for {nA} %
          <input type="number" inputMode="numeric" min={0} max={100} value={share} onChange={(e) => setShare(e.target.value)} />
        </label>
      </div>
      <div className="inputs">
        <label>
          {nA} bets {short(sideA.name)} at
          <input inputMode="numeric" placeholder={fmtAmerican(sideA.best.price)} value={prices[0]} onChange={(e) => setPrices([e.target.value, prices[1]])} />
          <small>
            best: {sideA.best.book} · wins {pct(sideA.chance)}
          </small>
        </label>
        <label>
          {nB} bets {short(sideB.name)} at
          <input inputMode="numeric" placeholder={fmtAmerican(sideB.best.price)} value={prices[1]} onChange={(e) => setPrices([prices[0], e.target.value])} />
          <small>
            best: {sideB.best.book} · wins {pct(sideB.chance)}
          </small>
        </label>
      </div>
      <button
        className="ghost small hedgeswap"
        onClick={() => {
          setSwap(!swap);
          setPrices([prices[1], prices[0]]);
        }}
      >
        Swap teams
      </button>

      <div className="hedgeplan">
        <div>
          <span className="muted">{nA}</span>
          <strong>{money(r.stakes[0])}</strong>
          <small>
            on {sideA.name} {fmtAmerican(pA)}
            {!prices[0] && ` at ${sideA.best.book}`}
          </small>
        </div>
        <div>
          <span className="muted">{nB}</span>
          <strong>{money(r.stakes[1])}</strong>
          <small>
            on {sideB.name} {fmtAmerican(pB)}
            {!prices[1] && ` at ${sideB.best.book}`}
          </small>
        </div>
      </div>
      <div className="stat big">
        <span>Pot whoever wins</span>
        <strong>{money(r.payout)}</strong>
      </div>
      <div className="stat">
        <span>
          Each takes home ({nA} / {nB})
        </span>
        <strong>
          {money(r.takeHome[0])} / {money(r.takeHome[1])}
        </strong>
      </div>
      <p className={`verdict ${pays ? "good" : "bad"}`}>
        {pays
          ? `✓ Arb: ${money(r.profit)} guaranteed between you (${signed(r.roi)}), whoever wins, if both bets go in at these prices.`
          : `✗ Covering both sides costs ${money(-r.profit)} (${signed(r.roi)}) whoever wins. That's the books' margin; no split of the same game avoids it.`}
      </p>
      {Math.abs(r.transfer) >= 0.01 && (
        <p className="note">
          Before you bet, {r.transfer > 0 ? nA : nB} sends {r.transfer > 0 ? nB : nA} {money(Math.abs(r.transfer))}, so each of you has put in your share (
          {money(r.chipIn[0])} and {money(r.chipIn[1])}).
        </p>
      )}
      {!pays && (
        <p className="fine">
          If you&apos;d rather take a side than pay to cover both, LayLock has {sideA.chance >= sideB.chance ? sideA.name : sideB.name} winning{" "}
          {pct(Math.max(sideA.chance, sideB.chance))} of the time. Betting it alone has an expected result of{" "}
          {signed(sideA.chance >= sideB.chance ? sideA.ev : sideB.ev)} at the best price.
        </p>
      )}
    </section>
  );
}

/** Already bet one side and the line moved? What to put on the other side now so it pays the same either way. */
function HedgeOne({ games }: { games: HedgeGame[] }) {
  const [gameId, setGameId] = useState(games[0]?.id ?? "");
  const [side, setSide] = useState(0);
  const [stake, setStake] = useState("50");
  const [price, setPrice] = useState("");
  const [now, setNow] = useState("");
  const g = games.find((x) => x.id === gameId) ?? games[0];
  if (!g) return null;
  const other = g.sides[1 - side];
  const p = parsePrice(price);
  const q = parsePrice(now) ?? other.best.price;
  const amount = Number(stake) || 0;
  const r = p && amount > 0 ? hedgeBet(amount, p, q) : null;
  return (
    <section className="sbparlay hedgeone">
      <h2>Already bet? Hedge it</h2>
      <small className="muted">If you grabbed a side early and the line moved your way, the other side can lock a profit now.</small>
      <div className="inputs">
        <label>
          Game
          <select value={g.id} onChange={(e) => setGameId(e.target.value)}>
            {games.map((x) => (
              <option key={x.id} value={x.id}>
                {short(x.away)} @ {short(x.home)}
              </option>
            ))}
          </select>
        </label>
        <label>
          You have
          <select value={side} onChange={(e) => setSide(Number(e.target.value))}>
            <option value={0}>{g.sides[0].name}</option>
            <option value={1}>{g.sides[1].name}</option>
          </select>
        </label>
      </div>
      <div className="inputs">
        <label>
          Stake $
          <input type="number" inputMode="decimal" min={0} value={stake} onChange={(e) => setStake(e.target.value)} />
        </label>
        <label>
          At odds
          <input inputMode="numeric" placeholder="+150" value={price} onChange={(e) => setPrice(e.target.value)} />
        </label>
        <label>
          {short(other.name)} now
          <input inputMode="numeric" placeholder={fmtAmerican(other.best.price)} value={now} onChange={(e) => setNow(e.target.value)} />
        </label>
      </div>
      {r ? (
        <p className={`verdict ${r.profit >= 0 ? "good" : "bad"}`}>
          Bet {money(r.hedge)} on {other.name} at {fmtAmerican(q)}
          {!now && ` (${other.best.book})`}. Either way you get {money(r.payout)} back on {money(r.total)} in:{" "}
          {r.profit >= 0 ? `${money(r.profit)} locked in.` : `${money(-r.profit)} lost either way, so hedging now costs more than it saves.`}
        </p>
      ) : (
        <p className="fine">Enter the odds you got to see the hedge.</p>
      )}
    </section>
  );
}

/** The moneylines LayLock is surest of, for parlay legs, with what the parlay actually lands at. */
function Picks({ picks }: { picks: LockPick[] }) {
  const [chosen, setChosen] = useState<string[]>([]);
  useEffect(() => setChosen(picks.slice(0, 3).map((p) => p.game)), [picks]);
  if (!picks.length) {
    return (
      <section className="sbbest">
        <h2>Surest moneylines</h2>
        <p className="muted">No side is 60%+ to win on this slate yet.</p>
      </section>
    );
  }
  const legs = picks.filter((p) => chosen.includes(p.game));
  const par = parlayOf(legs);
  return (
    <section className="sbbest">
      <h2>Surest moneylines for parlay legs</h2>
      <small className="muted">The sides LayLock gives the best chance to win. Likely, not locks: an 80% favorite still loses one game in five.</small>
      {picks.map((p) => {
        const on = chosen.includes(p.game);
        return (
          <label key={p.game} className="sbrow hedgepick">
            <input type="checkbox" checked={on} onChange={() => setChosen(on ? chosen.filter((x) => x !== p.game) : [...chosen, p.game])} />
            <div>
              <strong>
                {p.team} <span className="muted">ML</span>
              </strong>
              <small>
                {fmtAmerican(p.price)} at {p.book} · books {pct(p.fair)}
                {p.model !== undefined ? ` · model ${pct(p.model)}` : ""} · {p.matchup}, {when(p.start)}
              </small>
            </div>
            <span className="sbev">{pct(p.chance)}</span>
          </label>
        );
      })}
      {legs.length > 1 && (
        <>
          <div className="stat big">
            <span>All {legs.length} win</span>
            <strong>{pct(par.chance, 1)}</strong>
          </div>
          <div className="stat">
            <span>These prices parlayed</span>
            <strong>{fmtAmerican(par.price)}</strong>
          </div>
          <p className={`verdict ${par.ev >= 0 ? "good" : "bad"}`}>
            {par.ev >= 0 ? `✓ ${signed(par.ev)} expected at these prices.` : `✗ ${signed(par.ev)} expected: each leg's margin stacks in a parlay.`} It misses{" "}
            {pct(1 - par.chance)} of the time.
          </p>
        </>
      )}
    </section>
  );
}
