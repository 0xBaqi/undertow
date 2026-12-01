// What a swap transaction cost the signer outside the swap itself (network fee, priority fee,
// tips), and what the signer actually received.

import { allAccountKeys, type RpcTransaction } from "../sources/solana";

export const WSOL = "So11111111111111111111111111111111111111112";

// Jito's published tip accounts.
export const JITO_TIP_ACCOUNTS = new Set([
  "96gYZGLnJYVFmbjzopPSU6QiEV5fGqZNyN9nmNhvrZU5",
  "HFqU5x63VTqvQss8hp11i4wVV8bD44PvwucfZ2bU7gRe",
  "Cw8CFyM9FkoMi7K7Crf6HNQqf4uEMzpKw6QNghXLvLkY",
  "ADaUMid9yfUytqMBgopwjb2DTLSokTSzL1zt6iGPaS49",
  "DfXygSm4jCyNCybVYYK6DwvWqjKee8pbDmJGcLWNDXjh",
  "ADuUkR4vqLUMWXxW9gh6D6L8pMSawimctcNZ5pGwDcEt",
  "DttWaMuVvTiduZRnguLF7jNxTgiMBZ1hyAumKUiL2KRL",
  "3AVi9Tg9Uo68tJfuvoKvqKNWKkC5wPdSSdeBnizKZ6jT",
]);

export type TxCosts = {
  signer: string;
  /** base + priority fee, lamports (from meta.fee) */
  networkFeeLamports: number;
  /** lamports sent to Jito tip accounts */
  tipLamports: number;
  /** lamports locked as rent in accounts this tx opened (e.g. a new token account). Refundable on close. */
  rentLamports: number;
  failed: boolean;
};

export function txCosts(tx: RpcTransaction): TxCosts {
  const keys = allAccountKeys(tx);
  const meta = tx.meta;
  let tipLamports = 0;
  let rentLamports = 0;
  if (meta) {
    keys.forEach((k, i) => {
      const pre = meta.preBalances[i] ?? 0;
      const post = meta.postBalances[i] ?? 0;
      if (JITO_TIP_ACCOUNTS.has(k)) {
        if (post > pre) tipLamports += post - pre;
      } else if (pre === 0 && post > 0 && i !== 0) {
        rentLamports += post; // account created by this tx and left open
      }
    });
  }
  return {
    signer: keys[0],
    networkFeeLamports: meta?.fee ?? 0,
    tipLamports,
    rentLamports,
    failed: !!meta?.err,
  };
}

/**
 * Net raw-unit change of `mint` for `owner` across all their token accounts.
 * For SOL, wrapped and native are combined and network fee + tips are added back,
 * so the result reflects only what the swap moved.
 */
export function ownerMintDelta(tx: RpcTransaction, owner: string, mint: string): bigint {
  const meta = tx.meta;
  if (!meta) return 0n;
  const sum = (bals?: { mint: string; owner?: string; uiTokenAmount: { amount: string } }[]) =>
    (bals ?? []).filter((b) => b.mint === mint && b.owner === owner).reduce((a, b) => a + BigInt(b.uiTokenAmount.amount), 0n);
  let delta = sum(meta.postTokenBalances) - sum(meta.preTokenBalances);

  if (mint === WSOL) {
    const keys = allAccountKeys(tx);
    const i = keys.indexOf(owner);
    if (i >= 0) {
      const native = BigInt(meta.postBalances[i] - meta.preBalances[i]);
      const costs = txCosts(tx);
      // Fee is only charged to the fee payer (index 0).
      // Rent is refundable, so it isn't a swap outflow either.
      const feeBack = i === 0 ? BigInt(costs.networkFeeLamports + costs.tipLamports + costs.rentLamports) : 0n;
      delta += native + feeBack;
      // Rent for temporary wSOL accounts is refunded within the same tx, so it nets out.
    }
  }
  return delta;
}
