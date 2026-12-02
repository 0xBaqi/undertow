// Sandwich detection (single-slot), following Solscan's definition: front-run, victim swap and
// back-run all land in the same slot, related through the same account, asset, opposite trade
// directions and the resulting balance change. They do NOT need to be adjacent: an attacker often
// buys early in a block, lets several victims buy after it, then sells.
// https://info.solscan.io/mev-sandwich-attacks-solana
//
// "Confirmed" requires all of:
//   - block order: front-run before the user, back-run after, same slot
//   - front-run in the user's direction, back-run opposite, by the same wallet (not the user)
//   - the back-run unwinds roughly the front-run's size (busy market makers trading around a user
//     in different sizes are not sandwiches; real case: slot 476412044)
//   - the round trip made the attacker money
// Multi-slot ("wide") sandwiches are not detected yet.

import type { CgTrade } from "../sources/coingecko";

export type Sandwich = {
  attacker: string;
  frontRunTx: string;
  backRunTx: string;
  /** true when confirmed against block order, size match and attacker profit */
  confirmed: boolean;
  /** positions in the block, when known */
  positions?: { front: number; user: number; back: number };
  /** attacker's gross gain on the round trip, in USD (before their fees and tips) */
  attackerGainUsd?: number;
  /** traders caught between the front-run and back-run, the user included */
  victimCount?: number;
  /**
   * The user's estimated loss: the attacker's gain split across its victims by trade size.
   * An estimate, like Solscan's "extracted amount": on-chain data shows what the bot gained, not
   * exactly what each victim would have paid without it.
   */
  estimatedLossUsd?: number;
};

/** Back-run size must be within this ratio of the front-run size (token amount). */
export const SIZE_TOLERANCE = 0.5;

// Traded-token amount: what a buy received, what a sell gave up. Quote amount: the other side.
const tokenAmount = (t: CgTrade) =>
  Number(t.attributes.kind === "buy" ? t.attributes.to_token_amount : t.attributes.from_token_amount);
const quoteAmount = (t: CgTrade) =>
  Number(t.attributes.kind === "buy" ? t.attributes.from_token_amount : t.attributes.to_token_amount);

function sizesMatch(front: CgTrade, back: CgTrade): boolean {
  const f = tokenAmount(front), b = tokenAmount(back);
  if (!(f > 0 && b > 0)) return false;
  return Math.abs(f - b) / Math.max(f, b) <= SIZE_TOLERANCE;
}

/** Attacker's gross gain in quote units, scaled to the smaller leg so partial unwinds compare fairly. */
function gainQuote(front: CgTrade, back: CgTrade): number {
  const scale = Math.min(tokenAmount(front), tokenAmount(back));
  const perTokenFront = quoteAmount(front) / tokenAmount(front);
  const perTokenBack = quoteAmount(back) / tokenAmount(back);
  // Bought low then sold high (buy-side sandwich) or sold high then bought back low (sell-side).
  return front.attributes.kind === "buy" ? (perTokenBack - perTokenFront) * scale : (perTokenFront - perTokenBack) * scale;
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
        const gain = gainQuote(front, back);
        const usdPerQuote = Number(front.attributes.volume_in_usd) / quoteAmount(front);
        const attackerGainUsd = Number.isFinite(usdPerQuote) ? gain * usdPerQuote : undefined;
        if (blockOrder && userPos >= 0) {
          const fp = pos(front.attributes.tx_hash), bp = pos(back.attributes.tx_hash);
          if (fp < 0 || bp < 0 || !(fp < userPos && userPos < bp)) continue;
          // Everyone else trading the front-run's direction between the two legs was pushed the same way.
          const victims = poolTrades.filter((t) => {
            const p = pos(t.attributes.tx_hash);
            return p > fp && p < bp && t.attributes.kind === u.kind && t.attributes.tx_from_address !== wallet;
          });
          const victimUsd = victims.reduce((sum, t) => sum + Number(t.attributes.volume_in_usd), 0);
          const share = victimUsd > 0 ? Number(u.volume_in_usd) / victimUsd : 0;
          const s: Sandwich = {
            attacker: wallet, frontRunTx: front.attributes.tx_hash, backRunTx: back.attributes.tx_hash,
            confirmed: gain > 0,
            positions: { front: fp, user: userPos, back: bp },
            attackerGainUsd,
            victimCount: victims.length,
            estimatedLossUsd: attackerGainUsd !== undefined && gain > 0 ? attackerGainUsd * share : undefined,
          };
          if (s.confirmed) return s;
          candidate ??= s; // wraps the user with matching size, but the attacker didn't profit
        } else {
          candidate ??= { attacker: wallet, frontRunTx: front.attributes.tx_hash, backRunTx: back.attributes.tx_hash, confirmed: false, attackerGainUsd };
        }
      }
    }
  }
  return candidate;
}
