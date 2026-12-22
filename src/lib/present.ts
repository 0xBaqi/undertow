// Turns engine output into what the page says. No new numbers are created here.

import type { WalletAnalysis } from "./analyze";
import type { Cause, TradeAutopsy } from "./engine/autopsy";
import { HIGH_IMPACT_PCT } from "./engine/thresholds";
import type { RouterSource } from "./engine/routers";
import type { Authority, RiskWarning } from "./engine/risk";

export const QUOTE_LIKE = new Set([
  "So11111111111111111111111111111111111111112", // SOL
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", // USDC
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", // USDT
  "3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh", // WBTC (Wormhole)
  "cbbtcf3aa214zXHbiAZQwf4122FBYbraNdFqgw4iMij", // cbBTC
]);

export type Row = {
  tx: string;
  time: string;
  hops: number;
  inputMint: string;
  outputMint: string;
  volumeUsd: number;
  costUsd: number | null;
  costPct: number | null;
  allowedBps: number | null;
  /** slippage the fill used against the router's quote, when measured */
  usedBps: number | null;
  limitSource: RouterSource | "pumpswap" | null;
  sandwiched: boolean;
  sandwich: { estLossUsd: number; botGainUsd: number; victims: number; frontTx: string; backTx: string } | null;
  cause: Cause;
  /** why the fill couldn't be priced, when it couldn't */
  unpriced: "no-trades" | "thin" | "stale" | "moving" | null;
};

export const UNPRICED_TEXT: Record<NonNullable<Row["unpriced"]>, string> = {
  "no-trades": "No earlier trades to compare",
  thin: "Too few earlier trades to compare",
  stale: "Market data too old to compare",
  moving: "Price moving too fast to compare",
};

/** The unpriced swaps in one sentence, giving the reasons the rows give. Empty when all were priced. */
export function unpricedNote(rows: Row[]): string {
  const missing = rows.filter((r) => r.costUsd === null);
  if (!missing.length) return "";
  const reasons = [...new Set(missing.map((r) => UNPRICED_TEXT[r.unpriced ?? "no-trades"]))].map((t) => t[0].toLowerCase() + t.slice(1));
  const why = reasons.length > 1 ? `${reasons.slice(0, -1).join(", ")} or ${reasons[reasons.length - 1]}` : reasons[0];
  const n = missing.length;
  return `${n} of ${rows.length} couldn't be priced (${why}), so ${n === 1 ? "it's" : "they're"} left out of that percentage and only ${n === 1 ? "its" : "their"} fees are counted.`;
}

const WORST: Cause[] = ["SANDWICHED", "FAILED", "HIGH_IMPACT", "LOOSE_SLIPPAGE", "CLEAN"];

/**
 * A route's legs can each stay under the price-move line while the whole swap crosses it, so the
 * row's flag is checked against the row's own cost too (a "calm" row 3.9% worse read as a contradiction).
 */
function rowCause(worstLeg: Cause, costUsd: number | null, volumeUsd: number): Cause {
  const rowPct = costUsd !== null && volumeUsd > 0 ? (costUsd / volumeUsd) * 100 : null;
  if ((worstLeg === "CLEAN" || worstLeg === "LOOSE_SLIPPAGE") && rowPct !== null && rowPct >= HIGH_IMPACT_PCT) return "HIGH_IMPACT";
  return worstLeg;
}

/** One row per transaction, legs of a multi-hop swap merged. */
export function rowsByTx(trades: TradeAutopsy[]): Row[] {
  const groups = new Map<string, TradeAutopsy[]>();
  for (const t of trades) groups.set(t.tx, [...(groups.get(t.tx) ?? []), t]);
  const rows: Row[] = [];
  for (const legs of groups.values()) {
    const outs = new Set(legs.map((l) => l.toToken));
    const ins = new Set(legs.map((l) => l.fromToken));
    // Where the route starts and ends: a token no other leg produces / spends. When CoinGecko is
    // missing a hop (a pool it doesn't index), there are several of each; SOL and stablecoins are
    // then the hop in the middle, so the other token is the real start or end (real tx 48wvsMSX:
    // CLAUDIA→SOL and USDC→OUSD, missing SOL→USDC, is a CLAUDIA→OUSD swap).
    const pick = (cands: string[], fallback: string) => cands.find((m) => !QUOTE_LIKE.has(m)) ?? cands[0] ?? fallback;
    const input = pick([...new Set(legs.map((l) => l.fromToken).filter((m) => !outs.has(m)))], legs[0].fromToken);
    const output = pick([...new Set(legs.map((l) => l.toToken).filter((m) => !ins.has(m)))], legs[legs.length - 1].toToken);
    const priced = legs.filter((l) => l.marketCostUsd !== null);
    const volumeUsd = Math.max(...legs.map((l) => l.volumeUsd));
    const costUsd = priced.length ? priced.reduce((a, l) => a + (l.marketCostUsd ?? 0), 0) : null;
    const primary = legs.find((l) => l.legIndex === 0) ?? legs[0];
    const sw = legs.find((l) => l.cause === "SANDWICHED" && l.sandwich?.estimatedLossUsd !== undefined)?.sandwich ?? null;
    const sandwich = sw
      ? { estLossUsd: sw.estimatedLossUsd!, botGainUsd: sw.attackerGainUsd ?? 0, victims: sw.victimCount ?? 1, frontTx: sw.frontRunTx, backTx: sw.backRunTx }
      : null;
    // A sandwiched swap's cost is its estimated share of what the bot took (see engine/sandwich.ts).
    const shownCost = sandwich ? sandwich.estLossUsd : costUsd;
    rows.push({
      tx: primary.tx,
      time: primary.time,
      hops: legs.length,
      inputMint: input,
      outputMint: output,
      volumeUsd,
      costUsd: shownCost,
      costPct: shownCost !== null && volumeUsd > 0 ? (shownCost / volumeUsd) * 100 : null,
      allowedBps: primary.limit?.allowedBps ?? null,
      usedBps: primary.limit ? primary.usedSlippageBps : null,
      limitSource: primary.limit?.source ?? null,
      sandwiched: legs.some((l) => l.cause === "SANDWICHED"),
      sandwich,
      cause: rowCause(legs.map((l) => l.cause).sort((a, b) => WORST.indexOf(a) - WORST.indexOf(b))[0], shownCost, volumeUsd),
      unpriced: shownCost !== null ? null : primary.reference ? (primary.reference.quality === "ok" ? null : primary.reference.quality) : "no-trades",
    });
  }
  return rows.sort((a, b) => Date.parse(b.time) - Date.parse(a.time));
}

export const FLAG: Record<Cause, { color: string; label: string; word: string }> = {
  CLEAN: { color: "var(--flag-green)", label: "Calm", word: "calm" },
  LOOSE_SLIPPAGE: { color: "var(--flag-yellow)", label: "Loose slippage", word: "caution" },
  HIGH_IMPACT: { color: "var(--flag-red)", label: "Moved the price", word: "hazard" },
  SANDWICHED: { color: "var(--flag-red)", label: "Sandwiched", word: "hazard" },
  FAILED: { color: "var(--silt)", label: "Failed", word: "failed" },
};

export function flagCounts(rows: Row[]) {
  const c = { calm: 0, caution: 0, hazard: 0 };
  for (const r of rows) {
    if (r.cause === "CLEAN") c.calm++;
    else if (r.cause === "LOOSE_SLIPPAGE") c.caution++;
    else if (r.cause !== "FAILED") c.hazard++;
  }
  return c;
}

export function usd(n: number, opts: { sign?: boolean } = {}) {
  const abs = Math.abs(n);
  const digits = abs > 0 && abs < 1 ? 2 : abs < 1000 ? 2 : 0;
  const s = abs < 0.01 && abs > 0 ? "<$0.01" : abs.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: digits, maximumFractionDigits: digits });
  return opts.sign && n < 0 ? `−${s}` : s;
}

export const pct = (n: number, digits = 2) => `${Math.abs(n) < 0.01 && n !== 0 ? "<0.01" : Math.abs(n).toFixed(digits)}%`;
export const bpsToPct = (bps: number) => `${Number((bps / 100).toFixed(bps >= 1000 ? 1 : 2))}%`;

export function ago(iso: string, now = Date.now()) {
  const s = Math.max(0, (now - Date.parse(iso)) / 1000);
  if (s < 90) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

/**
 * Token labels for a report. Two different tokens can share a symbol (copies of a trending
 * memecoin); those get the start of their address, so "Clavicular with Clavicular" can't happen.
 */
export function symbols(tokens: WalletAnalysis["tokens"]) {
  const count = new Map<string, number>();
  for (const t of Object.values(tokens)) count.set(t.symbol.toLowerCase(), (count.get(t.symbol.toLowerCase()) ?? 0) + 1);
  return (m: string) => {
    const t = tokens[m];
    if (!t) return `${m.slice(0, 4)}…`;
    return (count.get(t.symbol.toLowerCase()) ?? 0) > 1 ? `${t.symbol} (${m.slice(0, 4)}…)` : t.symbol;
  };
}

export function describe(row: Row, tokens: WalletAnalysis["tokens"]) {
  const sym = symbols(tokens);
  if (QUOTE_LIKE.has(row.outputMint) && !QUOTE_LIKE.has(row.inputMint)) {
    return { verb: "Sold", main: sym(row.inputMint), rest: `for ${sym(row.outputMint)}` };
  }
  return { verb: "Bought", main: sym(row.outputMint), rest: `with ${sym(row.inputMint)}` };
}

/** "on 3 Dec" or "from 2 to 4 Dec" (UTC), for the dates a report covers. */
export function dateSpan(fromMs: number, toMs: number) {
  const f = (ms: number, month: boolean) =>
    new Date(ms).toLocaleDateString("en-GB", { day: "numeric", ...(month ? { month: "short" } : {}), timeZone: "UTC" });
  const a = new Date(fromMs), b = new Date(toMs);
  if (a.toISOString().slice(0, 10) === b.toISOString().slice(0, 10)) return `on ${f(toMs, true)}`;
  const sameMonth = a.getUTCMonth() === b.getUTCMonth() && a.getUTCFullYear() === b.getUTCFullYear();
  return `from ${f(fromMs, !sameMonth)} to ${f(toMs, true)}`;
}

export const RISK_TEXT: Record<RiskWarning, { short: string; long: string }> = {
  HONEYPOT: { short: "Flagged as a honeypot", long: "CoinGecko flags it as a honeypot: selling may be blocked." },
  MINT_AUTHORITY: { short: "More can be minted", long: "Someone still holds the mint authority and can create more supply." },
  FREEZE_AUTHORITY: { short: "Can be frozen", long: "Someone still holds the freeze authority and can freeze holders' tokens." },
};

/** The token in a swap that carries the risk: what was bought, or what was sold for SOL/stablecoins. */
export const riskToken = (row: Row) => (QUOTE_LIKE.has(row.outputMint) ? row.inputMint : row.outputMint);

export const AUTHORITY_TEXT: Record<Authority, string> = { revoked: "Revoked", active: "Active", unknown: "Not reported" };

/** A slippage limit at or above this is "loose" (the engine's line, 10%). */
const LOOSE_BPS = 1000;
/** Used slippage at or above this means the price moved between the quote and the swap landing. */
const MOVED_BPS = 100;

/** The swaps that cost the most against the market, worst first. Unpriced swaps can't be ranked. */
export function worstFills(rows: Row[], n = 3): Row[] {
  return rows
    .filter((r) => r.costUsd !== null && r.costUsd >= 0.01)
    .sort((a, b) => b.costUsd! - a.costUsd!)
    .slice(0, n);
}

/**
 * Why a fill cost what it did, from the numbers alone. Each sentence states only what the data
 * shows: the market gap is fee + price impact + whatever traded ahead in the same block, so it's
 * never blamed on one of those alone, and the limit is only discussed where it was read.
 */
export function whyFill(row: Row): string[] {
  const out: string[] = [];
  const allowed = row.allowedBps, used = row.usedBps;
  if (row.sandwich) {
    out.push(
      `A bot bought just before you and sold just after, in the same block. Your share of what it took is about ${usd(row.sandwich.estLossUsd)}.`,
    );
  } else if (used !== null && allowed !== null && used >= MOVED_BPS) {
    out.push(`The price moved ${bpsToPct(used)} between your app's quote and the swap landing, and your ${bpsToPct(allowed)} limit let it through.`);
  } else if (row.costPct !== null && row.costPct >= HIGH_IMPACT_PCT) {
    out.push(
      `Your fill was ${pct(row.costPct)} worse than the pool's trades just before you: the pool's fee plus your own price impact, and anything that traded ahead of you in the same block.`,
    );
    if (used !== null && allowed !== null) {
      out.push(`Your app's quote already expected it: the fill used ${bpsToPct(used)} of your ${bpsToPct(allowed)} limit, so a tighter limit wouldn't have made it cheaper. Smaller orders move the price less.`);
    } else {
      out.push("Smaller orders move the price less.");
    }
  } else if (row.costPct !== null) {
    out.push(`${pct(row.costPct)} worse than the pool's trades just before you, under the ${HIGH_IMPACT_PCT}% where Undertow flags a swap as moving the price.`);
  }
  if (allowed !== null && allowed >= LOOSE_BPS && !row.sandwich) {
    out.push(`Your ${bpsToPct(allowed)} limit left up to ${usd((row.volumeUsd * allowed) / 10_000)} of this swap open to bots.`);
  }
  return out;
}
