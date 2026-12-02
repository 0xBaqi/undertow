// End-to-end run of the engine on a live wallet.
// Usage: npx tsx scripts/autopsy-wallet.ts <wallet> [maxTrades]
import { readFileSync, existsSync } from "node:fs";
if (existsSync(".env.local")) {
  for (const line of readFileSync(".env.local", "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
  }
}

const { analyzeWallet } = await import("../src/lib/analyze");

const wallet = process.argv[2];
const max = Number(process.argv[3] ?? 15);
if (!wallet) throw new Error("usage: autopsy-wallet <wallet> [maxTrades]");

const { trades, summary } = await analyzeWallet(wallet, { days: 7, maxTrades: max, onProgress: (m) => console.error(m) });
console.table(trades.map((r) => ({
  tx: r.tx.slice(0, 8) + (r.legCount > 1 ? ` ${r.legIndex + 1}/${r.legCount}` : ""), kind: r.kind, usd: r.volumeUsd.toFixed(2),
  vsMarketUsd: r.marketCostUsd?.toFixed(3), vsMarketPct: r.marketCostPct?.toFixed(2),
  allowed: r.limit ? `${r.limit.allowedBps} (${r.limit.source})` : "app-set", used: r.usedSlippageBps, feeUsd: r.networkFeeUsd.toFixed(4), tipUsd: r.tipUsd.toFixed(4),
  sandwich: r.sandwich ? (r.sandwich.confirmed ? "YES" : "maybe") : "", cause: r.cause,
})));
console.log(JSON.stringify(summary, null, 2));
