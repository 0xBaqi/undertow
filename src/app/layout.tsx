import type { Metadata, Viewport } from "next";
import { Instrument_Sans } from "next/font/google";
import "./globals.css";

const sans = Instrument_Sans({ subsets: ["latin"], variable: "--font-sans", display: "swap" });

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000"),
  title: "Undertow: see what your Solana trades really cost",
  description:
    "Paste a Solana wallet. Undertow prices every swap against the market at the moment it happened and shows what you paid on top, how much your slippage setting left open to bots, and the setting your fills actually needed.",
  openGraph: { title: "Undertow", description: "See what your Solana trades really cost.", type: "website" },
  twitter: { card: "summary_large_image", title: "Undertow", description: "See what your Solana trades really cost." },
};

export const viewport: Viewport = { themeColor: "#0B2A33", colorScheme: "dark" };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={sans.variable}>
      <body>{children}</body>
    </html>
  );
}
