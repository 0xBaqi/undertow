// Key-day probe: confirms the CoinGecko endpoints Undertow depends on work for Solana.
// Usage: COINGECKO_API_KEY=... npm run probe -- <solana-wallet-address>
// Reads COINGECKO_API_KEY and SOLANA_RPC_URL from .env.local if present.

import { readFileSync, existsSync } from "node:fs";
import type { CgTrade } from "../src/lib/sources/coingecko";

if (existsSync(".env.local")) {
  for (const line of readFileSync(".env.local", "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

const KEY = process.env.COINGECKO_API_KEY;
const RPC = process.env.SOLANA_RPC_URL ?? "https://api.mainnet-beta.solana.com";
const BASE = "https://pro-api.coingecko.com/api/v3";
const wallet = process.argv[2];

if (!KEY) { console.error("Set COINGECKO_API_KEY (in .env.local or the environment)."); process.exit(1); }
if (!wallet) { console.error("Pass a Solana wallet address with swaps in the last 30 days."); process.exit(1); }

const iso = (d: Date) => d.toISOString().slice(0, 16);
async function cg(path: string, params: Record<string, string>) {
  const url = new URL(BASE + path);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const res = await fetch(url, { headers: { "x-cg-pro-api-key": KEY! } });
  const body = await res.text();
  return { status: res.status, json: res.ok ? JSON.parse(body) : null, body };
}
const pass = (msg: string) => console.log(`  PASS  ${msg}`);
const fail = (msg: string) => { console.log(`  FAIL  ${msg}`); process.exitCode = 1; };

// 1. Wallet trades on Solana
console.log("\n1. Trades by wallet address (network = solana)");
const now = new Date();
const from = new Date(now.getTime() - 29 * 86400_000);
const w = await cg(`/onchain/networks/solana/wallets/${wallet}/trades`, { from: iso(from), to: iso(now), include_anomalous: "true", per_page: "50" });
if (w.status !== 200) { fail(`HTTP ${w.status}: ${w.body.slice(0, 200)}`); process.exit(1); }
const trades = w.json.data as CgTrade[];
if (trades.length) pass(`${trades.length} trades returned for the last 29 days`);
else fail("0 trades. Try a busier wallet.");
if (!trades.length) process.exit(1);
const t = trades[0].attributes;
console.log(`        latest: ${t.kind} $${Number(t.volume_in_usd).toFixed(2)} in pool ${t.pool_address} (${t.pool_dex}) slot ${t.block_number}`);
if (t.pool_address) pass("pool_address present (needed for the market reference)");
else fail("pool_address missing");

// 2. Pool trades around that trade, anomalous included
console.log("\n2. Trades within time range by pool, around that trade");
const ts = Date.parse(t.block_timestamp);
const p = await cg(`/onchain/networks/solana/pools/${t.pool_address}/trades/range`, {
  from: iso(new Date(ts - 5 * 60_000)), to: iso(new Date(ts + 2 * 60_000)), include_anomalous: "true", per_page: "300",
});
if (p.status !== 200) { fail(`HTTP ${p.status}: ${p.body.slice(0, 200)}`); process.exit(1); }
const poolTrades = p.json.data as CgTrade[];
pass(`${poolTrades.length} pool trades in the window`);
if (poolTrades.some((x) => x.attributes.tx_hash === t.tx_hash)) pass("the user's own trade appears in the pool feed");
else fail("user's trade NOT in the pool feed");
const before = poolTrades.filter((x) => x.attributes.block_number < t.block_number);
if (before.length) pass(`${before.length} earlier trades available for the market reference`);
else fail("no earlier trades in window");
const anomalous = poolTrades.filter((x) => x.attributes.is_anomalous).length;
console.log(`        anomalous trades in window: ${anomalous} (would be hidden without include_anomalous)`);

// 3. Same-slot ordering via the block
console.log("\n3. Same-slot ordering from the block");
const sameSlot = poolTrades.filter((x) => x.attributes.block_number === t.block_number);
const res = await fetch(RPC, {
  method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getBlock", params: [t.block_number, { encoding: "json", transactionDetails: "signatures", rewards: false, maxSupportedTransactionVersion: 0 }] }),
});
const blk = (await res.json()) as { result?: { signatures?: string[] }; error?: unknown };
const order: string[] = blk.result?.signatures ?? [];
if (order.length) pass(`block ${t.block_number} has ${order.length} transactions; the slot matches CoinGecko's block_number`);
else fail(`getBlock failed: ${JSON.stringify(blk.error ?? {}).slice(0, 200)}`);
for (const x of sameSlot) {
  const a = x.attributes;
  console.log(`        #${String(order.indexOf(a.tx_hash)).padStart(4)}  ${a.kind.padEnd(4)}  ${a.tx_from_address.slice(0, 6)}  $${Number(a.volume_in_usd).toFixed(2)}${a.tx_hash === t.tx_hash ? "  <- user" : ""}`);
}

// Bonus: token info fields used for the risk line
console.log("\n4. Token info (risk fields)");
const token = t.kind === "buy" ? t.to_token_address : t.from_token_address;
const ti = await cg(`/onchain/networks/solana/tokens/${token}/info`, {});
if (ti.status === 200) {
  const a = ti.json.data.attributes;
  pass(`${a.symbol}: gt_score=${a.gt_score} mint_authority=${a.mint_authority} freeze_authority=${a.freeze_authority} honeypot=${a.is_honeypot}`);
} else fail(`HTTP ${ti.status}`);

console.log(process.exitCode ? "\nSome checks failed. Send this output to Claude." : "\nAll checks passed. The data plan holds.");
