// Decodes PumpSwap (pump_amm) buy/sell instructions to recover the user's price limit.
// v1 layouts come from the program's on-chain Anchor IDL (pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA).
// The *_v2 instructions are newer than the published IDL; their names were matched to Anchor
// discriminators and their first two u64 args verified against real fills (see tests).
// Called directly or via CPI from trading bots, so inner instructions are searched too.

import bs58 from "bs58";
import { allAccountKeys, type RpcInstruction, type RpcTransaction } from "../sources/solana";

export const PUMPSWAP = "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA";

type Kind = "buy" | "buy_exact_quote_in" | "sell";

export type PumpSwapLimit = {
  instruction: string;
  kind: Kind;
  /** Raw base-token amount: fixed for buy/sell, minimum for buy_exact_quote_in. */
  baseRaw: bigint;
  /** Raw quote amount: max spend (buy), spend (buy_exact_quote_in), min receive (sell). */
  quoteRaw: bigint;
};

// Anchor discriminators -> (name, kind). Arg order: buy (base_out, max_quote_in),
// buy_exact_quote_in (quote_in, min_base_out), sell (base_in, min_quote_out).
const DISC: Record<string, [string, Kind]> = {
  "66063d1201daebea": ["buy", "buy"],
  c62e1552b4d9e870: ["buy_exact_quote_in", "buy_exact_quote_in"],
  "33e685a4017f83ad": ["sell", "sell"],
  b817ee6167c5d33d: ["buy_v2", "buy"],
  c2ab1c46684d5b2f: ["buy_exact_quote_in_v2", "buy_exact_quote_in"],
  "5df6823ce7e940b2": ["sell_v2", "sell"],
};

export function findPumpSwap(tx: RpcTransaction): PumpSwapLimit | null {
  const keys = allAccountKeys(tx);
  const candidates: RpcInstruction[] = [
    ...tx.transaction.message.instructions,
    ...(tx.meta?.innerInstructions ?? []).flatMap((i) => i.instructions),
  ];
  for (const ix of candidates) {
    if (keys[ix.programIdIndex] !== PUMPSWAP) continue;
    const data = bs58.decode(ix.data);
    if (data.length < 24) continue;
    const hit = DISC[Buffer.from(data.subarray(0, 8)).toString("hex")];
    if (!hit) continue;
    const [instruction, kind] = hit;
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const a = view.getBigUint64(8, true);
    const b = view.getBigUint64(16, true);
    return kind === "buy_exact_quote_in"
      ? { instruction, kind, quoteRaw: a, baseRaw: b }
      : { instruction, kind, baseRaw: a, quoteRaw: b };
  }
  return null;
}

/** Decimals for a mint, read from the transaction's token balances. */
export function mintDecimals(tx: RpcTransaction, mint: string): number | null {
  const all = [...(tx.meta?.preTokenBalances ?? []), ...(tx.meta?.postTokenBalances ?? [])];
  const hit = all.find((b) => b.mint === mint);
  return hit ? hit.uiTokenAmount.decimals : mint === "So11111111111111111111111111111111111111112" ? 9 : null;
}

/** Worst price the user accepted, in quote per base token (human units). */
export function limitPrice(tx: RpcTransaction, l: PumpSwapLimit, baseMint: string, quoteMint: string): number | null {
  const bd = mintDecimals(tx, baseMint);
  const qd = mintDecimals(tx, quoteMint);
  if (bd === null || qd === null || l.baseRaw === 0n) return null;
  return Number(l.quoteRaw) / 10 ** qd / (Number(l.baseRaw) / 10 ** bd);
}
