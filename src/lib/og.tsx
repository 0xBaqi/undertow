// Share cards (1200×630): the same cross-section as the site. Question above the waterline, answer below.
// Used by the site-wide Open Graph image and by each report's own card.

import { ImageResponse } from "next/og";
import type { Snapshot } from "./share";
import { bpsToPct, pct, usd } from "./present";

export const CARD = { width: 1200, height: 630 };

const C = { air: "#11414B", deep: "#0A2A33", foam: "#EEF5F2", kelp: "#93B5B0", green: "#3FBF8A", yellow: "#F2C14E", red: "#F0503C" };

// Instrument Sans, same as the site. Google serves TTF when no browser UA is sent.
async function loadFont(weight: number): Promise<ArrayBuffer> {
  const css = await (await fetch(`https://fonts.googleapis.com/css2?family=Instrument+Sans:wght@${weight}`)).text();
  const url = css.match(/src: url\((.+?)\)/)?.[1];
  if (!url) throw new Error("font url not found");
  return (await fetch(url)).arrayBuffer();
}
let fonts: Promise<{ name: string; data: ArrayBuffer; weight: 500 | 600; style: "normal" }[]> | null = null;
function getFonts() {
  fonts ??= Promise.all([loadFont(500), loadFont(600)])
    .then(([m, s]) => [
      { name: "Instrument Sans", data: m, weight: 500 as const, style: "normal" as const },
      { name: "Instrument Sans", data: s, weight: 600 as const, style: "normal" as const },
    ])
    .catch((e) => {
      fonts = null; // retry on the next request instead of caching the failure
      throw e;
    });
  return fonts;
}

const Flag = ({ color }: { color: string }) => (
  <svg width="34" height="40" viewBox="0 0 14 16">
    <rect x="0" y="0" width="1.6" height="16" rx="0.8" fill={C.kelp} />
    <path d="M1.6 1h11.4l-3 3.5 3 3.5H1.6z" fill={color} />
  </svg>
);

const Brand = () => (
  <div style={{ display: "flex", alignItems: "center", gap: 18, fontSize: 36, fontWeight: 600 }}>
    <svg width="56" height="56" viewBox="0 0 64 64">
      <rect width="64" height="64" rx="15" fill="#0B2A33" />
      <path d="M10 24c5.5-4.5 10-4.5 15.5 0s10 4.5 15.5 0 9-4.5 13 -1" fill="none" stroke={C.foam} strokeWidth="5" strokeLinecap="round" />
      <path d="M10 40c5.5 5 10 5 15.5 0s10-5 15.5 0 9 5 13 1" fill="none" stroke={C.red} strokeWidth="7" strokeLinecap="round" />
    </svg>
    undertow
  </div>
);

const WAVE = "M0 14 Q30 4 60 14 T120 14 T180 14 T240 14 T300 14 T360 14 T420 14 T480 14 T540 14 T600 14 T660 14 T720 14 T780 14 T840 14 T900 14 T960 14 T1020 14 T1080 14 T1140 14 T1200 14";
const Waterline = () => (
  <svg width="1200" height="28" viewBox="0 0 1200 28" style={{ marginTop: -14 }}>
    <path d={`${WAVE} V28 H0 Z`} fill={C.deep} />
    <path d={WAVE} fill="none" stroke="rgba(238,245,242,0.55)" strokeWidth="2" />
  </svg>
);

function Card({ above, below, aboveHeight = 400 }: { above: React.ReactNode; below: React.ReactNode; aboveHeight?: number }) {
  return (
    <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", background: C.deep, color: C.foam, fontFamily: "Instrument Sans" }}>
      <div style={{ display: "flex", flexDirection: "column", background: C.air, padding: "56px 80px 48px", height: aboveHeight }}>
        <Brand />
        {above}
      </div>
      <Waterline />
      {below}
    </div>
  );
}

async function render(node: React.ReactElement, headers?: Record<string, string>) {
  return new ImageResponse(node, { ...CARD, fonts: await getFonts(), headers });
}

export function genericCard(headers?: Record<string, string>) {
  return render(
    <Card
      above={
        <div style={{ marginTop: 64, fontSize: 80, fontWeight: 600, letterSpacing: -2.8, lineHeight: 1.02, maxWidth: 900 }}>
          See what your Solana trades really cost.
        </div>
      }
      below={
        <div style={{ display: "flex", alignItems: "center", gap: 40, padding: "48px 80px", fontSize: 30, color: C.kelp }}>
          <div style={{ display: "flex", alignItems: "center", gap: 14 }}><Flag color={C.green} /> calm fills</div>
          <div style={{ display: "flex", alignItems: "center", gap: 14 }}><Flag color={C.yellow} /> loose slippage</div>
          <div style={{ display: "flex", alignItems: "center", gap: 14 }}><Flag color={C.red} /> moved the price</div>
        </div>
      }
    />,
    headers,
  );
}

export const shortWallet = (w: string) => `${w.slice(0, 4)}…${w.slice(-4)}`;
const day = (unix: number) =>
  new Date(unix * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** The headline sentence, shared by the card, the page title and the X post. */
export function headline(s: Snapshot) {
  const swaps = s.trades === 1 ? "swap" : `${s.trades} swaps`;
  return s.totalCostUsd >= 0
    ? { lead: `${shortWallet(s.wallet)}'s last ${swaps} cost`, amount: usd(s.totalCostUsd), tail: "more than the market." }
    : { lead: `${shortWallet(s.wallet)}'s last ${swaps} came in`, amount: usd(s.totalCostUsd), tail: "better than the market." };
}

export function walletCard(s: Snapshot, headers?: Record<string, string>) {
  const h = headline(s);
  // Older links don't say how much of the volume was priced, so their card leaves the percentage out.
  const priced = s.pricedVolumeUsd !== null && s.pricedVolumeUsd > 0 && s.pricedCostUsd !== null ? { volume: s.pricedVolumeUsd, cost: s.pricedCostUsd } : null;
  // One line on the cause that matters most for this wallet, in the site's own words.
  const note =
    s.sandwiched > 0
      ? `${s.sandwiched} sandwiched, ${usd(s.sandwichCostUsd)} taken by bots (est.)`
      : s.typicalAllowedBps !== null && s.suggestedBps !== null && s.exposedUsd !== null && s.exposedAtSuggestedUsd !== null && s.typicalAllowedBps > s.suggestedBps * 1.5
        ? `${bpsToPct(s.typicalAllowedBps)} slippage left ${usd(s.exposedUsd)} open to bots, ${bpsToPct(s.suggestedBps)} would leave ${usd(s.exposedAtSuggestedUsd)}`
        : s.typicalAllowedBps !== null && s.suggestedBps !== null && s.p90UsedBps !== null && s.typicalAllowedBps > s.suggestedBps * 1.5
        ? `allows ${bpsToPct(s.typicalAllowedBps)} slippage, ${s.p90UsedBps === 0 ? "fills used none of it" : `fills needed ${bpsToPct(s.p90UsedBps)}`}`
        : s.typicalAllowedBps !== null && s.typicalAllowedBps >= 1000 && s.exposedUsd !== null && s.exposedUsd > 0
        ? `${bpsToPct(s.typicalAllowedBps)} slippage left ${usd(s.exposedUsd)} open to bots`
        : null;
  const flag = (color: string, n: number, label: string) => (
    <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
      <Flag color={color} />
      <span style={{ color: C.foam, fontWeight: 600 }}>{n}</span>
      <span>{label}</span>
    </div>
  );
  return render(
    <Card
      above={
        <div style={{ display: "flex", flexDirection: "column", marginTop: 34 }}>
          <div style={{ fontSize: 36, color: C.kelp }}>{h.lead}</div>
          <div style={{ display: "flex", alignItems: "baseline", gap: 26 }}>
            <div style={{ fontSize: 132, fontWeight: 600, letterSpacing: -5, lineHeight: 1.04, color: s.sandwiched ? C.red : s.totalCostUsd < 0 ? C.green : C.foam }}>{h.amount}</div>
            <div style={{ fontSize: 36, color: C.kelp }}>{h.tail}</div>
          </div>
        </div>
      }
      below={
        <div style={{ display: "flex", flexDirection: "column", justifyContent: "center", flexGrow: 1, gap: 30, padding: "0 80px 14px", fontSize: 28, color: C.kelp }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <div style={{ display: "flex" }}>
              <span style={{ color: C.foam, fontWeight: 600, marginRight: 10 }}>{priced ? pct((priced.cost / priced.volume) * 100) : usd(s.volumeUsd)}</span>
              <span>{priced ? `${priced.cost >= 0 ? "on top of" : "under"} ${usd(priced.volume)} in ${s.volumeUsd - priced.volume > 0.01 ? "priced swaps" : "swaps"}` : "in swaps"}</span>
            </div>
            {note ? <div style={{ display: "flex", color: C.foam, fontSize: 26 }}>{note}</div> : null}
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 36 }}>
            {flag(C.green, s.calm, "calm")}
            {flag(C.yellow, s.caution, "loose slippage")}
            {flag(C.red, s.hazard, s.sandwiched ? "hazard" : "moved the price")}
            <div style={{ display: "flex", marginLeft: "auto", fontSize: 24 }}>as of {day(s.at)}</div>
          </div>
        </div>
      }
    />,
    headers,
  );
}
