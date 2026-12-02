// Sandwich detection: another wallet trades the same direction just before the user in the
// same slot, then the opposite direction just after, unwinding about the same size.
// CoinGecko gives the trades in the slot; the block's signature list gives the order.
//
// Busy market-making bots often buy and sell in the same slot around unrelated users, far
// apart in the block and in different sizes. Those are not sandwiches, so "confirmed" needs:
//   - front-run and back-run tightly around the user (bundles execute back to back), and
//   - the back-run unwinding roughly what the front-run bought.

import type { CgTrade } from "../sources/coingecko";

export type Sandwich = {
  attacker: string;
  frontRunTx: string;
  backRunTx: string;
  /** true when confirmed against the block's transaction order, position gap and size */
  confirmed: boolean;
  /** positions in the block, when known */
  positions?: { front: number; user: number; back: number };
};

/** Max transactions between the user and each leg for a confirmed sandwich. */
export const MAX_GAP = 3;
/** Back-run size must be within this ratio of the front-run size (token amount). */
export const SIZE_TOLERANCE = 0.5;

// Token amount on the traded token side: what a buy received, what a sell gave up.
const tokenAmount = (t: CgTrade) =>
  Number(t.attributes.kind === "buy" ? t.attributes.to_token_amount : t.attributes.from_token_amount);

function sizesMatch(front: CgTrade, back: CgTrade): boolean {
  const f = tokenAmount(front), b = tokenAmount(back);
  if (!(f > 0 && b > 0)) return false;
  return Math.abs(f - b) / Math.max(f, b) <= SIZE_TOLERANCE;
}

export function detectSandwich(user: CgTrade, poolTrades: CgTrade[], blockOrder?: string[]): Sandwich | null {
  const u = user.attributes;
  const opposite = u.kind === "buy" ? "sell" : "buy";
  const byWallet = new Map<string, CgTrade[]>();
  for (const t of poolTrades) {
    const a = t.attributes;
    if (a.block_number !== u.block_number || a.tx_from_address === u.tx_from_address) continue;
    byWallet.set(a.tx_from_address, [...(byWallet.get(a.tx_from_address) ?? []), t]);
  }

  const pos = (sig: string) => (blockOrder ? blockOrder.indexOf(sig) : -1);
  const userPos = pos(u.tx_hash);
  let candidate: Sandwich | null = null;

  for (const [wallet, trades] of byWallet) {
    const fronts = trades.filter((t) => t.attributes.kind === u.kind);
    const backs = trades.filter((t) => t.attributes.kind === opposite);
    for (const front of fronts) {
      for (const back of backs) {
        if (!sizesMatch(front, back)) continue;
        if (blockOrder && userPos >= 0) {
          const fp = pos(front.attributes.tx_hash), bp = pos(back.attributes.tx_hash);
          if (fp < 0 || bp < 0 || !(fp < userPos && userPos < bp)) continue;
          const s: Sandwich = {
            attacker: wallet, frontRunTx: front.attributes.tx_hash, backRunTx: back.attributes.tx_hash,
            confirmed: userPos - fp <= MAX_GAP && bp - userPos <= MAX_GAP,
            positions: { front: fp, user: userPos, back: bp },
          };
          if (s.confirmed) return s;
          candidate ??= s; // wraps the user with matching size, but too spread out to call it
        } else {
          candidate ??= { attacker: wallet, frontRunTx: front.attributes.tx_hash, backRunTx: back.attributes.tx_hash, confirmed: false };
        }
      }
    }
  }
  return candidate;
}
