import { describe, expect, it } from "vitest";
import fixture from "./fixtures/router-txs.json";
import type { RpcTransaction } from "@/lib/sources/solana";
import { allAccountKeys } from "@/lib/sources/solana";
import bs58 from "bs58";
import { decodeDflowData, decodeOkxData, DFLOW, findRouterQuote, OKX_ROUTER } from "@/lib/engine/routers";

// Real OKX DEX Router and DFlow transactions (Dec 2026). `expected` comes from a full decode with
// each program's on-chain Anchor IDL, so these tests check our byte offsets against the IDL.
type Expected = { source: "okx" | "dflow"; instruction: string; top: boolean; quotedAmount: string; slippageBps: number; platformFeeBps: number };
const cases = fixture as unknown as { signature: string; expected: Expected[]; tx: RpcTransaction }[];

describe("router limits match a full IDL decode", () => {
  it("has OKX and DFlow cases across several instruction variants", () => {
    const variants = new Set(cases.map((c) => c.expected[0].source + ":" + c.expected[0].instruction));
    expect(variants.size).toBeGreaterThanOrEqual(5);
    expect(cases.some((c) => c.expected[0].source === "okx")).toBe(true);
    expect(cases.some((c) => c.expected[0].source === "dflow")).toBe(true);
  });

  it("decodes every router instruction exactly like the IDL", () => {
    let checked = 0;
    for (const c of cases) {
      const keys = allAccountKeys(c.tx);
      const all = [...c.tx.transaction.message.instructions, ...(c.tx.meta?.innerInstructions ?? []).flatMap((g) => g.instructions)];
      const mine = all
        .map((ix) => {
          const data = bs58.decode(ix.data);
          if (keys[ix.programIdIndex] === OKX_ROUTER) return decodeOkxData(data);
          if (keys[ix.programIdIndex] === DFLOW) return decodeDflowData(data);
          return undefined;
        })
        .filter((q) => q !== undefined && q !== null);
      expect(mine.length, c.signature).toBe(c.expected.length);
      mine.forEach((q, i) => {
        const e = c.expected[i];
        expect({ source: q!.source, instruction: q!.instruction, quoted: q!.quotedAmount.toString(), slip: q!.slippageBps }, c.signature)
          .toEqual({ source: e.source, instruction: e.instruction, quoted: e.quotedAmount, slip: e.slippageBps });
        if (e.source === "dflow") expect(q!.platformFeeBps).toBe(e.platformFeeBps);
        checked++;
      });
    }
    expect(checked).toBeGreaterThanOrEqual(cases.length);
  });

  it("regression: two router swaps in one transaction read no limit (real tx 5LEg9oiJ)", () => {
    // A Jupiter swap and an OKX swap side by side: either could be the CoinGecko trade.
    const c = cases.find((x) => x.signature.startsWith("5LEg9oiJ"))!;
    expect(findRouterQuote(c.tx)).toBeNull();
  });

  it("findRouterQuote returns the outermost router's limit", () => {
    for (const c of cases) {
      if (c.signature.startsWith("5LEg9oiJ")) continue;
      const outer = c.expected.some((e) => e.top) ? c.expected.filter((e) => e.top) : c.expected;
      if (outer.length > 1) {
        // e.g. 2jqHnjvo: two inner DFlow calls with placeholder quotes of 1 and 0
        expect(findRouterQuote(c.tx), c.signature).toBeNull();
        continue;
      }
      const q = findRouterQuote(c.tx)!;
      const first = outer[0];
      expect(q.source, c.signature).toBe(first.source);
      expect(q.quotedAmount.toString(), c.signature).toBe(first.quotedAmount);
    }
  });

  it("ignores unknown discriminators and short data", () => {
    expect(decodeOkxData(new Uint8Array(8))).toBeNull();
    expect(decodeDflowData(new Uint8Array(30))).toBeNull();
  });
});
