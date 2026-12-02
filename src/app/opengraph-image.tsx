import { ImageResponse } from "next/og";

export const alt = "Undertow: see what your Solana trades really cost";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

// Share card: the same cross-section as the site. Question above the waterline, flags below.
// Instrument Sans for the card, same as the site. Google serves TTF when no browser UA is sent.
async function font(weight: number): Promise<ArrayBuffer> {
  const css = await (await fetch(`https://fonts.googleapis.com/css2?family=Instrument+Sans:wght@${weight}`)).text();
  const url = css.match(/src: url\((.+?)\)/)?.[1];
  if (!url) throw new Error("font url not found");
  return (await fetch(url)).arrayBuffer();
}

export default async function OpenGraphImage() {
  const flag = (color: string) => (
    <svg width="34" height="40" viewBox="0 0 14 16">
      <rect x="0" y="0" width="1.6" height="16" rx="0.8" fill="#93B5B0" />
      <path d="M1.6 1h11.4l-3 3.5 3 3.5H1.6z" fill={color} />
    </svg>
  );
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", background: "#0A2A33", color: "#EEF5F2", fontFamily: "Instrument Sans" }}>
        <div style={{ display: "flex", flexDirection: "column", background: "#11414B", padding: "64px 80px 56px", height: 400 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 18, fontSize: 36, fontWeight: 600 }}>
            <svg width="56" height="56" viewBox="0 0 64 64">
              <rect width="64" height="64" rx="15" fill="#0B2A33" />
              <path d="M10 24c5.5-4.5 10-4.5 15.5 0s10 4.5 15.5 0 9-4.5 13 -1" fill="none" stroke="#EEF5F2" strokeWidth="5" strokeLinecap="round" />
              <path d="M10 40c5.5 5 10 5 15.5 0s10-5 15.5 0 9 5 13 1" fill="none" stroke="#F0503C" strokeWidth="7" strokeLinecap="round" />
            </svg>
            undertow
          </div>
          <div style={{ marginTop: 56, fontSize: 80, fontWeight: 600, letterSpacing: -2.8, lineHeight: 1.02, maxWidth: 900 }}>
            See what your Solana trades really cost.
          </div>
        </div>
        <svg width="1200" height="28" viewBox="0 0 1200 28" style={{ marginTop: -14 }}>
          <path
            d="M0 14 Q30 4 60 14 T120 14 T180 14 T240 14 T300 14 T360 14 T420 14 T480 14 T540 14 T600 14 T660 14 T720 14 T780 14 T840 14 T900 14 T960 14 T1020 14 T1080 14 T1140 14 T1200 14 V28 H0 Z"
            fill="#0A2A33"
          />
          <path
            d="M0 14 Q30 4 60 14 T120 14 T180 14 T240 14 T300 14 T360 14 T420 14 T480 14 T540 14 T600 14 T660 14 T720 14 T780 14 T840 14 T900 14 T960 14 T1020 14 T1080 14 T1140 14 T1200 14"
            fill="none"
            stroke="rgba(238,245,242,0.55)"
            strokeWidth="2"
          />
        </svg>
        <div style={{ display: "flex", alignItems: "center", gap: 40, padding: "48px 80px", fontSize: 30, color: "#93B5B0" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 14 }}>{flag("#3FBF8A")} calm fills</div>
          <div style={{ display: "flex", alignItems: "center", gap: 14 }}>{flag("#F2C14E")} loose slippage</div>
          <div style={{ display: "flex", alignItems: "center", gap: 14 }}>{flag("#F0503C")} sandwiched</div>
        </div>
      </div>
    ),
    {
      ...size,
      fonts: [
        { name: "Instrument Sans", data: await font(500), weight: 500, style: "normal" },
        { name: "Instrument Sans", data: await font(600), weight: 600, style: "normal" },
      ],
    },
  );
}
