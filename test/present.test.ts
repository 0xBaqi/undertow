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
