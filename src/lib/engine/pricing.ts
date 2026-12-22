import type { TradeAutopsy } from "./autopsy";

export type Pricing = {
  /** transactions whose fill could be priced (a trustworthy market reference, or a confirmed sandwich) */
  pricedTrades: number;
  /** volume of those transactions only */
  pricedVolumeUsd: number;
  /** what those transactions cost: fills against the market, sandwich losses, and their own fees and tips */
  pricedCostUsd: number;
  /** pricedCostUsd as a % of pricedVolumeUsd; null when nothing could be priced */
  costPct: number | null;
};

/**
 * The cost percentage, over the swaps that could be priced. A swap with no market reference has an
 * unknown cost, so its volume must stay out of the denominator too: counting it would read as a
 * free fill and make every total look cheaper than it was.
 */
export function pricing(trades: TradeAutopsy[]): Pricing {
  const byTx = new Map<string, { volume: number; cost: number; fees: number; priced: boolean }>();
  for (const t of trades) {
    const e = byTx.get(t.tx) ?? { volume: 0, cost: 0, fees: 0, priced: false };
    // Legs of a multi-hop swap move the same money, so the swap's volume is its largest leg.
    e.volume = Math.max(e.volume, t.volumeUsd);
    e.fees += t.networkFeeUsd + t.tipUsd;
    if (t.cause === "SANDWICHED" && t.sandwich?.estimatedLossUsd !== undefined) {
      e.cost += Math.max(0, t.sandwich.estimatedLossUsd);
      e.priced = true;
    } else if (t.marketCostUsd !== null) {
      e.cost += t.marketCostUsd;
      e.priced = true;
    }
    byTx.set(t.tx, e);
  }
  const priced = [...byTx.values()].filter((e) => e.priced);
  const pricedVolumeUsd = priced.reduce((a, e) => a + e.volume, 0);
  const pricedCostUsd = priced.reduce((a, e) => a + e.cost + e.fees, 0);
  return {
    pricedTrades: priced.length,
    pricedVolumeUsd,
    pricedCostUsd,
    costPct: pricedVolumeUsd > 0 ? (pricedCostUsd / pricedVolumeUsd) * 100 : null,
  };
}
