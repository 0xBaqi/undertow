// Decodes Jupiter v6 swap instructions to recover what the user was quoted and how much
// slippage they allowed. Layouts come from Jupiter's on-chain Anchor IDL
// (program JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4).

import bs58 from "bs58";
import { allAccountKeys, type RpcInstruction, type RpcTransaction } from "../sources/solana";

export const JUPITER_V6 = "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4";

export type JupiterSwap = {
  instruction: string;
  /** true when the user fixed the output and the input floated */
  exactOut: boolean;
  /** exact-in: amount sent. exact-out: amount received. Raw units. */
  fixedAmount: bigint;
  /** exact-in: quoted output. exact-out: quoted input. Raw units. */
  quotedAmount: bigint;
  slippageBps: number;
  platformFeeBps: number;
};

// Anchor discriminators: sha256("global:<name>")[0..8]
// v1 layouts put route_plan first, so the fixed fields sit at the END of the data.
// v2 layouts put the fixed fields first.
const LAYOUTS: Record<string, { name: string; v2: boolean; exactOut: boolean; idPrefix: boolean }> = {
  e517cb977ae3ad2a: { name: "route", v2: false, exactOut: false, idPrefix: false },
  c1209b3341d69c81: { name: "shared_accounts_route", v2: false, exactOut: false, idPrefix: true },
  d033ef977b2bed5c: { name: "exact_out_route", v2: false, exactOut: true, idPrefix: false },
  b0d169a89a7d453e: { name: "shared_accounts_exact_out_route", v2: false, exactOut: true, idPrefix: true },
  bb64facc31c4af14: { name: "route_v2", v2: true, exactOut: false, idPrefix: false },
  d19853937cfed8e9: { name: "shared_accounts_route_v2", v2: true, exactOut: false, idPrefix: true },
  "9d8ab85215f4f324": { name: "exact_out_route_v2", v2: true, exactOut: true, idPrefix: false },
  "3560e5cad8bbfa18": { name: "shared_accounts_exact_out_route_v2", v2: true, exactOut: true, idPrefix: true },
};
// Not decoded: *_with_token_ledger variants (input amount comes from a ledger account).

export function decodeJupiterData(data: Uint8Array): JupiterSwap | null {
  if (data.length < 8) return null;
  const disc = Buffer.from(data.subarray(0, 8)).toString("hex");
  const layout = LAYOUTS[disc];
  if (!layout) return null;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);

  if (layout.v2) {
    // [disc][id u8?] amount u64, quoted u64, slippage u16, platform_fee u16, positive_slippage u16, route_plan...
    const o = 8 + (layout.idPrefix ? 1 : 0);
    if (data.length < o + 22) return null;
    return {
      instruction: layout.name,
      exactOut: layout.exactOut,
      fixedAmount: view.getBigUint64(o, true),
      quotedAmount: view.getBigUint64(o + 8, true),
      slippageBps: view.getUint16(o + 16, true),
      platformFeeBps: view.getUint16(o + 18, true),
    };
  }
  // v1: ... amount u64, quoted u64, slippage u16, platform_fee u8  (last 19 bytes)
  if (data.length < 8 + 19) return null;
  const o = data.length - 19;
  return {
    instruction: layout.name,
    exactOut: layout.exactOut,
    fixedAmount: view.getBigUint64(o, true),
    quotedAmount: view.getBigUint64(o + 8, true),
    slippageBps: view.getUint16(o + 16, true),
    platformFeeBps: data[o + 18],
  };
}

/** Finds the Jupiter swap in a transaction, whether called directly or via CPI (bots, wallets). */
export function findJupiterSwap(tx: RpcTransaction): JupiterSwap | null {
  const keys = allAccountKeys(tx);
  const candidates: RpcInstruction[] = [
    ...tx.transaction.message.instructions,
    ...(tx.meta?.innerInstructions ?? []).flatMap((i) => i.instructions),
  ];
  for (const ix of candidates) {
    if (keys[ix.programIdIndex] !== JUPITER_V6) continue;
    const decoded = decodeJupiterData(bs58.decode(ix.data));
    if (decoded) return decoded;
  }
  return null;
}
