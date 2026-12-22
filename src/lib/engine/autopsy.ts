// Per-trade autopsy and wallet summary.
// Every figure carries its inputs so the UI can show where it came from.

import { pricing } from "./pricing";
import type { CgTrade } from "../sources/coingecko";
import type { RpcTransaction } from "../sources/solana";
import { findRouterQuote, type RouterQuote, type RouterSource } from "./routers";
import { HIGH_IMPACT_PCT, MIN_MEASURED, MIN_SUGGEST_BPS } from "./thresholds";
import { findPumpSwap, limitPrice, mintDecimals } from "./pumpswap";
import { costVsMarket, marketReference, quoteUsd, type MarketReference } from "./market";
import { detectSandwich, type Sandwich } from "./sandwich";
import { txCosts, WSOL } from "./txcosts";

export type Cause = "SANDWICHED" | "HIGH_IMPACT" | "LOOSE_SLIPPAGE" | "FAILED" | "CLEAN";

export type TradeAutopsy = {
  tx: string;
  /** Position of this leg within a multi-hop swap, and how many legs the tx has. */
  legIndex: number;
  legCount: number;
  slot: number;
  time: string;
  pool?: string;
  kind: "buy" | "sell";
  fromToken: string;
  toToken: string;
  volumeUsd: number;
  /** Worse-than-market fill vs the pool's pre-trade price (fee + impact + MEV + slippage). */
  marketCostUsd: number | null;
  marketCostPct: number | null;
  reference: MarketReference | null;
  /** From the Jupiter instruction, when the swap went through Jupiter. */
  /** the router's quote and limit (Jupiter, OKX or DFlow), when the swap went through one we can read */
  quote: RouterQuote | null;
  /** Received less than quoted (exact-in), in USD. Negative = got more than quoted. */
  executionShortfallUsd: number | null;
  /** Slippage the fill actually used, in bps of the quote. */
  usedSlippageBps: number | null;
  /**
   * The slippage the user allowed, when it can be read on-chain.
   * jupiter/okx/dflow: relative to the router's quote. pumpswap: worst accepted price vs the market reference.
   * null: the limit lives in the trading app/router and isn't visible.
   */
  limit: { source: RouterSource | "pumpswap"; allowedBps: number } | null;
  networkFeeUsd: number;
  tipUsd: number;
  /** false when a relayer or app paid the network fee for the trader */
  feePaidByTrader: boolean;
  sandwich: Sandwich | null;
  /**
   * Whether the sandwich check could run, and whether anyone else traded this pool in the same
   * block (the only case where a sandwich is possible). Missing on reports cached before it existed.
   */
  sandwichCheck?: { checked: boolean; sharedBlock: boolean };
  cause: Cause;
};

export type AutopsyInput = {
  trade: CgTrade;
  poolTrades: CgTrade[];
  tx: RpcTransaction | null;
  blockOrder?: string[];
  /** SOL/USD at trade time. Taken from the trade itself when SOL is one side. */
  solUsd?: number;
  /**
   * Multi-hop swaps (token -> SOL -> USDC) show up as one CoinGecko trade per leg, all in one tx.
   * Fees, tips and the quote check belong to the tx, so they're attributed to leg 0 only.
   */
  leg?: Leg;
};

/**
 * ambiguous: the legs end in more than one token. A Jupiter route has one output, so CoinGecko's
 * legs don't describe the quoted route and the quote can't be checked against them.
 */
export type Leg = {
  index: number;
  count: number;
  outputMint: string;
  /** every final leg's output in outputMint: a split route rejoins into the same token in several legs */
  outputAmounts: string[];
  ambiguous?: boolean;
};

/** Group a wallet's trades into transactions and describe each leg. */
export function legsByTx(trades: CgTrade[]): Map<string, Leg> {
  const groups = new Map<string, CgTrade[]>();
  for (const t of trades) groups.set(t.attributes.tx_hash, [...(groups.get(t.attributes.tx_hash) ?? []), t]);
  const out = new Map<string, Leg>();
  for (const legs of groups.values()) {
    // Final output: a leg's output that no other leg spends.
    const spent = new Set(legs.map((l) => l.attributes.from_token_address));
    const finals = legs.filter((l) => !spent.has(l.attributes.to_token_address));
    const final = finals[0] ?? legs[legs.length - 1];
    const ambiguous = new Set(finals.map((l) => l.attributes.to_token_address)).size > 1;
    const outputMint = final.attributes.to_token_address;
    const outputAmounts = finals.length
      ? finals.filter((l) => l.attributes.to_token_address === outputMint).map((l) => l.attributes.to_token_amount)
      : [final.attributes.to_token_amount];
    legs.forEach((l, i) =>
      out.set(l.id, {
        index: i, count: legs.length, outputMint, outputAmounts,
        ...(ambiguous ? { ambiguous } : {}),
      }),
    );
  }
  return out;
}

/** Decimal string -> raw integer units, without float rounding. */
export function toRaw(amount: string, decimals: number): bigint {
  const [whole, frac = ""] = amount.split(".");
  return BigInt(whole || "0") * 10n ** BigInt(decimals) + BigInt((frac + "0".repeat(decimals)).slice(0, decimals) || "0");
}

const LOOSE_SLIPPAGE_BPS = 1000; // 10%: allowed, whether or not it was used
const PLAUSIBLE_LIMIT_BPS = 5000; // above 50% we assume the router, not the user, set it
const MAX_ABOVE_QUOTE = 0.05; // fills rarely beat Jupiter's quote by more than a few percent

function solUsdFrom(t: CgTrade): number | undefined {
  const a = t.attributes;
  if (a.from_token_address === WSOL) return Number(a.price_from_in_usd);
  if (a.to_token_address === WSOL) return Number(a.price_to_in_usd);
  return undefined;
}

export function autopsyTrade({ trade, poolTrades, tx, blockOrder, solUsd, leg }: AutopsyInput): TradeAutopsy {
  const a = trade.attributes;
  const primary = !leg || leg.index === 0;
  const outputMint = leg?.outputMint ?? a.to_token_address;
  const outputAmounts = leg?.outputAmounts ?? [a.to_token_amount];
  const volumeUsd = Number(a.volume_in_usd);
  const sol = solUsdFrom(trade) ?? solUsd ?? 0;

  const reference = marketReference(trade, poolTrades);
  let marketCostUsd: number | null = null;
  let marketCostPct: number | null = null;
  // A swap is priced against the market only when the reference is trustworthy (market.ts).
  if (reference?.quality === "ok") {
    marketCostUsd = costVsMarket(trade, reference.price) * quoteUsd(trade);
    marketCostPct = volumeUsd > 0 ? (marketCostUsd / volumeUsd) * 100 : null;
  }

  const quote = tx ? findRouterQuote(tx) : null;
  let executionShortfallUsd: number | null = null;
  let usedSlippageBps: number | null = null;
  // The trader is CoinGecko's tx_from_address, not necessarily the fee payer: gasless apps and
  // relayers sign first and pay the fee on the trader's behalf.
  const trader = a.tx_from_address;
  if (primary && !leg?.ambiguous && tx && quote && !quote.exactOut && quote.quotedAmount > 0n) {
    // What the swap produced, as recorded by CoinGecko. Balance changes can't be used: apps may
    // forward the output (swap-and-send) or take a fee from it after the swap.
    const decimals = mintDecimals(tx, outputMint);
    const received = decimals === null ? 0n : outputAmounts.reduce((sum, x) => sum + toRaw(x, decimals), 0n);
    if (received > 0n) {
      const shortfallRaw = quote.quotedAmount - received;
      const frac = Number(shortfallRaw) / Number(quote.quotedAmount);
      const used = Math.max(0, Math.round(frac * 10_000));
      // The router rejects fills worse than the allowed slippage, so a larger "used" figure means the
      // output went somewhere we can't attribute (e.g. forwarded on). Don't show a wrong number.
      // The same goes the other way: a fill far above the quote means we matched the wrong output.
      if (used <= quote.slippageBps + 5 && frac >= -MAX_ABOVE_QUOTE) {
        usedSlippageBps = used;
        // Value the shortfall at this leg's USD size (all legs of a route carry ~the same value).
        executionShortfallUsd = frac * volumeUsd;
      }
    }
  }

  let limit: TradeAutopsy["limit"] = null;
  if (quote) {
    limit = { source: quote.source, allowedBps: quote.slippageBps };
  } else if (tx) {
    const pump = findPumpSwap(tx);
    if (pump) {
      const buy = a.kind === "buy";
      const base = buy ? a.to_token_address : a.from_token_address;
      const quote = buy ? a.from_token_address : a.to_token_address;
      const lim = limitPrice(tx, pump, base, quote);
      // The limit is measured against the reference too, so it needs a trustworthy one.
      const ref = reference?.quality === "ok" ? reference.price : undefined;
      if (lim !== null && ref && ref > 0) {
        const allowedBps = Math.round((buy ? lim / ref - 1 : 1 - lim / ref) * 10_000);
        // Routers that call PumpSwap internally often pass a zero/near-zero limit and enforce
        // slippage themselves. Those aren't the user's setting, so only plausible limits count.
        if (allowedBps >= 0 && allowedBps < PLAUSIBLE_LIMIT_BPS) limit = { source: "pumpswap", allowedBps };
      }
      if (usedSlippageBps === null && marketCostPct !== null) usedSlippageBps = Math.max(0, Math.round(marketCostPct * 100));
    }
  }

  const txc = tx ? txCosts(tx) : null;
  // Fees and tips count only when the trader paid them, and only once per transaction.
  const paidByTrader = !!txc && txc.signer === trader;
  const costs = txc && primary && paidByTrader ? txc : { networkFeeLamports: 0, tipLamports: 0, failed: !!txc?.failed };
  const sandwich = detectSandwich(trade, poolTrades, blockOrder);
  // Checked = the pool's trades came back, and when others traded in the same block, the block
  // order did too (without it a wrap can't be confirmed either way).
  const sharedBlock = poolTrades.some((t) => t.attributes.block_number === a.block_number && t.attributes.tx_from_address !== a.tx_from_address);
  const sandwichCheck = { checked: poolTrades.length > 0 && (!sharedBlock || !!blockOrder), sharedBlock };

  let cause: Cause = "CLEAN";
  if (costs.failed) cause = "FAILED";
  else if (sandwich?.confirmed) cause = "SANDWICHED";
  else if (marketCostPct !== null && marketCostPct >= HIGH_IMPACT_PCT) cause = "HIGH_IMPACT";
  else if (limit && limit.allowedBps >= LOOSE_SLIPPAGE_BPS) cause = "LOOSE_SLIPPAGE";

  return {
    tx: a.tx_hash,
    legIndex: leg?.index ?? 0,
    legCount: leg?.count ?? 1,
    slot: a.block_number,
    time: a.block_timestamp,
    pool: a.pool_address,
    kind: a.kind,
    fromToken: a.from_token_address,
    toToken: a.to_token_address,
    volumeUsd,
    marketCostUsd,
    marketCostPct,
    reference,
    quote,
    executionShortfallUsd,
    usedSlippageBps,
    limit,
    networkFeeUsd: (costs.networkFeeLamports / 1e9) * sol,
    tipUsd: (costs.tipLamports / 1e9) * sol,
    feePaidByTrader: paidByTrader,
    sandwich,
    sandwichCheck,
    cause,
  };
}

export type WalletSummary = {
  /** unique transactions (multi-hop legs counted once) */
  trades: number;
  /** transactions whose fill could be priced (a trustworthy market reference, or a confirmed sandwich) */
  pricedTrades: number;
  volumeUsd: number;
  /** volume of the priced transactions, and their cost as a % of it (see engine/pricing.ts); missing on reports recorded before 22 Dec 2026 */
  pricedVolumeUsd?: number;
  costPct?: number | null;
  /** net of worse and better fills: the market reference is noisy both ways, so both count */
  marketCostUsd: number;
  /** sum of fills worse than the market (>= 0) */
  worseFillsUsd: number;
  /** sum of fills better than the market (<= 0) */
  betterFillsUsd: number;
  sandwichCostUsd: number;
  feesUsd: number;
  tipsUsd: number;
  totalCostUsd: number;
  sandwichedCount: number;
  /** per transaction: sandwich check ran on every leg; shared a block with other traders; wrapped but failed a check */
  sandwichCheck: { checked: number; sharedBlock: number; nearMisses: number };
  causes: Record<Cause, number>;
  /**
   * How much of these swaps the slippage limits left open: size × allowed slippage, the most a bot
   * could take before the swap fails. A ceiling, not a loss. Only swaps whose limit is readable.
   */
  exposure: {
    swaps: number;
    atLimitUsd: number;
    /** the same swaps, capped at the suggested setting */
    atSuggestedUsd: number | null;
    /** of the swaps whose used slippage is known, how many fit inside the suggested setting */
    measured: number;
    wouldFill: number;
  };
  slippage: {
    /** median slippage the user allowed, across swaps where the limit is visible on-chain */
    typicalAllowedBps: number | null;
    /** 90th percentile of slippage actually used, on clean fills whose limit is readable */
    p90UsedBps: number | null;
    /** a setting that would have filled ~90% of clean trades; null with fewer than MIN_MEASURED fills */
    suggestedBps: number | null;
    /** how many fills with a readable limit had their used slippage measured */
    measured: number;
  };
};


const pct = (xs: number[], p: number) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))];
};

export function summarize(autopsies: TradeAutopsy[]): WalletSummary {
  const causes: Record<Cause, number> = { SANDWICHED: 0, HIGH_IMPACT: 0, LOOSE_SLIPPAGE: 0, FAILED: 0, CLEAN: 0 };
  let volumeUsd = 0, worseFillsUsd = 0, betterFillsUsd = 0, sandwichCostUsd = 0, feesUsd = 0, tipsUsd = 0;
  const allowed: number[] = [];
  const usedClean: number[] = [];

  // One entry per transaction: multi-hop legs share fees, volume and slippage settings.
  const txVolume = new Map<string, number>();
  const txCause = new Map<string, Cause>();
  const priced = new Set<string>();
  const limited: { tx: string; allowedBps: number; usedBps: number | null }[] = [];
  const rank: Cause[] = ["SANDWICHED", "FAILED", "HIGH_IMPACT", "LOOSE_SLIPPAGE", "CLEAN"];

  for (const t of autopsies) {
    if (t.cause === "SANDWICHED" && t.sandwich?.estimatedLossUsd !== undefined) {
      // For a sandwiched swap the pre-trade market comparison is unreliable (the price is being
      // moved on purpose), so its cost is the estimated share of what the attacker took instead.
      sandwichCostUsd += Math.max(0, t.sandwich.estimatedLossUsd);
      priced.add(t.tx);
    } else if (t.marketCostUsd !== null) {
      // Each leg is compared with its own pool, so legs add up. Better fills count too: the
      // reference is a median of nearby trades, so it misses in both directions. Summing only the
      // misses that look like costs would push every total up.
      priced.add(t.tx);
      if (t.marketCostUsd > 0) worseFillsUsd += t.marketCostUsd;
      else betterFillsUsd += t.marketCostUsd;
    }
    feesUsd += t.networkFeeUsd; // zero on non-primary legs
    tipsUsd += t.tipUsd;
    txVolume.set(t.tx, Math.max(txVolume.get(t.tx) ?? 0, t.volumeUsd));
    const prev = txCause.get(t.tx);
    if (!prev || rank.indexOf(t.cause) < rank.indexOf(prev)) txCause.set(t.tx, t.cause);
    if (t.legIndex === 0) {
      if (t.limit) {
        allowed.push(t.limit.allowedBps);
        const clean = t.cause !== "SANDWICHED" && t.cause !== "FAILED";
        limited.push({ tx: t.tx, allowedBps: t.limit.allowedBps, usedBps: clean ? t.usedSlippageBps : null });
      }
      // "Needed" comes from the same swaps as "allowed" (a readable limit), so the two compare like with like.
      if (t.limit && t.usedSlippageBps !== null && t.cause !== "SANDWICHED" && t.cause !== "FAILED") usedClean.push(t.usedSlippageBps);
    }
  }
  for (const v of txVolume.values()) volumeUsd += v;
  for (const c of txCause.values()) causes[c]++;

  const marketCostUsd = worseFillsUsd + betterFillsUsd;
  const p90 = pct(usedClean, 0.9);
  // Round up to the next 50 bps, never below 50 bps (0.5%).
  const typicalAllowedBps = pct(allowed, 0.5);
  const raw = p90 === null || usedClean.length < MIN_MEASURED ? null : Math.max(MIN_SUGGEST_BPS, Math.ceil((p90 * 1.5) / 50) * 50);
  // Only a setting tighter than what the user already allows is advice.
  const suggested = raw !== null && (typicalAllowedBps === null || raw < typicalAllowedBps) ? raw : null;

  let atLimitUsd = 0, atSuggestedUsd = 0, measured = 0, wouldFill = 0;
  for (const l of limited) {
    const vol = txVolume.get(l.tx) ?? 0;
    atLimitUsd += (vol * l.allowedBps) / 10_000;
    if (suggested !== null) atSuggestedUsd += (vol * Math.min(l.allowedBps, suggested)) / 10_000;
    if (l.usedBps !== null && suggested !== null) {
      measured++;
      if (l.usedBps <= suggested) wouldFill++;
    }
  }

  // Sandwich check per transaction: checked only if every leg was; a near miss is a wrap by one
  // wallet in matching size that failed block order or profit, so it isn't counted as a sandwich.
  const unchecked = new Set<string>(), shared = new Set<string>(), near = new Set<string>();
  for (const t of autopsies) {
    if (!t.sandwichCheck?.checked) unchecked.add(t.tx);
    if (t.sandwichCheck?.sharedBlock) shared.add(t.tx);
    if (t.sandwich && !t.sandwich.confirmed) near.add(t.tx);
  }

  const price = pricing(autopsies);
  return {
    trades: txVolume.size,
    pricedTrades: priced.size,
    volumeUsd,
    pricedVolumeUsd: price.pricedVolumeUsd,
    costPct: price.costPct,
    marketCostUsd,
    worseFillsUsd,
    betterFillsUsd,
    sandwichCostUsd,
    feesUsd,
    tipsUsd,
    // Sandwiched swaps contribute their sandwich loss instead of a market cost, so nothing is counted twice.
    // Can be negative: a wallet whose fills beat the market by more than it paid in fees.
    totalCostUsd: marketCostUsd + sandwichCostUsd + feesUsd + tipsUsd,
    sandwichedCount: causes.SANDWICHED, // transactions, not legs
    sandwichCheck: { checked: txVolume.size - unchecked.size, sharedBlock: shared.size, nearMisses: near.size },
    causes,
    exposure: { swaps: limited.length, atLimitUsd, atSuggestedUsd: suggested === null ? null : atSuggestedUsd, measured, wouldFill },
    slippage: { typicalAllowedBps, p90UsedBps: p90, suggestedBps: suggested, measured: usedClean.length },
  };
}
