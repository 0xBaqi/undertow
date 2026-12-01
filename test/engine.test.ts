import { describe, expect, it } from "vitest";
import poolFixture from "./fixtures/pool-trades-claudia.json";
import txFixture from "./fixtures/jupiter-txs.json";
import blockFixture from "./fixtures/block-476334932-signatures.json";
import type { CgTrade } from "@/lib/sources/coingecko";
import type { RpcTransaction } from "@/lib/sources/solana";
import { findJupiterSwap } from "@/lib/engine/jupiter";
import { ownerMintDelta, txCosts } from "@/lib/engine/txcosts";
import { marketReference, quotePerToken } from "@/lib/engine/market";
import { detectSandwich } from "@/lib/engine/sandwich";
import { autopsyTrade, summarize } from "@/lib/engine/autopsy";

// Real data: CLAUDIA/SOL pumpswap pool trades and two real Jupiter swaps from it (1 Dec 2026).
const poolTrades = (poolFixture as { data: CgTrade[] }).data;
const txs = txFixture as unknown as Record<string, RpcTransaction>;
const ROUTE_V1 = Object.keys(txs).find((k) => k.startsWith("3BkS5SBb"))!;
const ROUTE_V2 = Object.keys(txs).find((k) => k.startsWith("2ozCTFvS"))!;
const tradeFor = (sig: string) => poolTrades.find((t) => t.attributes.tx_hash === sig)!;

describe("Jupiter decoding (real transactions)", () => {
  it("decodes a v1 route: quoted output and 15% slippage allowed", () => {
    const j = findJupiterSwap(txs[ROUTE_V1])!;
    expect(j.instruction).toBe("route");
    expect(j.fixedAmount).toBe(10_000_000n);
    expect(j.quotedAmount).toBe(54_158_042n);
    expect(j.slippageBps).toBe(1500);
  });

  it("decodes a route_v2: fixed fields at the front", () => {
    const j = findJupiterSwap(txs[ROUTE_V2])!;
    expect(j.instruction).toBe("route_v2");
    expect(j.fixedAmount).toBe(120_000_000n);
    expect(j.quotedAmount).toBe(650_285_752n);
    expect(j.slippageBps).toBe(500);
    expect(j.platformFeeBps).toBe(10);
  });

  it("actual received stays within the allowed slippage of the quote", () => {
    for (const sig of [ROUTE_V1, ROUTE_V2]) {
      const tx = txs[sig];
      const j = findJupiterSwap(tx)!;
      const trade = tradeFor(sig);
      const received = ownerMintDelta(tx, txCosts(tx).signer, trade.attributes.to_token_address);
      const minOut = (j.quotedAmount * BigInt(10_000 - j.slippageBps)) / 10_000n;
      expect(received).toBeGreaterThanOrEqual(minOut);
      // and matches what CoinGecko recorded, in raw units (6 decimals for this token)
      expect(Number(received) / 1e6).toBeCloseTo(Number(trade.attributes.to_token_amount), 3);
    }
  });
});

describe("market reference", () => {
  it("uses only earlier slots and lands near the trade's own price", () => {
    const user = tradeFor(ROUTE_V2);
    const ref = marketReference(user, poolTrades)!;
    expect(ref).not.toBeNull();
    expect(ref.sampleSize).toBeGreaterThan(0);
    for (const sig of ref.trades) {
      expect(tradeFor(sig).attributes.block_number).toBeLessThan(user.attributes.block_number);
    }
    const own = quotePerToken(user);
    expect(Math.abs(own - ref.price) / ref.price).toBeLessThan(0.2);
  });
});

describe("sandwich detection", () => {
  // Real block order for slot 476334932: tXpQ… at 103, 5tmr… at 105, 2Gnk… at 452.
  const order = (blockFixture as { result: { signatures: string[] } }).result.signatures;
  const sig = (p: string) => order.find((s) => s.startsWith(p))!;
  const mk = (tx: string, from: string, kind: "buy" | "sell"): CgTrade => ({
    id: tx,
    type: "trade",
    attributes: {
      ...poolTrades[0].attributes,
      block_number: 476334932,
      tx_hash: tx,
      tx_from_address: from,
      kind,
    },
  });

  it("confirms buy-before / sell-after by the same wallet around the user", () => {
    const user = mk(sig("5tmr2Eyv"), "VICTIM", "buy");
    const pool = [mk(sig("tXpQSfPK"), "BOT", "buy"), user, mk(sig("2GnKqydG"), "BOT", "sell")];
    const s = detectSandwich(user, pool, order)!;
    expect(s.confirmed).toBe(true);
    expect(s.attacker).toBe("BOT");
  });

  it("does not confirm when the order doesn't wrap the user", () => {
    const user = mk(sig("2GnKqydG"), "VICTIM", "buy"); // user is last
    const pool = [mk(sig("tXpQSfPK"), "BOT", "buy"), mk(sig("5tmr2Eyv"), "BOT", "sell"), user];
    expect(detectSandwich(user, pool, order)).toBeNull();
  });

  it("flags only a candidate when block order is unavailable", () => {
    const user = mk(sig("5tmr2Eyv"), "VICTIM", "buy");
    const pool = [mk(sig("tXpQSfPK"), "BOT", "buy"), user, mk(sig("2GnKqydG"), "BOT", "sell")];
    expect(detectSandwich(user, pool)?.confirmed).toBe(false);
  });
});

describe("full autopsy on real swaps", () => {
  it("produces costs, fees and a cause for each trade", () => {
    const results = [ROUTE_V1, ROUTE_V2].map((s) => autopsyTrade({ trade: tradeFor(s), poolTrades, tx: txs[s] }));
    for (const r of results) {
      expect(r.marketCostUsd).not.toBeNull();
      expect(r.networkFeeUsd).toBeGreaterThan(0);
      expect(r.usedSlippageBps).not.toBeNull();
      expect(r.usedSlippageBps!).toBeLessThanOrEqual(r.jupiter!.slippageBps);
    }
    expect(results[0].cause).toBe("LOOSE_SLIPPAGE"); // 15% allowed
    const sum = summarize(results);
    expect(sum.trades).toBe(2);
    expect(sum.slippage.suggestedBps).toBeGreaterThanOrEqual(50);
    console.table(results.map((r) => ({
      tx: r.tx.slice(0, 8), usd: r.volumeUsd.toFixed(2), costUsd: r.marketCostUsd?.toFixed(4),
      costPct: r.marketCostPct?.toFixed(2), allowedBps: r.jupiter?.slippageBps, usedBps: r.usedSlippageBps,
      feeUsd: r.networkFeeUsd.toFixed(4), tipUsd: r.tipUsd.toFixed(4), cause: r.cause,
    })));
    console.log(sum);
  });
});
