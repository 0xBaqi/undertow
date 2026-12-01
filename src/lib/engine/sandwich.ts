// Sandwich detection: another wallet trades the same direction just before the user in the
// same slot, then the opposite direction just after. CoinGecko gives the trades in the slot;
// the block's signature list gives the order.

import type { CgTrade } from "../sources/coingecko";

export type Sandwich = {
  attacker: string;
  frontRunTx: string;
  backRunTx: string;
  /** true when confirmed against the block's transaction order */
  confirmed: boolean;
};

export function detectSandwich(user: CgTrade, poolTrades: CgTrade[], blockOrder?: string[]): Sandwich | null {
  const u = user.attributes;
  const sameSlot = poolTrades.filter(
    (t) => t.attributes.block_number === u.block_number && t.attributes.tx_from_address !== u.tx_from_address,
  );
  const opposite = u.kind === "buy" ? "sell" : "buy";

  const byWallet = new Map<string, CgTrade[]>();
  for (const t of sameSlot) {
    const list = byWallet.get(t.attributes.tx_from_address) ?? [];
    list.push(t);
    byWallet.set(t.attributes.tx_from_address, list);
  }

  const pos = (sig: string) => (blockOrder ? blockOrder.indexOf(sig) : -1);
  const userPos = pos(u.tx_hash);

  for (const [wallet, trades] of byWallet) {
    const fronts = trades.filter((t) => t.attributes.kind === u.kind);
    const backs = trades.filter((t) => t.attributes.kind === opposite);
    if (!fronts.length || !backs.length) continue;

    if (blockOrder && userPos >= 0) {
      const front = fronts.find((t) => { const p = pos(t.attributes.tx_hash); return p >= 0 && p < userPos; });
      const back = backs.find((t) => pos(t.attributes.tx_hash) > userPos);
      if (front && back) {
        return { attacker: wallet, frontRunTx: front.attributes.tx_hash, backRunTx: back.attributes.tx_hash, confirmed: true };
      }
    } else {
      return { attacker: wallet, frontRunTx: fronts[0].attributes.tx_hash, backRunTx: backs[0].attributes.tx_hash, confirmed: false };
    }
  }
  return null;
}
