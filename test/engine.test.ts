import { describe, expect, it } from "vitest";
import poolFixture from "./fixtures/pool-trades-claudia.json";
import txFixture from "./fixtures/jupiter-txs.json";
import blockFixture from "./fixtures/block-476334932-signatures.json";
import falseSandwich from "./fixtures/false-sandwich-476412044.json";
import pumpSandwich from "./fixtures/real-sandwich-pumpswap-479318472.json";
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
  // Real block order for slot 476334932 (signatures in execution order).
  const order = (blockFixture as { result: { signatures: string[] } }).result.signatures;
  // buy: spends `sol` for `tokens`; sell: spends `tokens` for `sol`
  const mk = (tx: string, from: string, kind: "buy" | "sell", tokens = 1000, sol = 0.1): CgTrade => ({
    id: tx,
    type: "trade",
    attributes: {
      ...poolTrades[0].attributes,
      block_number: 476334932,
      tx_hash: tx,
      tx_from_address: from,
      kind,
      volume_in_usd: String(sol * 100),
      from_token_amount: String(kind === "buy" ? sol : tokens),
      to_token_amount: String(kind === "buy" ? tokens : sol),
    },
  });

  it("confirms a profitable, size-matched buy-before / sell-after around the user", () => {
    const user = mk(order[105], "VICTIM", "buy");
    const pool = [mk(order[104], "BOT", "buy", 1000, 0.1), user, mk(order[106], "BOT", "sell", 1000, 0.105)];
    const s = detectSandwich(user, pool, order)!;
    expect(s.confirmed).toBe(true);
    expect(s.attacker).toBe("BOT");
    expect(s.positions).toEqual({ front: 104, user: 105, back: 106 });
    expect(s.attackerGainUsd).toBeCloseTo(0.5, 5); // 0.005 SOL at $100
  });

  it("confirms even when the legs are far apart in the same slot (Solscan's single-slot definition)", () => {
    const user = mk(order[200], "VICTIM", "buy");
    const pool = [mk(order[103], "BOT", "buy", 1000, 0.1), user, mk(order[452], "BOT", "sell", 1000, 0.12)];
    expect(detectSandwich(user, pool, order)?.confirmed).toBe(true);
  });

  it("does not confirm when the round trip lost the 'attacker' money", () => {
    const user = mk(order[105], "VICTIM", "buy");
    const pool = [mk(order[104], "BOT", "buy", 1000, 0.1), user, mk(order[106], "BOT", "sell", 1000, 0.09)];
    expect(detectSandwich(user, pool, order)?.confirmed).toBe(false);
  });

  it("does not confirm when the back-run doesn't unwind the front-run size", () => {
    const user = mk(order[105], "VICTIM", "buy");
    const pool = [mk(order[104], "BOT", "buy", 1000), user, mk(order[106], "BOT", "sell", 9000, 2)];
    expect(detectSandwich(user, pool, order)).toBeNull();
  });

  it("does not flag anything when the order doesn't wrap the user", () => {
    const user = mk(order[452], "VICTIM", "buy");
    const pool = [mk(order[103], "BOT", "buy"), mk(order[105], "BOT", "sell", 1000, 0.2), user];
    expect(detectSandwich(user, pool, order)).toBeNull();
  });

  it("flags only a candidate when block order is unavailable", () => {
    const user = mk(order[105], "VICTIM", "buy");
    const pool = [mk(order[104], "BOT", "buy"), user, mk(order[106], "BOT", "sell", 1000, 0.105)];
    expect(detectSandwich(user, pool)?.confirmed).toBe(false);
  });

  it("regression: a busy market maker trading around a user is not a sandwich (real slot 476412044)", () => {
    // AgmLJB bought at #148 ($4.91) and sold at #447 ($41.70) around a $3.85 buy at #264.
    const fx = falseSandwich as { trades: CgTrade[]; order: string[] };
    const victim = fx.trades.find((t) => t.attributes.tx_from_address.startsWith("3c44NV"))!;
    expect(detectSandwich(victim, fx.trades, fx.order)?.confirmed ?? false).toBe(false);
  });
});

describe("real same-slot PumpSwap sandwich (9 Dec 2026, slot 479318472)", () => {
  // Bot DefYnF… bought at #86, the victim 9wve9G… bought $238.51 at #156, the bot sold at #599.
  // Three unrelated trades share the slot. Recorded from CoinGecko pool trades and Solana RPC.
  const fx = pumpSandwich as unknown as { trades: CgTrade[]; order: string[]; victimTx: string; frontRunTx: string; backRunTx: string };
  const victim = fx.trades.find((t) => t.attributes.tx_hash === fx.victimTx)!;

  it("confirms it, with the exact front-run and back-run", () => {
    const s = detectSandwich(victim, fx.trades, fx.order)!;
    expect(s.confirmed).toBe(true);
    expect(s.attacker.startsWith("DefYnF")).toBe(true);
    expect(s.frontRunTx).toBe(fx.frontRunTx);
    expect(s.backRunTx).toBe(fx.backRunTx);
    expect(s.positions).toEqual({ front: 86, user: 156, back: 599 });
    expect(s.attackerGainUsd!).toBeGreaterThan(2);
    expect(s.attackerGainUsd!).toBeLessThan(2.6); // ≈ 0.0313 SOL, as measured independently from the transactions
  });

  it("flags the swap as sandwiched in the report, checked, and nobody else in the slot", () => {
    const r = autopsyTrade({ trade: victim, poolTrades: fx.trades, tx: null, blockOrder: fx.order });
    expect(r.cause).toBe("SANDWICHED");
    expect(r.sandwichCheck).toEqual({ checked: true, sharedBlock: true });
    for (const other of fx.trades.filter((t) => t !== victim && t.attributes.tx_from_address !== r.sandwich!.attacker)) {
      expect(detectSandwich(other, fx.trades, fx.order)?.confirmed ?? false, other.attributes.tx_hash).toBe(false);
    }
  });
});

describe("full autopsy on real swaps", () => {
  it("produces costs, fees and a cause for each trade", () => {
    const results = [ROUTE_V1, ROUTE_V2].map((s) => autopsyTrade({ trade: tradeFor(s), poolTrades, tx: txs[s] }));
    for (const r of results) {
      expect(r.marketCostUsd).not.toBeNull();
      expect(r.networkFeeUsd).toBeGreaterThan(0);
      expect(r.usedSlippageBps).not.toBeNull();
      expect(r.usedSlippageBps!).toBeLessThanOrEqual(r.quote!.slippageBps);
    }
    expect(results[0].cause).toBe("LOOSE_SLIPPAGE"); // 15% allowed
    const sum = summarize(results);
    expect(sum.trades).toBe(2);
    // two measured fills are too few to suggest a setting from
    expect(sum.slippage.measured).toBe(2);
    expect(sum.slippage.suggestedBps).toBeNull();
    console.table(results.map((r) => ({
      tx: r.tx.slice(0, 8), usd: r.volumeUsd.toFixed(2), costUsd: r.marketCostUsd?.toFixed(4),
      costPct: r.marketCostPct?.toFixed(2), allowedBps: r.quote?.slippageBps, usedBps: r.usedSlippageBps,
      feeUsd: r.networkFeeUsd.toFixed(4), tipUsd: r.tipUsd.toFixed(4), cause: r.cause,
    })));
    console.log(sum);
  });
});

import pumpFixture from "./fixtures/pumpswap-txs.json";
import { findPumpSwap, limitPrice } from "@/lib/engine/pumpswap";

describe("PumpSwap decoding (real transactions, one per instruction)", () => {
  const fx = pumpFixture as unknown as Record<string, { trade: CgTrade; tx: RpcTransaction }>;
  const sides = (t: CgTrade) => {
    const a = t.attributes, buy = a.kind === "buy";
    return { base: buy ? a.to_token_address : a.from_token_address, quote: buy ? a.from_token_address : a.to_token_address, buy };
  };
  // A market reference equal to the user's own fill: an earlier trade by someone else.
  // Three earlier trades at the swap's own price: a reference good enough to price against.
  const refs = (t: CgTrade): CgTrade[] =>
    [1, 2, 3].map((i) => ({
      ...t, id: `ref${i}`, attributes: { ...t.attributes, tx_hash: `REF${i}`, tx_from_address: "OTHER",
        block_number: t.attributes.block_number - i,
        block_timestamp: new Date(Date.parse(t.attributes.block_timestamp) - 5000 * i).toISOString() },
    }));

  for (const name of ["buy", "buy_v2", "sell", "sell_v2", "buy_exact_quote_in", "buy_exact_quote_in_v2"]) {
    it(`${name}: decodes, matches the trade side, and the fill respects the limit`, () => {
      const { trade, tx } = fx[name];
      const l = findPumpSwap(tx)!;
      expect(l.instruction).toBe(name);
      const { base, quote, buy } = sides(trade);
      expect(l.kind === "sell").toBe(!buy);
      const lim = limitPrice(tx, l, base, quote)!;
      const actual = quotePerToken(trade);
      if (buy) expect(actual).toBeLessThanOrEqual(lim * 1.000001);
      else expect(actual).toBeGreaterThanOrEqual(lim * 0.999999);
    });
  }

  it("uses a plausible pool limit as the user's slippage setting", () => {
    const { trade, tx } = fx["buy"];
    const r = autopsyTrade({ trade, poolTrades: refs(trade), tx });
    expect(r.limit?.source).toBe("pumpswap");
    expect(r.limit!.allowedBps).toBeGreaterThanOrEqual(0);
    expect(r.limit!.allowedBps).toBeLessThan(5000);
  });

  it("ignores near-zero limits passed by routers (not the user's setting)", () => {
    const { trade, tx } = fx["buy_exact_quote_in_v2"]; // min_base_out ~0 in this real tx
    const r = autopsyTrade({ trade, poolTrades: refs(trade), tx });
    expect(r.limit).toBeNull();
  });
});

import { legsByTx } from "@/lib/engine/autopsy";

describe("multi-hop swaps", () => {
  const leg = (id: string, from: string, to: string, usd: number): CgTrade => ({
    id, type: "trade",
    attributes: { ...poolTrades[0].attributes, tx_hash: "TX1", from_token_address: from, to_token_address: to, volume_in_usd: String(usd) },
  });
  const legs = [leg("a", "MEME", "SOL", 100), leg("b", "SOL", "USDC", 99.5)];

  it("finds the final output and numbers the legs", () => {
    const m = legsByTx(legs);
    expect(m.get("a")).toMatchObject({ index: 0, count: 2, outputMint: "USDC" });
    expect(m.get("b")).toMatchObject({ index: 1, count: 2, outputMint: "USDC" });
    // the route's output amount comes from the final leg
    expect(m.get("a")!.outputAmounts).toEqual([legs[1].attributes.to_token_amount]);
  });

  it("regression: a split route that rejoins counts every branch's output (real shape: tx Mj3NWZQN)", () => {
    // SANTA→SOL, then SOL→USDC directly and SOL→JLP→USDC: 16 + 33 USDC against a 49 USDC quote.
    // Using only the first branch made a 0.7% fill look like 34% slippage.
    const split = [
      { ...leg("p", "JLP", "USDC", 33), attributes: { ...leg("p", "JLP", "USDC", 33).attributes, to_token_amount: "33.1" } },
      leg("q", "SOL", "JLP", 33),
      { ...leg("r", "SOL", "USDC", 16), attributes: { ...leg("r", "SOL", "USDC", 16).attributes, to_token_amount: "15.72" } },
      leg("s", "SANTA", "SOL", 50),
    ];
    const m = legsByTx(split);
    expect(m.get("p")!.outputMint).toBe("USDC");
    expect([...m.get("p")!.outputAmounts].sort()).toEqual(["15.72", "33.1"]);
    expect(m.get("p")!.ambiguous).toBeUndefined();
  });

  it("flags legs that end in two different tokens (real shape: QLOOT→WBTC, WBTC→USDC, WBTC→cbBTC)", () => {
    const odd = [leg("x", "WBTC", "USDC", 77), leg("y", "WBTC", "cbBTC", 103), leg("z", "QLOOT", "WBTC", 183)];
    const m = legsByTx(odd);
    expect(m.get("x")!.ambiguous).toBe(true);
    expect(legsByTx(legs).get("a")!.ambiguous).toBeUndefined();
  });

  it("counts a two-leg swap as one transaction with one volume", () => {
    const m = legsByTx(legs);
    const r = legs.map((t) => autopsyTrade({ trade: t, poolTrades: [], tx: null, leg: m.get(t.id) }));
    const s = summarize(r);
    expect(s.trades).toBe(1);
    expect(s.volumeUsd).toBe(100);
  });
});

import relayerFixture from "./fixtures/gasless-relayer-swap.json";

describe("gasless swaps (real: a relayer paid the fee and signed first)", () => {
  const { trade, tx } = relayerFixture as unknown as { trade: CgTrade; tx: RpcTransaction };

  it("measures slippage on what the swap produced, even when the output is forwarded elsewhere", () => {
    const r = autopsyTrade({ trade, poolTrades: [], tx });
    expect(txCosts(tx).signer).not.toBe(trade.attributes.tx_from_address);
    expect(r.usedSlippageBps).not.toBeNull();
    expect(r.usedSlippageBps!).toBeLessThanOrEqual(r.quote!.slippageBps);
  });

  it("doesn't charge the trader for a fee someone else paid", () => {
    const r = autopsyTrade({ trade, poolTrades: [], tx, solUsd: 100 });
    expect(r.feePaidByTrader).toBe(false);
    expect(r.networkFeeUsd).toBe(0);
  });
});

import { toRaw } from "@/lib/engine/autopsy";
describe("toRaw", () => {
  it("converts decimal strings exactly", () => {
    expect(toRaw("20.589453", 6)).toBe(20_589_453n);
    expect(toRaw("0.283796391", 9)).toBe(283_796_391n);
    expect(toRaw("12", 6)).toBe(12_000_000n);
    expect(toRaw("1.1234567891", 6)).toBe(1_123_456n); // extra precision truncated
  });
});

import realSandwich from "./fixtures/real-sandwich-bag-476441129.json";

describe("real sandwich (BAG/SOL, slot 476441129)", () => {
  const fx = realSandwich as unknown as { trades: CgTrade[]; order: string[] };
  const attackerTrades = (w: string) => fx.trades.filter((t) => t.attributes.tx_from_address === w);

  it("confirms the victims between the bot's buy and sell, and the bot profited", () => {
    const confirmed = fx.trades
      .map((t) => ({ t, s: detectSandwich(t, fx.trades, fx.order) }))
      .filter((x) => x.s?.confirmed);
    expect(confirmed.length).toBeGreaterThanOrEqual(10);
    const attacker = confirmed[0].s!.attacker;
    expect(confirmed.every((x) => x.s!.attacker === attacker)).toBe(true);
    expect(confirmed[0].s!.attackerGainUsd!).toBeGreaterThan(0);
    // every victim sits between the front-run and back-run
    for (const { s } of confirmed) expect(s!.positions!.front < s!.positions!.user && s!.positions!.user < s!.positions!.back).toBe(true);
    // and the attacker is never reported as its own victim
    expect(confirmed.some((x) => x.t.attributes.tx_from_address === attacker)).toBe(false);
    expect(attackerTrades(attacker).length).toBeGreaterThanOrEqual(2);
  });

  it("marks the victim's swap as SANDWICHED in the autopsy", () => {
    const victim = fx.trades.find((t) => detectSandwich(t, fx.trades, fx.order)?.confirmed)!;
    const r = autopsyTrade({ trade: victim, poolTrades: fx.trades, tx: null, blockOrder: fx.order });
    expect(r.cause).toBe("SANDWICHED");
  });
});

describe("sandwich loss in the totals (real BAG slot)", () => {
  const fx = realSandwich as unknown as { trades: CgTrade[]; order: string[] };
  it("splits the bot's gain across its victims by size and counts it once", () => {
    const victims = fx.trades.filter((t) => detectSandwich(t, fx.trades, fx.order)?.confirmed);
    const results = victims.map((t) => autopsyTrade({ trade: t, poolTrades: fx.trades, tx: null, blockOrder: fx.order }));
    const gain = results[0].sandwich!.attackerGainUsd!;
    const shares = results.reduce((a, r) => a + (r.sandwich!.estimatedLossUsd ?? 0), 0);
    expect(shares).toBeCloseTo(gain, 6); // the shares add back up to what the bot took
    const one = summarize([results[0]]);
    expect(one.sandwichCostUsd).toBeCloseTo(results[0].sandwich!.estimatedLossUsd!, 9);
    expect(one.totalCostUsd).toBeCloseTo(one.sandwichCostUsd + one.feesUsd + one.tipsUsd, 9);
    expect(one.marketCostUsd).toBe(0);
  });

  it("reports the check itself: a real sandwich counts as checked, shared-block and confirmed", () => {
    const victim = fx.trades.find((t) => detectSandwich(t, fx.trades, fx.order)?.confirmed)!;
    const r = autopsyTrade({ trade: victim, poolTrades: fx.trades, tx: null, blockOrder: fx.order });
    expect(r.sandwichCheck).toEqual({ checked: true, sharedBlock: true });
    expect(summarize([r]).sandwichCheck).toEqual({ checked: 1, sharedBlock: 1, nearMisses: 0 });
    expect(summarize([r]).sandwichedCount).toBe(1);
  });

  it("without the block order a shared block can't be ruled in or out, so it isn't counted as checked", () => {
    const victim = fx.trades.find((t) => detectSandwich(t, fx.trades, fx.order)?.confirmed)!;
    const r = autopsyTrade({ trade: victim, poolTrades: fx.trades, tx: null });
    expect(r.sandwichCheck).toEqual({ checked: false, sharedBlock: true });
    expect(summarize([r]).sandwichCheck.checked).toBe(0);
  });

  it("a swap whose pool trades didn't come back is unchecked; one alone in its block is checked", () => {
    const t = fx.trades[0];
    expect(autopsyTrade({ trade: t, poolTrades: [], tx: null }).sandwichCheck).toEqual({ checked: false, sharedBlock: false });
    expect(autopsyTrade({ trade: t, poolTrades: [t], tx: null }).sandwichCheck).toEqual({ checked: true, sharedBlock: false });
  });
});

describe("market cost in the totals", () => {
  const leg = (tx: string, marketCostUsd: number | null, fee = 0.001) =>
    ({
      tx, legIndex: 0, legCount: 1, slot: 1, time: "", kind: "buy", fromToken: "a", toToken: "b", volumeUsd: 10,
      marketCostUsd, marketCostPct: null, reference: null, quote: null, executionShortfallUsd: null, usedSlippageBps: null,
      limit: null, networkFeeUsd: fee, tipUsd: 0, feePaidByTrader: true, sandwich: null, cause: "CLEAN",
    }) as Parameters<typeof summarize>[0][number];

  it("nets better fills against worse ones instead of dropping them", () => {
    const s = summarize([leg("t1", 1.82), leg("t2", -0.26), leg("t3", -0.08), leg("t4", null)]);
    expect(s.worseFillsUsd).toBeCloseTo(1.82, 9);
    expect(s.betterFillsUsd).toBeCloseTo(-0.34, 9);
    expect(s.marketCostUsd).toBeCloseTo(1.48, 9);
    expect(s.totalCostUsd).toBeCloseTo(1.48 + 0.004, 9);
  });

  it("never suggests a setting at or above what the user already allows", () => {
    const wide = (tx: string, used: number) => ({ ...leg(tx, null), limit: { source: "jupiter" as const, allowedBps: 10_000 }, usedSlippageBps: used });
    const s = summarize([wide("t1", 9707), wide("t2", 0)]);
    expect(s.slippage.typicalAllowedBps).toBe(10_000);
    expect(s.slippage.suggestedBps).toBeNull();
    expect(s.exposure.atSuggestedUsd).toBeNull();
  });

  it("can come out negative when fills beat the market by more than the fees", () => {
    const s = summarize([leg("t1", -0.5), leg("t2", 0.1)]);
    expect(s.totalCostUsd).toBeCloseTo(-0.4 + 0.002, 9);
  });
});

import { referenceQuality } from "@/lib/engine/market";

describe("reference quality", () => {
  it("prices only against references that are deep, fresh and steady", () => {
    expect(referenceQuality({ sampleSize: 5, secondsBefore: 20, spreadPct: 2 })).toBe("ok");
    expect(referenceQuality({ sampleSize: 1, secondsBefore: 84, spreadPct: 0 })).toBe("thin");
    expect(referenceQuality({ sampleSize: 5, secondsBefore: 90, spreadPct: 1 })).toBe("stale");
    expect(referenceQuality({ sampleSize: 5, secondsBefore: 10, spreadPct: 25 })).toBe("moving");
  });

  it("leaves a swap unpriced, not zero, when its reference fails", () => {
    const user = tradeFor(ROUTE_V2);
    const a = user.attributes;
    const one: CgTrade[] = [{ ...user, id: "only", attributes: { ...a, tx_hash: "ONLY", tx_from_address: "OTHER", block_number: a.block_number - 1,
      block_timestamp: new Date(Date.parse(a.block_timestamp) - 5000).toISOString() } }];
    const r = autopsyTrade({ trade: user, poolTrades: one, tx: null });
    expect(r.reference?.quality).toBe("thin");
    expect(r.marketCostUsd).toBeNull();
    expect(summarize([r]).pricedTrades).toBe(0);
  });
});

describe("slippage advice", () => {
  const leg = (tx: string, used: number | null, allowed: number | null) =>
    ({
      tx, legIndex: 0, legCount: 1, slot: 1, time: "", kind: "buy", fromToken: "a", toToken: "b", volumeUsd: 10,
      marketCostUsd: null, marketCostPct: null, reference: null, quote: null, executionShortfallUsd: null, usedSlippageBps: used,
      limit: allowed === null ? null : { source: "jupiter", allowedBps: allowed }, networkFeeUsd: 0, tipUsd: 0,
      feePaidByTrader: true, sandwich: null, cause: "CLEAN",
    }) as Parameters<typeof summarize>[0][number];

  it("compares used and allowed slippage on the same swaps", () => {
    // a swap with no readable limit (router-set) must not drive the "needed" figure
    const s = summarize([leg("t1", 40, 500), leg("t2", 70, 500), leg("t3", 2105, null)]);
    expect(s.slippage.p90UsedBps).toBe(70);
    expect(s.slippage.typicalAllowedBps).toBe(500);
  });
});

describe("slippage exposure", () => {
  const leg = (tx: string, vol: number, used: number | null, allowed: number | null, cause: "CLEAN" | "SANDWICHED" = "CLEAN") =>
    ({
      tx, legIndex: 0, legCount: 1, slot: 1, time: "", kind: "buy", fromToken: "a", toToken: "b", volumeUsd: vol,
      marketCostUsd: null, marketCostPct: null, reference: null, quote: null, executionShortfallUsd: null, usedSlippageBps: used,
      limit: allowed === null ? null : { source: "jupiter", allowedBps: allowed }, networkFeeUsd: 0, tipUsd: 0,
      feePaidByTrader: true, sandwich: null, cause,
    }) as Parameters<typeof summarize>[0][number];

  it("is size × allowed slippage, capped at the suggestion, from readable limits only", () => {
    const five = ["d", "e", "f", "g"].map((t) => leg(t, 10, 0, 500));
    const s = summarize([leg("a", 200, 0, 500), leg("b", 100, 20, 500), ...five, leg("c", 1000, null, null)]);
    // p90 used = 20 bps → suggested 50 bps
    expect(s.slippage.suggestedBps).toBe(50);
    expect(s.slippage.measured).toBe(6);
    expect(s.exposure.swaps).toBe(6);
    expect(s.exposure.atLimitUsd).toBeCloseTo(240 * 0.05 + 100 * 0.05, 9);
    expect(s.exposure.atSuggestedUsd).toBeCloseTo(240 * 0.005 + 100 * 0.005, 9);
    expect(s.exposure).toMatchObject({ measured: 6, wouldFill: 6 });
  });

  it("never raises a limit that was already tighter than the suggestion", () => {
    const more = ["c", "d", "e", "f"].map((t) => leg(t, 0, 0, 500));
    const s = summarize([leg("a", 100, 10, 30), leg("b", 100, 0, 500), ...more]);
    expect(s.slippage.suggestedBps).toBe(50);
    expect(s.exposure.atSuggestedUsd).toBeCloseTo(100 * 0.003 + 100 * 0.005, 9);
  });

  it("suggests no setting from fewer than 5 measured fills", () => {
    const s = summarize([leg("a", 100, 10, 500), leg("b", 100, 0, 500), leg("c", 100, 0, 500), leg("d", 100, 5, 500)]);
    expect(s.slippage.measured).toBe(4);
    expect(s.slippage.p90UsedBps).not.toBeNull();
    expect(s.slippage.suggestedBps).toBeNull();
  });
});
