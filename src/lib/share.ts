// Signed report snapshots for share links.
//
// The share card is fetched by X's crawler, which won't wait ~15 s for a fresh analysis, and an
// image route that re-ran the analysis would let anyone spend our API credits past the rate limit.
// So when an analysis finishes, the server signs a small summary of it and the share link carries
// that token. The card route only verifies the signature and draws: no API calls, and nobody can
// put made-up numbers on a card for someone else's wallet.
// Server-only (uses the signing secret).

import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { WalletAnalysis } from "./analyze";
import { pricing } from "./engine/pricing";
import { flagCounts, rowsByTx } from "./present";

export type Snapshot = {
  wallet: string;
  /** end of the analysed window, unix seconds */
  at: number;
  trades: number;
  volumeUsd: number;
  totalCostUsd: number;
  sandwichCostUsd: number;
  sandwiched: number;
  calm: number;
  caution: number;
  hazard: number;
  typicalAllowedBps: number | null;
  /** most slippage the clean fills actually used (90th percentile), what the site calls "needed" */
  p90UsedBps: number | null;
  suggestedBps: number | null;
  /** slippage exposure (see WalletSummary.exposure); null on older tokens */
  exposedUsd: number | null;
  exposedAtSuggestedUsd: number | null;
  /** the priced swaps' volume and cost, which the percentage is worked out from; null on older tokens */
  pricedVolumeUsd: number | null;
  pricedCostUsd: number | null;
};

const VERSION = 1;

function secret(): Buffer | null {
  const s = process.env.SHARE_SECRET;
  if (s) return Buffer.from(s);
  // Fallback so share cards work without another env var: a one-way derivation of the API key.
  // Rotating the key invalidates old cards (they fall back to the generic card), nothing worse.
  const k = process.env.COINGECKO_API_KEY;
  return k ? createHash("sha256").update(`undertow-share-v1:${k}`).digest() : null;
}

const cents = (n: number) => Math.round(n * 100);
const b64 = (b: Buffer) => b.toString("base64url");
const sign = (key: Buffer, body: string) => createHmac("sha256", key).update(body).digest().subarray(0, 16);

export function snapshotOf(data: WalletAnalysis): Snapshot | null {
  const s = data.summary;
  if (!s.trades) return null;
  const flags = flagCounts(rowsByTx(data.trades));
  const price = pricing(data.trades);
  return {
    wallet: data.wallet,
    at: Math.floor(Date.parse(data.to) / 1000),
    trades: s.trades,
    volumeUsd: s.volumeUsd,
    totalCostUsd: s.totalCostUsd,
    sandwichCostUsd: s.sandwichCostUsd,
    sandwiched: s.sandwichedCount,
    ...flags,
    typicalAllowedBps: s.slippage.typicalAllowedBps,
    p90UsedBps: s.slippage.p90UsedBps,
    suggestedBps: s.slippage.suggestedBps,
    exposedUsd: s.exposure.swaps > 0 ? s.exposure.atLimitUsd : null,
    exposedAtSuggestedUsd: s.exposure.swaps > 0 ? s.exposure.atSuggestedUsd : null,
    pricedVolumeUsd: price.pricedVolumeUsd,
    pricedCostUsd: price.pricedCostUsd,
  };
}

/** A URL-safe signed token, or null if there is nothing to share or no secret configured. */
export function encodeSnapshot(snap: Snapshot | null): string | null {
  const key = secret();
  if (!snap || !key) return null;
  // Positional array keeps links short. Money in cents so the token round-trips exactly.
  const body = b64(
    Buffer.from(
      JSON.stringify([
        VERSION, snap.wallet, snap.at, snap.trades, cents(snap.volumeUsd), cents(snap.totalCostUsd), cents(snap.sandwichCostUsd),
        snap.sandwiched, snap.calm, snap.caution, snap.hazard, snap.typicalAllowedBps, snap.p90UsedBps, snap.suggestedBps,
        // appended fields: tokens made before them still decode
        snap.exposedUsd === null ? null : cents(snap.exposedUsd),
        snap.exposedAtSuggestedUsd === null ? null : cents(snap.exposedAtSuggestedUsd),
        snap.pricedVolumeUsd === null ? null : cents(snap.pricedVolumeUsd),
        snap.pricedCostUsd === null ? null : cents(snap.pricedCostUsd),
      ]),
    ),
  );
  return `${body}.${b64(sign(key, body))}`;
}

/** The snapshot if the token is genuine and belongs to this wallet; otherwise null. */
export function decodeSnapshot(token: string | null | undefined, wallet: string): Snapshot | null {
  const key = secret();
  if (!token || !key || token.length > 600) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const given = Buffer.from(sig, "base64url");
  const want = sign(key, body);
  if (given.length !== want.length || !timingSafeEqual(given, want)) return null;
  try {
    const a = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (!Array.isArray(a) || a[0] !== VERSION || a[1] !== wallet) return null;
    const [, w, at, trades, vol, total, sand, sandwiched, calm, caution, hazard, allowed, used, suggested, exposed, exposedSug, pricedVol, pricedCost] = a;
    const money = (v: unknown) => (typeof v === "number" ? v / 100 : null);
    return {
      wallet: w, at, trades, volumeUsd: vol / 100, totalCostUsd: total / 100, sandwichCostUsd: sand / 100,
      sandwiched, calm, caution, hazard, typicalAllowedBps: allowed, p90UsedBps: used, suggestedBps: suggested,
      exposedUsd: money(exposed), exposedAtSuggestedUsd: money(exposedSug),
      pricedVolumeUsd: money(pricedVol), pricedCostUsd: money(pricedCost),
    };
  } catch {
    return null;
  }
}
