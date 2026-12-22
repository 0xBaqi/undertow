import type { Metadata } from "next";
import Undertow, { type Recorded } from "../undertow";
import report from "@/data/example-wallet.json";

// The example is saved, not live. A live example thins out as the wallet's swaps leave the 7-day
// window: the first one went from 20 swaps to 4 within two weeks. This is the API's own output.
export const metadata: Metadata = {
  title: "Example report · Undertow",
  description: "A real wallet's last 20 Solana swaps, each priced against the market at the moment it happened.",
};

const recorded: Recorded = {
  // JSON carries the raw token amounts as strings, as it does for live reports.
  data: report as unknown as Recorded["data"],
  recordedAt: "22 Dec 2026, 18:27 UTC",
  note: <>A real wallet&apos;s report, saved so the example stays the same. Paste any wallet above for a live one.</>,
};

export default function Example() {
  return <Undertow recorded={recorded} />;
}
