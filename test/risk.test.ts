import { describe, expect, it } from "vitest";
import { authority, tokenRisk } from "@/lib/engine/risk";
import type { CgTokenInfo } from "@/lib/sources/coingecko";

// Shape and values from CoinGecko's documented example response (WOJAK, Solana).
const wojak = (over: Partial<CgTokenInfo["data"]["attributes"]> = {}): CgTokenInfo => ({
  data: {
    attributes: {
      address: "8J69rbLTzWWgUJziFY8jeu5tDwEPBwUz4pKBMr5rpump", name: "Wojak", symbol: "WOJAK",
      gt_score: 72.74778837438193, mint_authority: "no", freeze_authority: "no", is_honeypot: "unknown",
      holders: { count: 19901, distribution_percentage: { top_10: "32.9547", "11_20": "7.1417", "21_40": "9.5026", rest: "50.401" } },
      ...over,
    },
  },
});

describe("token risk", () => {
  it("reads the documented example as clean, with context numbers", () => {
    expect(tokenRisk(wojak())).toEqual({
      mint: "8J69rbLTzWWgUJziFY8jeu5tDwEPBwUz4pKBMr5rpump", mintAuthority: "revoked", freezeAuthority: "revoked", honeypot: "unknown",
      gtScore: 72.74778837438193, top10Pct: 32.9547, holders: 19901, warnings: [],
    });
  });

  it("warns on live authorities and honeypots, honeypot first", () => {
    const r = tokenRisk(wojak({ mint_authority: "BJE5MMbqXjVwjAF7oxwPYXnTXDyspzZyt4vwenNw5ruG", freeze_authority: "yes", is_honeypot: true }));
    expect(r.warnings).toEqual(["HONEYPOT", "MINT_AUTHORITY", "FREEZE_AUTHORITY"]);
  });

  it("treats missing values as unknown, never as safe or unsafe", () => {
    expect(authority(null)).toBe("unknown");
    expect(authority(undefined)).toBe("unknown");
    expect(authority("")).toBe("unknown");
    expect(authority("No")).toBe("revoked");
    const r = tokenRisk(wojak({ mint_authority: null, freeze_authority: undefined, gt_score: null, holders: null, is_honeypot: false }));
    expect(r).toMatchObject({ mintAuthority: "unknown", freezeAuthority: "unknown", honeypot: false, gtScore: null, top10Pct: null, holders: null, warnings: [] });
  });

  it("does not warn on holder concentration (pools and exchanges count as holders)", () => {
    const r = tokenRisk(wojak({ holders: { count: 40, distribution_percentage: { top_10: "97.1" } } }));
    expect(r.top10Pct).toBe(97.1);
    expect(r.warnings).toEqual([]);
  });
});
