import type { Metadata } from "next";
import { headline } from "@/lib/og";
import { decodeSnapshot } from "@/lib/share";
import Undertow from "../../undertow";

type Props = { params: Promise<{ wallet: string }>; searchParams: Promise<{ s?: string | string[] }> };

// A shared report. The page runs a fresh analysis in the browser; the link preview shows the
// signed snapshot taken when the link was made, dated, so the numbers on X are the ones that were shared.
export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { wallet } = await params;
  const s = (await searchParams).s;
  const token = typeof s === "string" ? s : undefined;
  const snap = decodeSnapshot(token, wallet);
  if (!snap || !token) return { robots: { index: false } };
  const h = headline(snap);
  const title = `${h.lead} ${h.amount} ${h.tail}`;
  const description = "Undertow prices every Solana swap against the market at the moment it happened. Check any wallet.";
  const image = { url: `/r/${wallet}/card?s=${encodeURIComponent(token)}`, width: 1200, height: 630, alt: title };
  return {
    title: `${title} | Undertow`,
    description,
    robots: { index: false },
    openGraph: { title, description, type: "website", images: [image] },
    twitter: { card: "summary_large_image", title, description, images: [image] },
  };
}

export default async function SharedReport({ params }: Props) {
  const { wallet } = await params;
  return <Undertow initialWallet={wallet} />;
}
