import { describe, expect, it } from "vitest";
import type { TradeAutopsy } from "@/lib/engine/autopsy";
import { describe as describeRow, rowsByTx, symbols } from "@/lib/present";

const SOL = "So11111111111111111111111111111111111111112";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

const leg = (o: Partial<TradeAutopsy> & { fromToken: string; toToken: string }): TradeAutopsy => ({
  tx: "TX", legIndex: 0, legCount: 1, slot: 1, time: "2026-12-06T18:53:57Z", pool: "P", kind: "sell", volumeUsd: 100,
  marketCostUsd: 0, marketCostPct: 0, reference: null, quote: null, executionShortfallUsd: null, usedSlippageBps: null,
  limit: null, networkFeeUsd: 0, tipUsd: 0, feePaidByTrader: true, sandwich: null, cause: "CLEAN", ...o,
}) as TradeAutopsy;

const tokens = {
  [SOL]: { symbol: "SOL", name: "Solana" },
  [USDC]: { symbol: "USDC", name: "USD Coin" },
  CLAUDIAmint: { symbol: "CLAUDIA", name: "Claudia" },
  OUSDmint: { symbol: "OUSD", name: "OUSD" },
  CXa1clav: { symbol: "Clavicular", name: "Clavicular" },
  GAWeclav: { symbol: "Clavicular", name: "Clavicular" },
} as Parameters<typeof describeRow>[1];

describe("report rows", () => {
  it("regression: a route with a hop CoinGecko doesn't index is labelled by its real start and end (real tx 48wvsMSX)", () => {
    // CoinGecko has CLAUDIA→SOL and USDC→OUSD; the SOL→USDC hop is missing. It was shown as "Bought OUSD with USDC".
    const legs = [
      leg({ legIndex: 0, legCount: 2, kind: "buy", fromToken: USDC, toToken: "OUSDmint", volumeUsd: 9268 }),
      leg({ legIndex: 1, legCount: 2, kind: "sell", fromToken: "CLAUDIAmint", toToken: SOL, volumeUsd: 9279, marketCostUsd: 422 }),
    ];
    const [row] = rowsByTx(legs);
    expect(row.inputMint).toBe("CLAUDIAmint");
    expect(row.outputMint).toBe("OUSDmint");
  });

  it("keeps an ordinary multi-hop label (MEME→SOL→USDC is a sell of MEME)", () => {
    const [row] = rowsByTx([
      leg({ legIndex: 0, legCount: 2, fromToken: "CLAUDIAmint", toToken: SOL }),
      leg({ legIndex: 1, legCount: 2, fromToken: SOL, toToken: USDC }),
    ]);
    expect(describeRow(row, tokens)).toMatchObject({ verb: "Sold", main: "CLAUDIA", rest: `for USDC` });
  });

  it("tells apart two tokens that share a symbol (real: Clavicular with Clavicular)", () => {
    const sym = symbols(tokens);
    expect(sym("CXa1clav")).toBe("Clavicular (CXa1…)");
    expect(sym("GAWeclav")).toBe("Clavicular (GAWe…)");
    expect(sym("CLAUDIAmint")).toBe("CLAUDIA");
  });

  it("flags a row by its own cost: legs under 3% each can add up to a swap that moved the price", () => {
    const [row] = rowsByTx([
      leg({ legIndex: 0, legCount: 2, fromToken: USDC, toToken: SOL, volumeUsd: 4643, marketCostUsd: 90, marketCostPct: 1.9 }),
      leg({ legIndex: 1, legCount: 2, fromToken: SOL, toToken: "CLAUDIAmint", volumeUsd: 4643, marketCostUsd: 92, marketCostPct: 1.98 }),
    ]);
    expect(row.costPct!).toBeGreaterThan(3);
    expect(row.cause).toBe("HIGH_IMPACT");
  });

  it("carries the used slippage only where the limit is readable", () => {
    const [withLimit] = rowsByTx([leg({ fromToken: SOL, toToken: "CLAUDIAmint", usedSlippageBps: 12, limit: { source: "dflow", allowedBps: 3500 } })]);
    expect(withLimit).toMatchObject({ usedBps: 12, allowedBps: 3500, limitSource: "dflow" });
    const [noLimit] = rowsByTx([leg({ tx: "TX2", fromToken: SOL, toToken: "CLAUDIAmint", usedSlippageBps: 300 })]);
    expect(noLimit.usedBps).toBeNull();
  });
});

import { whyFill, worstFills, type Row } from "@/lib/present";

const row = (o: Partial<Row>): Row => ({
  tx: "T", time: "2026-12-06T18:53:57Z", hops: 1, inputMint: SOL, outputMint: "CLAUDIAmint", volumeUsd: 1000,
  costUsd: 10, costPct: 1, allowedBps: null, usedBps: null, limitSource: null, sandwiched: false, sandwich: null,
  cause: "CLEAN", unpriced: null, ...o,
});

describe("worst fills", () => {
  it("ranks priced swaps by dollar cost and skips unpriced and better-than-market ones", () => {
    const rows = [
      row({ tx: "a", costUsd: 5 }), row({ tx: "b", costUsd: 422 }), row({ tx: "c", costUsd: null, costPct: null, unpriced: "thin" }),
      row({ tx: "d", costUsd: -3, costPct: -0.3 }), row({ tx: "e", costUsd: 64 }), row({ tx: "f", costUsd: 30 }),
    ];
    expect(worstFills(rows).map((r) => r.tx)).toEqual(["b", "e", "f"]);
    expect(worstFills([row({ costUsd: -1 })])).toEqual([]);
  });

  it("real shape (FxBt9, $9,279 sell, 4.55% worse, used 0% of 3.45%): blames the gap, not the limit", () => {
    const why = whyFill(row({ volumeUsd: 9279, costUsd: 422, costPct: 4.55, allowedBps: 345, usedBps: 0, cause: "HIGH_IMPACT" }));
    expect(why[0]).toContain("Your fill was 4.55% worse than the pool's trades just before you");
    expect(why[1]).toContain("used 0% of your 3.45% limit");
    expect(why[1]).toContain("wouldn't have made it cheaper");
    expect(why.join(" ")).not.toContain("open to bots"); // 3.45% isn't loose
  });

  it("real shape (7sjyX, 9.45% used of 45%): the price moved between quote and landing, and the loose limit is named", () => {
    const why = whyFill(row({ volumeUsd: 98, costUsd: 0, costPct: -0.01, allowedBps: 4500, usedBps: 945, cause: "LOOSE_SLIPPAGE" }));
    expect(why[0]).toBe("The price moved 9.45% between your app's quote and the swap landing, and your 45% limit let it through.");
    expect(why[1]).toBe("Your 45% limit left up to $44.10 of this swap open to bots.");
  });

  it("a small gap is reported against the 3% line, without blaming any one cause", () => {
    const why = whyFill(row({ costUsd: 6.26, costPct: 2.64 }));
    expect(why).toEqual(["2.64% worse than the pool's trades just before you, under the 3% where Undertow flags a swap as moving the price."]);
  });

  it("never discusses a limit it couldn't read", () => {
    const why = whyFill(row({ costUsd: 64, costPct: 6.4, cause: "HIGH_IMPACT" }));
    expect(why.join(" ")).not.toMatch(/limit/);
    expect(why[1]).toBe("Smaller orders move the price less.");
  });

  it("a sandwich is explained by the bot, with the estimated loss", () => {
    const why = whyFill(row({ sandwiched: true, cause: "SANDWICHED", sandwich: { estLossUsd: 12.5, botGainUsd: 20, victims: 2, frontTx: "f", backTx: "b" } }));
    expect(why).toEqual(["A bot bought just before you and sold just after, in the same block. Your share of what it took is about $12.50."]);
  });
});
