import { describe, expect, it } from "vitest";
import type { TradeAutopsy } from "@/lib/engine/autopsy";
import { pricing } from "@/lib/engine/pricing";
import { rowsByTx, unpricedNote } from "@/lib/present";

const swap = (tx: string, volumeUsd: number, marketCostUsd: number | null, o: Partial<TradeAutopsy> = {}): TradeAutopsy => ({
  tx, legIndex: 0, legCount: 1, slot: 1, time: "2026-12-16T10:00:00Z", pool: "P", kind: "buy", fromToken: "A", toToken: "B", volumeUsd,
  marketCostUsd, marketCostPct: null, reference: null, quote: null, executionShortfallUsd: null, usedSlippageBps: null,
  limit: null, networkFeeUsd: 0, tipUsd: 0, feePaidByTrader: true, sandwich: null, cause: "CLEAN", ...o,
}) as TradeAutopsy;

const ref = (quality: string) => ({ reference: { price: 1, sampleSize: 3, trades: [], secondsBefore: 1, spreadPct: 1, quality } }) as unknown as Partial<TradeAutopsy>;

// The example wallet on 22 Dec 2026: the largest swap had no earlier trades in its pool.
const real = [swap("a", 1653, 7.86), swap("b", 4320, 53.48), swap("c", 9482, null), swap("d", 1734, 0.04)];

describe("cost percentage", () => {
  it("regression: an unpriced swap's volume isn't in the denominator (read 0.36% instead of 0.80%)", () => {
    const p = pricing(real);
    expect(p.pricedTrades).toBe(3);
    expect(p.pricedVolumeUsd).toBe(7707);
    expect(p.costPct).toBeCloseTo(0.8, 2);
  });

  it("leaves an unpriced swap's fees out of the percentage too", () => {
    expect(pricing([swap("a", 100, 1, { networkFeeUsd: 0.5 }), swap("b", 100, null, { networkFeeUsd: 9 })]).costPct).toBeCloseTo(1.5);
  });

  it("counts a multi-hop swap's volume once and adds its legs' costs", () => {
    expect(pricing([swap("a", 100, 1), swap("a", 99, 2, { legIndex: 1 })])).toMatchObject({ pricedTrades: 1, pricedVolumeUsd: 100, pricedCostUsd: 3 });
  });

  it("gives no percentage when nothing could be priced", () => {
    expect(pricing([swap("a", 100, null, { networkFeeUsd: 1 })]).costPct).toBeNull();
    expect(pricing([]).costPct).toBeNull();
  });
});

describe("why swaps weren't priced", () => {
  it("regression: gives the reason the row gives, not always 'moving too fast'", () => {
    const note = unpricedNote(rowsByTx(real));
    expect(note).toContain("1 of 4 couldn't be priced (no earlier trades to compare)");
    expect(note).not.toContain("too fast");
  });

  it("lists each reason once", () => {
    const note = unpricedNote(rowsByTx([swap("a", 1, null), swap("b", 1, null, ref("moving")), swap("c", 1, null, ref("moving"))]));
    expect(note).toContain("3 of 3 couldn't be priced");
    expect(note.match(/too fast/g)).toHaveLength(1);
    expect(note).toContain(" or ");
  });

  it("says nothing when every swap was priced", () => {
    expect(unpricedNote(rowsByTx([swap("a", 100, 1)]))).toBe("");
  });
});
