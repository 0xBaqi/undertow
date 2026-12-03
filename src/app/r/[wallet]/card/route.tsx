import type { NextRequest } from "next/server";
import { genericCard, walletCard } from "@/lib/og";
import { decodeSnapshot } from "@/lib/share";

export const runtime = "nodejs";

// A report's share card. Draws only what the signed token says (lib/share.ts): no analysis runs here.
export async function GET(req: NextRequest, { params }: { params: Promise<{ wallet: string }> }) {
  const { wallet } = await params;
  const snap = decodeSnapshot(req.nextUrl.searchParams.get("s"), wallet);
  if (!snap) return genericCard({ "cache-control": "public, max-age=3600" });
  // The token fixes every number on the card, so the image never changes for a given URL.
  return walletCard(snap, { "cache-control": "public, max-age=31536000, immutable" });
}
