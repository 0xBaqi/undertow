// Market reference: what the token was trading at in the same pool just BEFORE the user's swap.
// Using only earlier slots keeps the user's own price impact and any sandwich back-run out of it.

import type { CgTrade } from "../sources/coingecko";

/** Quote units per 1 traded token, from the trade's own amounts (no price-field ambiguity). */
export function quotePerToken(t: CgTrade): number {
  const a = t.attributes;
  const from = Number(a.from_token_amount);
  const to = Number(a.to_token_amount);
  if (!(from > 0 && to > 0)) return NaN;
  // buy: spent quote (from) for token (to). sell: spent token (from) for quote (to).
  return a.kind === "buy" ? from / to : to / from;
}

export type MarketReference = {
  price: number; // quote per token
  sampleSize: number;
  trades: string[]; // tx hashes used, so every reference can be checked
  secondsBefore: number; // age of the oldest sample relative to the user's trade
  /** (highest − lowest sample price) / reference, % — how much the market moved within the samples */
  spreadPct: number;
  /** whether the reference is good enough to price the swap against (see referenceQuality) */
  quality: ReferenceQuality;
};

export type ReferenceQuality = "ok" | "thin" | "stale" | "moving";

/**
 * Whether a reference can price a swap. Decided from the reference alone, never from the result,
 * so dropping the ones that fail can't push the totals either way. In fast memecoins a thin or
 * old reference mostly measures how far the price drifted, not how well the swap filled.
 */
export const REFERENCE_RULES = { minSamples: 3, maxAgeSec: 60, maxSpreadPct: 6 };
export function referenceQuality(r: { sampleSize: number; secondsBefore: number; spreadPct: number }): ReferenceQuality {
  if (r.sampleSize < REFERENCE_RULES.minSamples) return "thin";
  if (r.secondsBefore > REFERENCE_RULES.maxAgeSec) return "stale";
  if (r.spreadPct > REFERENCE_RULES.maxSpreadPct) return "moving";
  return "ok";
}

export function marketReference(
  user: CgTrade,
  poolTrades: CgTrade[],
  opts: { maxSamples?: number; maxAgeSec?: number } = {},
): MarketReference | null {
  const { maxSamples = 5, maxAgeSec = 120 } = opts;
  const slot = user.attributes.block_number;
  const ts = Date.parse(user.attributes.block_timestamp) / 1000;
  const signer = user.attributes.tx_from_address;

  const before = poolTrades
    .filter((t) => {
      const a = t.attributes;
      if (a.block_number >= slot) return false;
      if (a.is_anomalous) return false;
      if (a.tx_from_address === signer) return false;
      const age = ts - Date.parse(a.block_timestamp) / 1000;
      return age >= 0 && age <= maxAgeSec && Number.isFinite(quotePerToken(t));
    })
    .sort((x, y) => y.attributes.block_number - x.attributes.block_number)
    .slice(0, maxSamples);

  if (before.length === 0) return null;
  const prices = before.map(quotePerToken).sort((a, b) => a - b);
  const mid = Math.floor(prices.length / 2);
  const price = prices.length % 2 ? prices[mid] : (prices[mid - 1] + prices[mid]) / 2;
  const oldest = Math.min(...before.map((t) => Date.parse(t.attributes.block_timestamp) / 1000));
  const spreadPct = ((prices[prices.length - 1] - prices[0]) / price) * 100;
  const ref = { price, sampleSize: before.length, trades: before.map((t) => t.attributes.tx_hash), secondsBefore: ts - oldest, spreadPct };
  return { ...ref, quality: referenceQuality(ref) };
}

/**
 * How much worse than the market reference the user filled, in quote units (positive = cost).
 * Covers pool fee + price impact + any MEV + slippage combined.
 */
export function costVsMarket(user: CgTrade, refPrice: number): number {
  const a = user.attributes;
  const from = Number(a.from_token_amount);
  const to = Number(a.to_token_amount);
  return a.kind === "buy" ? from - to * refPrice : from * refPrice - to;
}

/** USD value of 1 quote unit at the time of the trade. */
export function quoteUsd(user: CgTrade): number {
  const a = user.attributes;
  return Number(a.kind === "buy" ? a.price_from_in_usd : a.price_to_in_usd);
}
