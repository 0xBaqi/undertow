// Minimal Solana JSON-RPC client. Set SOLANA_RPC_URL to a Helius URL in production;
// the public endpoint is rate-limited and drops very recent transactions.

const RPC = process.env.SOLANA_RPC_URL ?? "https://api.mainnet-beta.solana.com";

export type RpcInstruction = { programIdIndex: number; accounts: number[]; data: string; stackHeight?: number | null };

export type RpcTransaction = {
  slot: number;
  blockTime: number | null;
  transaction: {
    signatures: string[];
    message: { accountKeys: string[]; instructions: RpcInstruction[] };
  };
  meta: {
    err: unknown;
    fee: number;
    preBalances: number[];
    postBalances: number[];
    preTokenBalances?: TokenBalance[];
    postTokenBalances?: TokenBalance[];
    innerInstructions?: { index: number; instructions: RpcInstruction[] }[];
    loadedAddresses?: { writable: string[]; readonly: string[] };
  } | null;
};

export type TokenBalance = {
  accountIndex: number;
  mint: string;
  owner?: string;
  uiTokenAmount: { amount: string; decimals: number };
};

let nextId = 1;

async function rpc<T>(method: string, params: unknown[], retries = 2): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(RPC, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: nextId++, method, params }),
    });
    if (res.status === 429 && attempt < retries) {
      await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
      continue;
    }
    if (!res.ok) throw new Error(`RPC ${method} HTTP ${res.status}`);
    const body = (await res.json()) as { result?: T; error?: { message: string } };
    if (body.error) throw new Error(`RPC ${method}: ${body.error.message}`);
    return body.result as T;
  }
}

export function getTransaction(signature: string) {
  return rpc<RpcTransaction | null>("getTransaction", [
    signature,
    { encoding: "json", maxSupportedTransactionVersion: 1, commitment: "confirmed" },
  ]);
}

/** Transaction signatures of a block, in execution order. ~50 KB per block. */
export async function getBlockSignatures(slot: number): Promise<string[]> {
  const block = await rpc<{ signatures: string[] } | null>("getBlock", [
    slot,
    { encoding: "json", transactionDetails: "signatures", rewards: false, maxSupportedTransactionVersion: 1 },
  ]);
  return block?.signatures ?? [];
}

/** All account keys in order, including those loaded from address lookup tables. */
export function allAccountKeys(tx: RpcTransaction): string[] {
  const la = tx.meta?.loadedAddresses;
  return [...tx.transaction.message.accountKeys, ...(la?.writable ?? []), ...(la?.readonly ?? [])];
}
