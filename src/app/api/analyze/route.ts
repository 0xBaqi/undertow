import { NextRequest, NextResponse } from "next/server";
import { analyzeWallet, type WalletAnalysis } from "@/lib/analyze";
import { encodeSnapshot, snapshotOf } from "@/lib/share";

export const runtime = "nodejs";
export const maxDuration = 60;

// Cost protection: cache results and rate-limit per IP (in-memory; per server instance).
const CACHE_MS = 10 * 60_000;
const cache = new Map<string, { at: number; data: WalletAnalysis & { share: string | null } }>();
const hits = new Map<string, number[]>();
const LIMIT = 10; // analyses per IP per 10 minutes

const isSolanaAddress = (s: string) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s);

// JupiterSwap amounts are bigint; JSON can't carry them natively.
const json = (data: unknown, status = 200) =>
  new NextResponse(JSON.stringify(data, (_k, v) => (typeof v === "bigint" ? v.toString() : v)), {
    status,
    headers: { "content-type": "application/json" },
  });

export async function GET(req: NextRequest) {
  const wallet = req.nextUrl.searchParams.get("wallet")?.trim() ?? "";
  if (!isSolanaAddress(wallet)) return json({ error: "That doesn't look like a Solana wallet address." }, 400);

  // A self-hosted copy without keys should say so, not "try again" (names only, never values).
  const missing = [
    !process.env.COINGECKO_API_KEY && "COINGECKO_API_KEY",
    process.env.SOLANA_RPC_URL?.includes("YOUR_KEY") && "SOLANA_RPC_URL",
  ].filter(Boolean);
  if (missing.length) return json({ error: `This server isn't set up yet: add ${missing.join(" and ")} to .env.local (see README).` }, 500);

  const cached = cache.get(wallet);
  if (cached && Date.now() - cached.at < CACHE_MS) return json({ ...cached.data, cached: true });

  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < CACHE_MS);
  if (recent.length >= LIMIT) return json({ error: "Too many analyses from your connection. Try again in a few minutes." }, 429);
  hits.set(ip, [...recent, now]);

  try {
    const analysis = await analyzeWallet(wallet, { days: 7, maxTrades: 20 });
    // Signed summary for the share link's card (see lib/share.ts).
    const data = { ...analysis, share: encodeSnapshot(snapshotOf(analysis)) };
    cache.set(wallet, { at: Date.now(), data });
    return json(data);
  } catch (e) {
    console.error("analyze failed", wallet, e);
    return json({ error: "Couldn't analyse this wallet right now. Please try again." }, 502);
  }
}
