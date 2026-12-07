// The quote and slippage limit a swap router enforced, read from its instruction.
//
// Trading apps rarely call a DEX directly: they go through a router that checks the output
// against "quote × (1 − slippage)" and passes a loose limit down to the pool. So the user's
// setting lives in the router's instruction. Layouts come from each program's on-chain Anchor IDL:
//   Jupiter v6        JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4  (see jupiter.ts)
//   OKX DEX Router    proVF4pMXVaYqmy4NjniPh4pqKNfMmsihgd4wdkCX3u  SwapArgs: order_id u64, amount_in u64,
//                                                                  expect_amount_out u64, slippage u16 (bps), routes...
//   DFlow orchestrator DF1ow4tspfHX9JwWJsAb9epbkA8hmpSEAtxXy1V27QBH SwapParams: actions vec, quoted_out_amount u64,
//                                                                  slippage_bps u16, platform_fee_bps u16 [, u8 in swap2]
// Checked against a full IDL decode on real transactions (test/fixtures/router-txs.json).

import bs58 from "bs58";
import { allAccountKeys, type RpcInstruction, type RpcTransaction } from "../sources/solana";
import { decodeJupiterData, JUPITER_V6 } from "./jupiter";

export const OKX_ROUTER = "proVF4pMXVaYqmy4NjniPh4pqKNfMmsihgd4wdkCX3u";
export const DFLOW = "DF1ow4tspfHX9JwWJsAb9epbkA8hmpSEAtxXy1V27QBH";

export type RouterSource = "jupiter" | "okx" | "dflow";

export type RouterQuote = {
  source: RouterSource;
  instruction: string;
  /** true when the user fixed the output and the input floated */
  exactOut: boolean;
  /** exact-in: quoted output. exact-out: quoted input. Raw units. */
  quotedAmount: bigint;
  slippageBps: number;
  platformFeeBps: number;
};

// OKX: every swap variant starts with SwapArgs, or SwapArgsTokenLedger (no amount_in: the
// router reads it from a ledger account). Anchor discriminators = sha256("global:<name>")[0..8].
const OKX: Record<string, { name: string; ledger: boolean }> = {
  "132c829448382cee": { name: "proxy_swap", ledger: false },
  f8c69e91e17587c8: { name: "swap", ledger: false },
  aa2955b184501f35: { name: "swap_tob", ledger: false },
  be9ca9b0959aa16c: { name: "swap_tob_enhanced", ledger: false },
  "4801d7f2084b36d8": { name: "swap_tob_v2", ledger: false },
  "0ebf2cf68ee1e09d": { name: "swap_tob_v3", ledger: false },
  dfaad8eacc06f119: { name: "swap_tob_with_receiver", ledger: false },
  "1abeeadff105b1bd": { name: "swap_tob_with_receiver_v3", ledger: false },
  bbc9d433109bec3c: { name: "swap_toc", ledger: false },
  "7fd66bbd175a2f68": { name: "swap_toc_v2", ledger: false },
  "56de4431e109c9eb": { name: "swap_toc_v3", ledger: false },
  ef5d0acaa1867f82: { name: "swap_tob_with_receiver_token_ledger", ledger: true },
  "77acd1105b2c3fe0": { name: "swap_tob_with_receiver_token_ledger_v3", ledger: true },
  "245c93db1ab09f5a": { name: "swap_tob_with_token_ledger", ledger: true },
  "844d06562342e0ab": { name: "swap_tob_with_token_ledger_v3", ledger: true },
};

// DFlow: the params struct is the only argument and its fixed fields come last, after the
// variable-length action list, so they're read from the end of the data.
const DFLOW_IX: Record<string, { name: string; tail: number }> = {
  f8c69e91e17587c8: { name: "swap", tail: 12 },
  a8ac184dc59c8765: { name: "swap_with_destination", tail: 12 },
  cd4d7f6cf120c4c3: { name: "swap_with_destination_native", tail: 12 },
  "414b3f4ceb5b5b88": { name: "swap2", tail: 13 },
  "5f7bd5f67a0156e7": { name: "swap2_with_destination", tail: 13 },
  de64b892bac469a5: { name: "swap2_with_destination_native", tail: 13 },
};

const disc = (data: Uint8Array) => Buffer.from(data.subarray(0, 8)).toString("hex");
const view = (data: Uint8Array) => new DataView(data.buffer, data.byteOffset, data.byteLength);

export function decodeOkxData(data: Uint8Array): RouterQuote | null {
  if (data.length < 8) return null;
  const layout = OKX[disc(data)];
  if (!layout) return null;
  // [disc] order_id u64, [amount_in u64], expect_amount_out u64, slippage u16
  const o = 8 + 8 + (layout.ledger ? 0 : 8);
  if (data.length < o + 10) return null;
  const v = view(data);
  return {
    source: "okx",
    instruction: layout.name,
    exactOut: false,
    quotedAmount: v.getBigUint64(o, true),
    slippageBps: v.getUint16(o + 8, true),
    platformFeeBps: 0,
  };
}

export function decodeDflowData(data: Uint8Array): RouterQuote | null {
  if (data.length < 8) return null;
  const layout = DFLOW_IX[disc(data)];
  // at least the disc, an empty action vec (u32 length) and the fixed fields
  if (!layout || data.length < 8 + 4 + layout.tail) return null;
  const o = data.length - layout.tail;
  const v = view(data);
  return {
    source: "dflow",
    instruction: layout.name,
    exactOut: false,
    // "quoted output amount for the swap after platform fee" (IDL)
    quotedAmount: v.getBigUint64(o, true),
    slippageBps: v.getUint16(o + 8, true),
    platformFeeBps: v.getUint16(o + 10, true),
  };
}

const DECODERS: Record<string, (d: Uint8Array) => RouterQuote | null> = {
  [JUPITER_V6]: (d) => {
    const j = decodeJupiterData(d);
    return j && { source: "jupiter", instruction: j.instruction, exactOut: j.exactOut, quotedAmount: j.quotedAmount, slippageBps: j.slippageBps, platformFeeBps: j.platformFeeBps };
  },
  [OKX_ROUTER]: decodeOkxData,
  [DFLOW]: decodeDflowData,
};

/**
 * The quote and limit of the outermost router in the transaction. Outermost matters: DFlow and
 * others can call Jupiter internally with a limit they chose, which isn't the user's setting.
 * When two router swaps sit at that level (bots bundle several swaps), we can't tell which one
 * a CoinGecko trade belongs to, so no limit is read rather than risk pairing the wrong one.
 */
export function findRouterQuote(tx: RpcTransaction): RouterQuote | null {
  const keys = allAccountKeys(tx);
  const decodeAt = (ixs: RpcInstruction[]) =>
    ixs.flatMap((ix) => {
      const decode = DECODERS[keys[ix.programIdIndex]];
      const q = decode ? decode(bs58.decode(ix.data)) : null;
      return q ? [q] : [];
    });

  const top = decodeAt(tx.transaction.message.instructions);
  if (top.length) return top.length === 1 ? top[0] : null;

  const inner: RpcInstruction[] = (tx.meta?.innerInstructions ?? []).flatMap((i) => i.instructions);
  const heights = [...new Set(inner.map((i) => i.stackHeight ?? 99))].sort((a, b) => a - b);
  for (const h of heights) {
    const found = decodeAt(inner.filter((i) => (i.stackHeight ?? 99) === h));
    if (found.length) return found.length === 1 ? found[0] : null;
  }
  return null;
}
