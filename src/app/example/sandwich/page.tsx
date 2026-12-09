import type { Metadata } from "next";
import Undertow, { type Recorded } from "../../undertow";
import report from "@/data/example-sandwich.json";

// A real report saved on the day it caught a same-block sandwich. Live reports only cover the last
// 7 days, so this keeps a detection anyone can open. Nothing here is edited: it's the API's output.
const VICTIM_TX = "RfSRS96mirGw3yjchBiJLbNBbp68honFLoJQMU12eVnb9f19UJBZGdcqDvZyUdYdvJPNKEgLDxripKQZh8Zty4i";

export const metadata: Metadata = {
  title: "A sandwich Undertow caught · Undertow",
  description: "A real same-block sandwich on a PumpSwap buy, 9 Dec 2026: the bot bought just before, sold just after, and Undertow flagged it.",
};

const recorded: Recorded = {
  data: report as Recorded["data"],
  recordedAt: "9 Dec 2026, 10:58 UTC",
  note: (
    <>
      Saved because it caught a real sandwich: on 9 Dec a bot bought just before this wallet&apos;s $238.51 buy and sold just after, in the same block.{" "}
      <a href={`https://solscan.io/tx/${VICTIM_TX}`} target="_blank" rel="noreferrer">
        See the swap on Solscan
      </a>
      . Everything below is the report exactly as Undertow produced it then.
    </>
  ),
};

export default function SandwichExample() {
  return <Undertow recorded={recorded} />;
}
