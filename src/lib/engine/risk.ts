// Token risk for the tokens a wallet traded, from CoinGecko's onchain token info.
//
// Only facts that change what a trader should do are raised as warnings: someone can still mint
// more supply, someone can freeze holders' tokens, or the token is flagged as a honeypot. Holder
// concentration and the GeckoTerminal score are shown as context, never as warnings: CoinGecko's
// distribution counts pools, bonding curves and exchanges as holders, so a high "top 10" share is
// normal for a fresh memecoin and would cry wolf.

import type { CgTokenInfo } from "../sources/coingecko";

export type Authority = "revoked" | "active" | "unknown";

export type TokenRisk = {
  mint: string;
  mintAuthority: Authority;
  freezeAuthority: Authority;
  honeypot: boolean | "unknown";
  /** GeckoTerminal trust score, 0–100 */
  gtScore: number | null;
  /** share of supply in the 10 largest holders, % (pools and exchanges included) */
  top10Pct: number | null;
  holders: number | null;
  warnings: RiskWarning[];
};

export type RiskWarning = "MINT_AUTHORITY" | "FREEZE_AUTHORITY" | "HONEYPOT";

/**
 * CoinGecko's docs type these as nullable strings with "no" as the example and don't define the
 * values. "no" = no authority (revoked). null/empty = not known. Anything else (an address, "yes")
 * means an authority exists.
 */
export function authority(v: string | null | undefined): Authority {
  if (v === null || v === undefined || v.trim() === "") return "unknown";
  return v.trim().toLowerCase() === "no" ? "revoked" : "active";
}

const num = (v: unknown): number | null => {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) ? n : null;
};

export function tokenRisk(info: CgTokenInfo): TokenRisk {
  const a = info.data.attributes;
  const mintAuthority = authority(a.mint_authority);
  const freezeAuthority = authority(a.freeze_authority);
  const honeypot = a.is_honeypot === true ? true : a.is_honeypot === false ? false : "unknown";
  const warnings: RiskWarning[] = [];
  if (honeypot === true) warnings.push("HONEYPOT");
  if (mintAuthority === "active") warnings.push("MINT_AUTHORITY");
  if (freezeAuthority === "active") warnings.push("FREEZE_AUTHORITY");
  return {
    mint: a.address,
    mintAuthority,
    freezeAuthority,
    honeypot,
    gtScore: num(a.gt_score),
    top10Pct: num(a.holders?.distribution_percentage?.top_10),
    holders: num(a.holders?.count),
    warnings,
  };
}
