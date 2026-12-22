"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import type { WalletAnalysis } from "@/lib/analyze";
import { ago, AUTHORITY_TEXT, bpsToPct, dateSpan, describe, FLAG, flagCounts, pct, RISK_TEXT, riskToken, rowsByTx, symbols, UNPRICED_TEXT, unpricedNote, usd, whyFill, worstFills, type Row } from "@/lib/present";
import { pricing } from "@/lib/engine/pricing";
import { MIN_MEASURED, MIN_SUGGEST_BPS } from "@/lib/engine/thresholds";


type State =
  | { kind: "idle" }
  | { kind: "loading"; wallet: string }
  | { kind: "error"; message: string }
  | { kind: "done"; data: Report };

/** The API adds a signed snapshot for the share card (lib/share.ts); null when there's nothing to share. */
type Report = WalletAnalysis & { share?: string | null };

function Mark() {
  return (
    <svg viewBox="0 0 64 64" aria-hidden="true">
      <rect width="64" height="64" rx="15" fill="#0B2A33" />
      <path d="M10 24c5.5-4.5 10-4.5 15.5 0s10 4.5 15.5 0 9-4.5 13 -1" fill="none" stroke="#EEF5F2" strokeWidth="5" strokeLinecap="round" />
      <path d="M10 40c5.5 5 10 5 15.5 0s10-5 15.5 0 9 5 13 1" fill="none" stroke="#F0503C" strokeWidth="7" strokeLinecap="round" />
    </svg>
  );
}

function Pennant({ color }: { color: string }) {
  return (
    <svg className="pennant" viewBox="0 0 14 16" aria-hidden="true">
      <rect x="0" y="0" width="1.6" height="16" rx="0.8" fill="var(--kelp)" />
      <path d="M1.6 1h11.4l-3 3.5 3 3.5H1.6z" fill={color} />
    </svg>
  );
}

function Surface({ moving }: { moving: boolean }) {
  // The waterline between the question and the answer.
  return (
    <svg className={`surface${moving ? " moving" : ""}`} viewBox="0 0 1440 28" preserveAspectRatio="none" aria-hidden="true">
      <g className="wave">
        <path
          d="M0 14 Q30 4 60 14 T120 14 T180 14 T240 14 T300 14 T360 14 T420 14 T480 14 T540 14 T600 14 T660 14 T720 14 T780 14 T840 14 T900 14 T960 14 T1020 14 T1080 14 T1140 14 T1200 14 T1260 14 T1320 14 T1380 14 T1440 14 T1500 14 T1560 14 V28 H0 Z"
          fill="currentColor"
        />
        <path
          className="crest"
          d="M0 14 Q30 4 60 14 T120 14 T180 14 T240 14 T300 14 T360 14 T420 14 T480 14 T540 14 T600 14 T660 14 T720 14 T780 14 T840 14 T900 14 T960 14 T1020 14 T1080 14 T1140 14 T1200 14 T1260 14 T1320 14 T1380 14 T1440 14 T1500 14 T1560 14"
          fill="none"
          strokeWidth="1.5"
          vectorEffect="non-scaling-stroke"
        />
      </g>
    </svg>
  );
}

function Sounding({ data }: { data: WalletAnalysis }) {
  const s = data.summary;
  const price = pricing(data.trades);
  // Unpriced swaps have no known cost, so the scale is a share of the priced volume.
  const vol = price.pricedVolumeUsd || s.volumeUsd || 1;
  const base = price.pricedTrades < s.trades ? "priced volume" : "volume";
  const parts = [
    ...(s.sandwichCostUsd > 0 ? [{ label: "Sandwich attacks (est.)", usd: s.sandwichCostUsd, color: "var(--flag-red)" }] : []),
    // Older cached reports have only the net figure.
    { label: "Worse-than-market fills", usd: s.worseFillsUsd ?? s.marketCostUsd, color: "var(--foam)" },
    { label: "Network fees", usd: s.feesUsd, color: "var(--kelp)" },
    { label: "Priority tips", usd: s.tipsUsd, color: "var(--silt)" },
  ];
  const better = s.betterFillsUsd ?? 0;
  // The shaft stacks what was paid; fit the scale to that so it fills most of the depth.
  const paidPct = (parts.reduce((a, p) => a + Math.max(0, p.usd), 0) / vol) * 100;
  const steps = [0.5, 1, 1.5, 2, 3, 5, 10, 20, 50];
  const maxPct = steps.find((x) => x >= paidPct * 1.15) ?? Math.ceil(paidPct);
  const step = maxPct <= 1 ? 0.25 : maxPct <= 2 ? 0.5 : maxPct <= 5 ? 1 : maxPct / 5;
  const ticks = Array.from({ length: Math.round(maxPct / step) }, (_, i) => Number(((i + 1) * step).toFixed(2)));
  return (
    <div className="sounding">
      <div className="scale" role="img" aria-label={price.costPct === null ? "Fees only: no swap could be priced" : `Total cost ${pct(price.costPct)} of ${base}`}>
        {ticks.map((t) => (
          <div key={t} className="tick" style={{ top: `${(t / maxPct) * 100}%` }}>
            <span>{t}%</span>
            <i />
          </div>
        ))}
        <div className="shaft">
          {parts.map((p) => (
            <div key={p.label} className="seg" style={{ height: `${Math.max(0, ((p.usd / vol) * 100) / maxPct) * 100}%`, background: p.color }} />
          ))}
        </div>
      </div>
      <dl>
        {parts.map((p) => (
          <div key={p.label}>
            <span className="swatch" style={{ background: p.color }} />
            <dt>{p.label}</dt>
            <dd>{usd(p.usd)}</dd>
          </div>
        ))}
        {better < 0 && (
          <div className="offset">
            <span className="swatch" />
            <dt>Better-than-market fills</dt>
            <dd>{usd(better, { sign: true })}</dd>
          </div>
        )}
        <div className="total">
          <span />
          <dt>{s.totalCostUsd >= 0 ? "Net cost" : "Net saving"}{price.costPct === null ? "" : `, ${pct(price.costPct)} of ${base}`}</dt>
          <dd>{usd(s.totalCostUsd)}</dd>
        </div>
      </dl>
    </div>
  );
}

// CoinGecko pages stop at 10 × 300 trades, so a count at the cap means "at least".
const TRADE_FETCH_CAP = 3000;
const tradeCount = (n: number) => (n >= TRADE_FETCH_CAP ? `${TRADE_FETCH_CAP.toLocaleString("en-US")}+` : n.toLocaleString("en-US"));

const WIDE_OPEN_BPS = 1000; // 10%, the engine's "loose slippage" line

// Fast tokens move between the quote and the swap landing, so some wallets genuinely need a wide setting.
const FAST_MARKET_BPS = 500;


function Fix({ data }: { data: WalletAnalysis }) {
  const { typicalAllowedBps: allowed, p90UsedBps: used, suggestedBps: suggest } = data.summary.slippage;
  // undefined on reports cached before the count existed: fall back to whether a setting was suggested
  const measured = data.summary.slippage.measured;
  const enough = measured === undefined ? suggest !== null : measured >= MIN_MEASURED;
  const ex = data.summary.exposure; // missing on older cached reports
  const neededLine =
    used === null || !enough ? null : used === 0 ? (
      <>None of your {measured ?? ""} measured fills used any of it: they came in at or better than the quote.</>
    ) : (
      <>9 in 10 of your {measured ?? ""} measured fills needed <b>{bpsToPct(used)}</b> or less.</>
    );
  const note = <p className="note">That&apos;s room a bot could use, not money you lost. Too tight a limit makes swaps fail when the price moves.</p>;

  if (allowed !== null && suggest !== null && used !== null && enough && allowed > suggest * 1.5) {
    return (
      <section className="fix" aria-labelledby="fix-h">
        <h2 id="fix-h">Set your slippage to {bpsToPct(suggest)}</h2>
        <p>
          You usually allow <b>{bpsToPct(allowed)}</b>. {neededLine}
        </p>
        {suggest === MIN_SUGGEST_BPS && used * 1.5 < MIN_SUGGEST_BPS && (
          <p>
            That&apos;s the lowest setting Undertow suggests, not a measured best: your fills needed far less, but a much tighter limit makes swaps fail on
            ordinary price ticks.
          </p>
        )}
        {used >= FAST_MARKET_BPS && (
          <p>
            Fills that needed this much were in fast-moving tokens: the price moved between your app&apos;s quote and the swap landing. Going much tighter
            would make those swaps fail rather than fill cheaper.
          </p>
        )}
        {ex && ex.swaps > 0 && ex.atSuggestedUsd !== null && (
          <p>
            Those limits left <b>{usd(ex.atLimitUsd)}</b> of {ex.swaps === 1 ? "this swap" : `these ${ex.swaps} swaps`} open to bots: the most one could
            have taken before your swap failed. At {bpsToPct(suggest)} that drops to <b>{usd(ex.atSuggestedUsd)}</b>
            {ex.measured > 0 ? `, and ${ex.wouldFill} of the ${ex.measured} we could measure would still have filled` : ""}.
          </p>
        )}
        {note}
      </section>
    );
  }
  if (allowed !== null && allowed >= WIDE_OPEN_BPS) {
    // Never call a wide limit "right", even when a few fills used most of it: the limit still lets
    // a bot take that much of every swap.
    return (
      <section className="fix" aria-labelledby="fix-h">
        <h2 id="fix-h">Your slippage limit is wide open</h2>
        <p>
          You usually allow <b>{bpsToPct(allowed)}</b>. A bot can take up to that much of a swap before it fails. {neededLine ?? <>Most swaps need less than 2%; set it as tight as the tokens you trade allow.</>}
        </p>
        {ex && ex.swaps > 0 ? (
          <p>
            Those limits left <b>{usd(ex.atLimitUsd)}</b> of {ex.swaps === 1 ? "this swap" : `these ${ex.swaps} swaps`} open to bots: the most one could have taken before your swap failed.
          </p>
        ) : null}
        {note}
      </section>
    );
  }
  if (allowed !== null && enough) {
    return (
      <section className="fix calm" aria-labelledby="fix-h">
        <h2 id="fix-h">Your slippage setting looks right</h2>
        <p>
          You usually allow <b>{bpsToPct(allowed)}</b>. {neededLine} Keep it there.
        </p>
      </section>
    );
  }
  if (allowed !== null) {
    // A readable limit without enough measured fills is not evidence the setting is right.
    return (
      <section className="fix unknown" aria-labelledby="fix-h">
        <h2 id="fix-h">You usually allow {bpsToPct(allowed)} slippage</h2>
        <p>
          Only {measured === undefined ? "a few" : measured} of these swaps could be checked against the quote, too few to say whether that&apos;s the right setting.
          Most swaps need less than 2%.
        </p>
      </section>
    );
  }
  return (
    <section className="fix unknown" aria-labelledby="fix-h">
      <h2 id="fix-h">Your trading app sets your slippage</h2>
      <p>
        Undertow reads the limit from Jupiter, OKX, DFlow and PumpSwap swaps. These went through other routes, so it isn&apos;t visible here. Check it in
        your app: most swaps need less than 2%.
      </p>
    </section>
  );
}

function TradeRow({ row, tokens, risk }: { row: Row; tokens: WalletAnalysis["tokens"]; risk: WalletAnalysis["risk"] }) {
  const d = describe(row, tokens);
  const warnings = risk?.[riskToken(row)]?.warnings ?? [];
  const flag = FLAG[row.cause];
  return (
    <li className="trade">
      <Pennant color={flag.color} />
      <div className="what">
        <b>{d.verb} {d.main}</b> <span style={{ color: "var(--kelp)" }}>{d.rest}</span>
        <small>
          {flag.label}
          {row.hops > 1 ? `, ${row.hops} hops` : ""}
          <span className="inline-size">, {usd(row.volumeUsd)}, {ago(row.time)}</span>
        </small>
        {warnings.length > 0 && (
          <small className="risk-note">
            {d.main}: {warnings.map((w) => RISK_TEXT[w].short.toLowerCase()).join(", ")}
          </small>
        )}
      </div>
      <div className="num size">
        {usd(row.volumeUsd)}
        <small>{ago(row.time)}</small>
      </div>
      <div className="num">
        {row.sandwich ? (
          <>
            <span className="worse">{usd(row.sandwich.estLossUsd)} lost, est.</span>
            <small>bot took {usd(row.sandwich.botGainUsd)} from {row.sandwich.victims} {row.sandwich.victims === 1 ? "trade" : "trades"}</small>
          </>
        ) : row.costPct === null ? (
          <small>{UNPRICED_TEXT[row.unpriced ?? "no-trades"]}</small>
        ) : (
          <>
            <span className={row.costPct > 0 ? "worse" : "better"}>
              {pct(row.costPct)} {row.costPct > 0 ? "worse" : "better"}<span className="vs"> than market</span>
            </span>
            <small>
              {row.allowedBps === null
                ? "limit set in app"
                : row.usedBps !== null
                  ? `used ${bpsToPct(row.usedBps)} of ${bpsToPct(row.allowedBps)} allowed`
                  : `${bpsToPct(row.allowedBps)} slippage allowed`}
            </small>
          </>
        )}
      </div>
      <div className="meta">
        <a className="tx" href={`https://solscan.io/tx/${row.tx}`} target="_blank" rel="noreferrer">
          View on Solscan<span className="sr-only"> (transaction {row.tx.slice(0, 8)})</span>
        </a>
        {row.sandwich && (
          <small className="bot">
            Bot&apos;s <a href={`https://solscan.io/tx/${row.sandwich.frontTx}`} target="_blank" rel="noreferrer">buy</a> and{" "}
            <a href={`https://solscan.io/tx/${row.sandwich.backTx}`} target="_blank" rel="noreferrer">sell</a>
          </small>
        )}
      </div>
    </li>
  );
}

function WorstFills({ rows, tokens }: { rows: Row[]; tokens: WalletAnalysis["tokens"] }) {
  const worst = worstFills(rows);
  if (!worst.length) return null;
  return (
    <section className="worst" aria-labelledby="worst-h">
      <h2 id="worst-h">{worst.length === 1 ? "Your worst fill" : `Your ${worst.length} worst fills`}</h2>
      <ol>
        {worst.map((r) => {
          const d = describe(r, tokens);
          return (
            <li key={r.tx} style={{ borderTopColor: FLAG[r.cause].color }}>
              <p className="cost">
                <b>{usd(r.costUsd!)}</b> {r.sandwich ? "lost to a bot, est." : <>worse than market{r.costPct !== null ? ` (${pct(r.costPct)})` : ""}</>}
              </p>
              <p className="what">
                {d.verb} {d.main} {d.rest}, {usd(r.volumeUsd)}, {ago(r.time)}
              </p>
              {whyFill(r).map((line) => (
                <p className="why" key={line}>{line}</p>
              ))}
              <a className="tx" href={`https://solscan.io/tx/${r.tx}`} target="_blank" rel="noreferrer">
                View on Solscan<span className="sr-only"> (transaction {r.tx.slice(0, 8)})</span>
              </a>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/**
 * Says the sandwich check ran, even when it found nothing: "none found" is only evidence when the
 * page shows what was checked and where a sandwich was possible at all.
 */
function SandwichCheck({ data }: { data: WalletAnalysis }) {
  const s = data.summary;
  const c = s.sandwichCheck; // missing on reports cached before it existed
  if (!c) return null;
  const n = s.trades;
  const unchecked = n - c.checked;
  // The evidence for each confirmed sandwich: where the bot's trades and the swap sat in the block.
  const proofs = [
    ...new Map(data.trades.filter((t) => t.cause === "SANDWICHED" && t.sandwich?.confirmed && t.sandwich.positions).map((t) => [t.tx, t])).values(),
  ].slice(0, 3);
  return (
    <section className="sandwich-check" aria-label="Sandwich check">
      <Pennant color={s.sandwichedCount ? "var(--flag-red)" : "var(--flag-green)"} />
      <p>
        <b>Sandwich check.</b>{" "}
        {s.sandwichedCount ? (
          <>
            {s.sandwichedCount} of {n} swaps {s.sandwichedCount === 1 ? "was" : "were"} sandwiched: one wallet traded just before and just after in the
            same block, taking about {usd(s.sandwichCostUsd)}.
            {proofs.map((t) => (
              <span className="proof" key={t.tx}>
                {" "}Bot {t.sandwich!.attacker.slice(0, 6)}… at #{t.sandwich!.positions!.front} and #{t.sandwich!.positions!.back} in block{" "}
                {t.slot.toLocaleString("en-US")}, the swap at #{t.sandwich!.positions!.user}:{" "}
                <a href={`https://solscan.io/tx/${t.sandwich!.frontRunTx}`} target="_blank" rel="noreferrer">bot&apos;s first trade</a>,{" "}
                <a href={`https://solscan.io/tx/${t.tx}`} target="_blank" rel="noreferrer">the swap</a>,{" "}
                <a href={`https://solscan.io/tx/${t.sandwich!.backRunTx}`} target="_blank" rel="noreferrer">bot&apos;s second trade</a>.
              </span>
            ))}
          </>
        ) : c.sharedBlock === 0 ? (
          <>
            {c.checked} of {n} swaps checked. None shared its block with another trader in the same pool, so none could have been sandwiched.
          </>
        ) : (
          <>
            {c.checked} of {n} swaps checked. {c.sharedBlock} shared {c.sharedBlock === 1 ? "its" : "their"} block with other traders; none was wrapped by one
            wallet buying before and selling after.
          </>
        )}
        {c.nearMisses > 0 && (
          <> {c.nearMisses === 1 ? "One came" : `${c.nearMisses} came`} close but failed a check (block order, size or bot profit), so it isn&apos;t counted.</>
        )}
        {unchecked > 0 && <> {unchecked} couldn&apos;t be checked: the pool&apos;s trades or the block order weren&apos;t available.</>}{" "}
        <span className="k">Same-block sandwiches, as Solscan defines them.</span>
      </p>
    </section>
  );
}

function TokenRisks({ data, rows }: { data: Report; rows: Row[] }) {
  // Tokens in the order they appear in the swaps, riskiest first.
  const seen = [...new Set(rows.map(riskToken))].filter((m) => data.risk?.[m]);
  if (!seen.length) return null;
  const list = seen.map((m) => data.risk[m]).sort((a, b) => b.warnings.length - a.warnings.length);
  const flagged = list.filter((r) => r.warnings.length).length;
  // CoinGecko reports "unknown" for most Solana tokens; a column of "Unknown" says nothing.
  const showHoneypot = list.some((r) => r.honeypot !== "unknown");
  const sym = symbols(data.tokens);
  // Concentration is context (pools and exchanges count as holders), but a table full of 96% next
  // to "no flags" reads as a contradiction, so it's named.
  const concentrated = list.filter((r) => r.top10Pct !== null && r.top10Pct >= 90);
  const auth = (a: keyof typeof AUTHORITY_TEXT) => <span className={a === "active" ? "bad" : a === "revoked" ? "ok" : ""}>{AUTHORITY_TEXT[a]}</span>;
  return (
    <section className="risks" aria-labelledby="risk-h">
      <h2 id="risk-h">
        {flagged
          ? `${flagged} of ${list.length} tokens you traded carry a risk flag`
          : `No mint, freeze or honeypot flags on the ${list.length === 1 ? "token" : `${list.length} tokens`} you traded`}
      </h2>
      <p className="note">
        From CoinGecko&apos;s token data.{" "}
        {concentrated.length > 0 && (
          <>
            In {concentrated.map((r) => sym(r.mint)).join(", ")}, the top 10 holders own 90% or more.{" "}
          </>
        )}
        Holder share counts pools and exchanges too, so it&apos;s context, not a warning.
      </p>
      <div className={`risk-table${showHoneypot ? " with-honeypot" : ""}`} role="table" aria-label="Token risk">
        <div role="row" className="head">
          <span role="columnheader">Token</span>
          <span role="columnheader">Mint authority</span>
          <span role="columnheader">Freeze authority</span>
          {showHoneypot && <span role="columnheader">Honeypot</span>}
          <span role="columnheader">Top 10 hold</span>
          <span role="columnheader">Trust score</span>
        </div>
        {list.map((r) => (
          <div role="row" key={r.mint}>
            <span role="cell" className="tok">
              <Pennant color={r.warnings.length ? "var(--flag-red)" : "var(--flag-green)"} />
              <a href={`https://www.geckoterminal.com/solana/tokens/${r.mint}`} target="_blank" rel="noreferrer">{sym(r.mint)}</a>
            </span>
            <span role="cell" data-label="Mint authority">{auth(r.mintAuthority)}</span>
            <span role="cell" data-label="Freeze authority">{auth(r.freezeAuthority)}</span>
            {showHoneypot && <span role="cell" data-label="Honeypot">
              {r.honeypot === true ? <span className="bad">Flagged</span> : r.honeypot === false ? <span className="ok">No</span> : "Unknown"}
            </span>}
            <span role="cell" data-label="Top 10 hold">{r.top10Pct === null ? "–" : `${r.top10Pct.toFixed(0)}%`}</span>
            <span role="cell" data-label="Trust score">{r.gtScore === null ? "–" : `${Math.round(r.gtScore)}/100`}</span>
          </div>
        ))}
      </div>
      {list.some((r) => r.warnings.length) && (
        <ul className="risk-why">
          {(["HONEYPOT", "MINT_AUTHORITY", "FREEZE_AUTHORITY"] as const)
            .filter((w) => list.some((r) => r.warnings.includes(w)))
            .map((w) => <li key={w}><b>{RISK_TEXT[w].short}.</b> {RISK_TEXT[w].long}</li>)}
        </ul>
      )}
    </section>
  );
}

function ReportView({ data, recorded = false }: { data: Report; recorded?: boolean }) {
  const s = data.summary;
  const rows = useMemo(() => rowsByTx(data.trades), [data.trades]);
  const flags = flagCounts(rows);
  const [copied, setCopied] = useState(false);
  const price = pricing(data.trades);
  const note = unpricedNote(rows);
  // The real dates covered: with a busy wallet the latest 20 swaps can span a day or two, not the week.
  const times = data.trades.map((t) => Date.parse(t.time)).filter(Number.isFinite);
  const span = times.length ? dateSpan(Math.min(...times), Math.max(...times)) : null;
  // Links carry the signed snapshot so X shows this wallet's own number on the card.
  const sharePath = `/r/${data.wallet}${data.share ? `?s=${encodeURIComponent(data.share)}` : ""}`;
  const shareUrl = typeof window === "undefined" ? sharePath : new URL(sharePath, window.location.origin).toString();
  const swaps = s.trades === 1 ? "Solana swap" : `${s.trades} Solana swaps`;
  const post =
    s.totalCostUsd >= 0
      ? `This wallet's last ${swaps} cost ${usd(s.totalCostUsd)} more than the market. What did yours cost?`
      : `This wallet's last ${swaps} came in ${usd(s.totalCostUsd)} better than the market. What did yours cost?`;

  if (rows.length === 0) {
    return (
      <p className="status">
        <strong>No swaps from this wallet in the last 7 days.</strong> Undertow reads Solana DEX swaps. Try a wallet that traded this week.
      </p>
    );
  }

  return (
    <article aria-live="polite">
      <div className="verdict">
        <p className="lead">Your last {s.trades === 1 ? "swap" : `${s.trades} swaps`} {s.totalCostUsd >= 0 ? "cost you" : "came in"}</p>
        <p className="amount">{usd(s.totalCostUsd)}</p>
        <p className="lead">{s.totalCostUsd >= 0 ? "more than the market." : "better than the market, after fees."}</p>
        <p className="context">
          {price.costPct === null ? (
            <>That&apos;s fees only, on <b>{usd(s.volumeUsd)}</b> in swaps</>
          ) : (
            <>
              That&apos;s <b>{pct(price.costPct)}</b> {price.pricedCostUsd >= 0 ? "on top of" : "under"} <b>{usd(price.pricedVolumeUsd)}</b> in {note ? "priced swaps" : "swaps"}
            </>
          )}
          {span ? `, ${span}` : ""}
          {data.totalTradesInWindow > s.trades ? ` (your latest ${s.trades} of ${tradeCount(data.totalTradesInWindow)} in the last 7 days)` : ""}. Each swap is compared with what
          the same pool was trading at just before you, using CoinGecko trade data.{note ? ` ${note}` : ""}
        </p>
      </div>

      <WorstFills rows={rows} tokens={data.tokens} />
      <SandwichCheck data={data} />

      <div className="reading">
        <Sounding data={data} />
        <Fix data={data} />
      </div>

      <div className="flags" aria-label="Swaps by outcome">
        <span><Pennant color="var(--flag-green)" /> <b>{flags.calm}</b> calm</span>
        <span><Pennant color="var(--flag-yellow)" /> <b>{flags.caution}</b> loose slippage</span>
        <span><Pennant color="var(--flag-red)" /> <b>{flags.hazard}</b> {s.sandwichedCount ? `hazard, ${s.sandwichedCount} sandwiched` : "moved the price"}</span>
      </div>

      <ul className="trades">
        {rows.map((r) => <TradeRow key={r.tx} row={r} tokens={data.tokens} risk={data.risk} />)}
      </ul>

      <TokenRisks data={data} rows={rows} />

      {recorded ? (
        <p className="share">
          <Link href={`/r/${data.wallet}`}>Check this wallet now</Link>
          <span className="k"> Its live report covers the last 7 days, so it has changed since this was recorded.</span>
        </p>
      ) : (
      <div className="share">
        <button
          className="linklike"
          onClick={async () => {
            await navigator.clipboard?.writeText(shareUrl).catch(() => {});
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
          }}
        >
          {copied ? "Link copied" : "Copy link to this report"}
        </button>
        <a href={`https://x.com/intent/post?text=${encodeURIComponent(post)}&url=${encodeURIComponent(shareUrl)}`} target="_blank" rel="noreferrer">
          Post on X
        </a>
        <a href={`https://solscan.io/account/${data.wallet}`} target="_blank" rel="noreferrer">View wallet on Solscan</a>
      </div>
      )}
    </article>
  );
}

/** A saved report, shown as it was on the day, with a banner saying so (see /example/sandwich). */
export type Recorded = { data: Report; recordedAt: string; note: ReactNode };

export default function Undertow({ initialWallet, recorded }: { initialWallet?: string; recorded?: Recorded }) {
  const [input, setInput] = useState(recorded?.data.wallet ?? "");
  const [state, setState] = useState<State>(recorded ? { kind: "done", data: recorded.data } : { kind: "idle" });
  // Stays a recorded view until the visitor runs a live check.
  const [showRecorded, setShowRecorded] = useState(!!recorded);

  const run = useCallback(async (wallet: string) => {
    const w = wallet.trim();
    if (!w) return;
    setInput(w);
    setShowRecorded(false);
    setState({ kind: "loading", wallet: w });
    // Every report has its own address, so a copied link opens straight to it.
    const keep = window.location.pathname === `/r/${w}` ? window.location.search : "";
    window.history.replaceState(null, "", `/r/${w}${keep}${window.location.hash}`);
    try {
      const res = await fetch(`/api/analyze?wallet=${encodeURIComponent(w)}`);
      const body = await res.json();
      if (!res.ok) setState({ kind: "error", message: body.error ?? "Something went wrong. Try again." });
      else {
        setState({ kind: "done", data: body });
        if (body.share) window.history.replaceState(null, "", `/r/${w}?s=${encodeURIComponent(body.share)}${window.location.hash}`);
      }
    } catch {
      setState({ kind: "error", message: "Couldn't reach Undertow. Check your connection and try again." });
    }
  }, []);

  useEffect(() => {
    // Shared report links open straight to the result (/r/<wallet>, or the older ?wallet=).
    const w = initialWallet ?? new URLSearchParams(window.location.search).get("wallet");
    if (w) run(w);
  }, [run, initialWallet]);

  const loading = state.kind === "loading";

  return (
    <>
      <div className="air">
        <header className="masthead">
          <Link className="brand" href="/">
            <Mark />
            undertow
          </Link>
          <nav>
            <a href="#how">How it works</a>
            <a href="https://github.com/0xBaqi/undertow" target="_blank" rel="noreferrer">GitHub</a>
          </nav>
        </header>

        <section className={`ask${state.kind === "idle" ? "" : " compact"}`}>
          <h1>See what your Solana trades really cost.</h1>
          <p className="lede">
            Paste a wallet. Undertow prices every swap against the market at the moment it happened, and shows what you paid on top.
          </p>
          <form
            className="lookup"
            onSubmit={(e) => {
              e.preventDefault();
              run(input);
            }}
          >
            <label htmlFor="wallet" className="sr-only">Solana wallet address</label>
            <input
              id="wallet"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Solana wallet address"
              autoComplete="off"
              spellCheck={false}
              inputMode="text"
            />
            <button className="button" type="submit" disabled={loading}>
              {loading ? "Checking…" : "Check wallet"}
            </button>
          </form>
          <p className="try">
            No wallet handy?{" "}
            <Link className="linklike" href="/example">See an example report</Link>
            {" "}or <Link className="linklike" href="/example/sandwich">see a sandwich it caught</Link>
          </p>
        </section>
      </div>

      <Surface moving={loading} />

      <main className="below">
        {state.kind === "loading" && (
          <p className="status" role="status">
            <strong>Checking the last 7 days of swaps.</strong> Each one is priced against its pool&apos;s trades just before it. This takes about 15 seconds.
          </p>
        )}
        {state.kind === "error" && (
          <p className="status error" role="alert">
            <strong>{state.message}</strong>
          </p>
        )}
        {state.kind === "done" && showRecorded && recorded && (
          <p className="status recorded" role="note">
            <strong>Recorded report, {recorded.recordedAt}.</strong> {recorded.note}
          </p>
        )}
        {state.kind === "done" && <ReportView data={state.data} recorded={showRecorded} />}

        <section className="how" id="how" aria-labelledby="how-h">
          <h2 id="how-h">How it works</h2>
          <div>
            <h3>Your swaps, priced against the market</h3>
            <p>
              Undertow pulls your recent swaps from CoinGecko, then looks at the trades in the same pool just before yours. The gap between that price and
              yours is what the trade really cost.
            </p>
          </div>
          <div>
            <h3>The slippage you allowed</h3>
            <p>
              Trading apps send swaps through a router that enforces your limit. For Jupiter, OKX, DFlow and PumpSwap, Undertow reads that limit from the
              transaction and compares it with what your fills actually needed.
            </p>
          </div>
          <div>
            <h3>Sandwiches, only when proven</h3>
            <p>
              A swap is marked sandwiched only when the same wallet traded right before and right after it in the block, in matching size. Busy bots
              nearby don&apos;t count.
            </p>
          </div>
          <div>
            <h3>Token risk</h3>
            <p>
              For each token you traded, CoinGecko&apos;s token data shows whether someone can still mint more or freeze holders&apos; tokens, and whether
              it&apos;s flagged as a honeypot.
            </p>
          </div>
          <div>
            <h3>What it can&apos;t see</h3>
            <p>
              Sandwiches spread across several blocks aren&apos;t detected. When there are too few recent trades, or the price was moving too fast to say what the
              market was, a swap is left out of the percentage instead of guessed. Routes through routers it doesn&apos;t decode show &ldquo;limit set in app&rdquo;.
            </p>
          </div>
          <div>
            <h3>Checked against other sources</h3>
            <p>
              On 81 swaps from 15 real wallets, amounts matched Helius&apos;s parser 76 of 76 times, and prices fell inside CoinGecko&apos;s minute candles every
              time.
            </p>
          </div>
        </section>

        <p className="colophon">
          Market data from the <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">CoinGecko API</a>. Transactions from Solana.
          Undertow reads public data only and never asks you to connect a wallet.{" "}
          <a href="https://github.com/0xBaqi/undertow" target="_blank" rel="noreferrer">Source on GitHub</a>.
        </p>
      </main>
    </>
  );
}
