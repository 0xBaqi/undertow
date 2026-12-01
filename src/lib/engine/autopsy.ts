// Per-trade autopsy and wallet summary.
// Every figure carries its inputs so the UI can show where it came from.

import type { CgTrade } from "../sources/coingecko";
import type { RpcTransaction } from "../sources/solana";
import { findJupiterSwap, type JupiterSwap } from "./jupiter";
import { costVsMarket, marketReference, quoteUsd, type MarketReference } from "./market";
import { detectSandwich, type Sandwich } from "./sandwich";
import { ownerMintDelta, txCosts, WSOL } from "./txcosts";

export type Cause = "SANDWICHED" | "HIGH_IMPACT" | "LOOSE_SLIPPAGE" | "FAILED" | "CLEAN";

export type TradeAutopsy = {
  tx: string;
  slot: number;
  time: string;
  pool?: string;
  kind: "buy" | "sell";
  volumeUsd: number;
  /** Worse-than-market fill vs the pool's pre-trade price (fee + impact + MEV + slippage). */
  marketCostUsd: number | null;
  marketCostPct: number | null;
  reference: MarketReference | null;
  /** From the Jupiter instruction, when the swap went through Jupiter. */
  jupiter: JupiterSwap | null;
  /** Received less than quoted (exact-in), in USD. Negative = got more than quoted. */
  executionShortfallUsd: number | null;
  /** Slippage the fill actually used, in bps of the quote. */
  usedSlippageBps: number | null;
  networkFeeUsd: number;
  tipUsd: number;
  sandwich: Sandwich | null;
  cause: Cause;
};

export type AutopsyInput = {
  trade: CgTrade;
  poolTrades: CgTrade[];
  tx: RpcTransaction | null;
  blockOrder?: string[];
  /** SOL/USD at trade time. Taken from the trade itself when SOL is one side. */
  solUsd?: number;
};

const LOOSE_SLIPPAGE_BPS = 1000; // 10%: allowed, whether or not it was used
const HIGH_IMPACT_PCT = 3;

function solUsdFrom(t: CgTrade): number | undefined {
  const a = t.attributes;
  if (a.from_token_address === WSOL) return Number(a.price_from_in_usd);
  if (a.to_token_address === WSOL) return Number(a.price_to_in_usd);
  return undefined;
}

export function autopsyTrade({ trade, poolTrades, tx, blockOrder, solUsd }: AutopsyInput): TradeAutopsy {
  const a = trade.attributes;
  const volumeUsd = Number(a.volume_in_usd);
  const sol = solUsdFrom(trade) ?? solUsd ?? 0;

  const reference = marketReference(trade, poolTrades);
  let marketCostUsd: number | null = null;
  let marketCostPct: number | null = null;
  if (reference) {
    marketCostUsd = costVsMarket(trade, reference.price) * quoteUsd(trade);
    marketCostPct = volumeUsd > 0 ? (marketCostUsd / volumeUsd) * 100 : null;
  }

  const jupiter = tx ? findJupiterSwap(tx) : null;
  let executionShortfallUsd: number | null = null;
  let usedSlippageBps: number | null = null;
  if (tx && jupiter && !jupiter.exactOut && jupiter.quotedAmount > 0n) {
    const signer = tx.transaction.message.accountKeys[0];
    const received = ownerMintDelta(tx, signer, a.to_token_address);
    if (received > 0n) {
      const shortfallRaw = jupiter.quotedAmount - received;
      const frac = Number(shortfallRaw) / Number(jupiter.quotedAmount);
      usedSlippageBps = Math.max(0, Math.round(frac * 10_000));
      executionShortfallUsd = frac * Number(a.to_token_amount) * Number(a.price_to_in_usd);
    }
  }

  const costs = tx ? txCosts(tx) : { networkFeeLamports: 0, tipLamports: 0, failed: false };
  const sandwich = detectSandwich(trade, poolTrades, blockOrder);

  let cause: Cause = "CLEAN";
  if (costs.failed) cause = "FAILED";
  else if (sandwich?.confirmed) cause = "SANDWICHED";
  else if (marketCostPct !== null && marketCostPct >= HIGH_IMPACT_PCT) cause = "HIGH_IMPACT";
  else if (jupiter && jupiter.slippageBps >= LOOSE_SLIPPAGE_BPS) cause = "LOOSE_SLIPPAGE";

  return {
    tx: a.tx_hash,
    slot: a.block_number,
    time: a.block_timestamp,
    pool: a.pool_address,
    kind: a.kind,
    volumeUsd,
    marketCostUsd,
    marketCostPct,
    reference,
    jupiter,
    executionShortfallUsd,
    usedSlippageBps,
    networkFeeUsd: (costs.networkFeeLamports / 1e9) * sol,
    tipUsd: (costs.tipLamports / 1e9) * sol,
    sandwich,
    cause,
  };
}

export type WalletSummary = {
  trades: number;
  volumeUsd: number;
  marketCostUsd: number;
  sandwichCostUsd: number;
  feesUsd: number;
  tipsUsd: number;
  totalCostUsd: number;
  sandwichedCount: number;
  causes: Record<Cause, number>;
  slippage: {
    /** median slippage the user allowed across decoded Jupiter swaps */
    typicalAllowedBps: number | null;
    /** 90th percentile of slippage actually used on clean fills */
    p90UsedBps: number | null;
    /** a setting that would have filled ~90% of clean trades */
    suggestedBps: number | null;
  };
};

const pct = (xs: number[], p: number) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))];
};

export function summarize(autopsies: TradeAutopsy[]): WalletSummary {
  const causes: Record<Cause, number> = { SANDWICHED: 0, HIGH_IMPACT: 0, LOOSE_SLIPPAGE: 0, FAILED: 0, CLEAN: 0 };
  let volumeUsd = 0, marketCostUsd = 0, sandwichCostUsd = 0, feesUsd = 0, tipsUsd = 0;
  const allowed: number[] = [];
  const usedClean: number[] = [];

  for (const t of autopsies) {
    causes[t.cause]++;
    volumeUsd += t.volumeUsd;
    if (t.marketCostUsd !== null && t.marketCostUsd > 0) marketCostUsd += t.marketCostUsd;
    if (t.cause === "SANDWICHED") sandwichCostUsd += Math.max(0, t.executionShortfallUsd ?? t.marketCostUsd ?? 0);
    feesUsd += t.networkFeeUsd;
    tipsUsd += t.tipUsd;
    if (t.jupiter) allowed.push(t.jupiter.slippageBps);
    if (t.usedSlippageBps !== null && t.cause !== "SANDWICHED" && t.cause !== "FAILED") usedClean.push(t.usedSlippageBps);
  }

  const p90 = pct(usedClean, 0.9);
  // Round up to the next 50 bps, never below 50 bps (0.5%).
  const suggested = p90 === null ? null : Math.max(50, Math.ceil((p90 * 1.5) / 50) * 50);

  return {
    trades: autopsies.length,
    volumeUsd,
    marketCostUsd,
    sandwichCostUsd,
    feesUsd,
    tipsUsd,
    // Sandwich cost is already inside market cost; don't count it twice.
    totalCostUsd: marketCostUsd + feesUsd + tipsUsd,
    sandwichedCount: causes.SANDWICHED,
    causes,
    slippage: { typicalAllowedBps: pct(allowed, 0.5), p90UsedBps: p90, suggestedBps: suggested },
  };
}
