// Independent accuracy audit of Undertow's per-swap numbers.
// Usage: npx tsx scripts/audit.mts <wallet> [<wallet> ...]
// Needs COINGECKO_API_KEY and a Helius SOLANA_RPC_URL (for Helius's independent transaction parser).
// Checks, per single-leg swap:
//   - token amount: CoinGecko trade vs Helius parsed transfers
//   - fill price and market reference: inside CoinGecko's own minute candles (±3%)
//   - slippage used never exceeds slippage allowed on router swaps (Jupiter, OKX, DFlow)
import { readFileSync, existsSync } from "node:fs";
import type { CgTrade } from "../src/lib/sources/coingecko";

// The parts of Helius's parsed-transaction response the audit reads.
type HeliusTransfer = { mint: string; fromUserAccount: string; toUserAccount: string; tokenAmount: number };
type HeliusTx = { signature: string; feePayer: string; tokenTransfers?: HeliusTransfer[] };
type Finding = { wallet: string; tx: string; kind: string; detail: string };
type PoolTrades = { data?: CgTrade[] };
type Ohlcv = { data?: { attributes?: { ohlcv_list?: number[][] } } };
if (existsSync(".env.local")) for (const l of readFileSync(".env.local", "utf8").split("\n")) { const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2]; }
const { analyzeWallet } = await import("../src/lib/analyze");
const KEY = process.env.COINGECKO_API_KEY!;
const HELIUS = new URL(process.env.SOLANA_RPC_URL!).searchParams.get("api-key")!;
const cg = async <T,>(p: string): Promise<T | null> => { const r = await fetch("https://pro-api.coingecko.com/api/v3" + p, { headers: { "x-cg-pro-api-key": KEY } }); if (!r.ok) return null; return (await r.json()) as T; };

const wallets = process.argv.slice(2);
if (!wallets.length) { console.error("Pass one or more wallet addresses."); process.exit(1); }
const findings: Finding[] = []; const stats = { swaps: 0, amountChecked: 0, amountBad: 0, refChecked: 0, refOutside: 0, fillChecked: 0, fillOutside: 0, noRef: 0, signerMismatch: 0 };
const flag = (w: string, tx: string, kind: string, detail: string) => findings.push({ wallet: w.slice(0, 6), tx, kind, detail });

for (const w of wallets) {
  let a; try { a = await analyzeWallet(w, { days: 7, maxTrades: 10 }); } catch (e) { flag(w, "-", "ANALYZE_FAILED", String(e).slice(0, 150)); continue; }
  const prim = a.trades.filter((t) => t.legIndex === 0 && t.legCount === 1); // single-leg swaps: cleanest to verify
  // Helius parsed transactions (independent parser)
  const sigs = prim.map((t) => t.tx);
  const parsed: HeliusTx[] = sigs.length ? await (await fetch(`https://api.helius.xyz/v0/transactions?api-key=${HELIUS}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ transactions: sigs }) })).json() : [];
  const byTx = new Map(parsed.map((p) => [p.signature, p]));
  for (const t of prim) {
    stats.swaps++;
    const p = byTx.get(t.tx);
    // A. Amounts: CoinGecko's token amounts vs Helius net transfers for the wallet
    if (p) {
      if (p.feePayer !== w) { stats.signerMismatch++; flag(w, t.tx, "RELAYER_PAID_FEE", `fee payer ${p.feePayer.slice(0,6)} (info: fee not charged to trader)`); }
      const traded = t.kind === "buy" ? t.toToken : t.fromToken;
      const net = (p.tokenTransfers ?? []).filter((x) => x.mint === traded).reduce((s: number, x) => s + (x.toUserAccount === w ? x.tokenAmount : 0) - (x.fromUserAccount === w ? x.tokenAmount : 0), 0);
      const tr = (await cg<PoolTrades>(`/onchain/networks/solana/pools/${t.pool}/trades/range?from=${new Date(Date.parse(t.time) - 60e3).toISOString().slice(0,16)}&to=${new Date(Date.parse(t.time) + 60e3).toISOString().slice(0,16)}&include_anomalous=true&per_page=300`))?.data?.find((x) => x.attributes.tx_hash === t.tx);
      if (tr && net !== 0) {
        const cgAmt = Number(t.kind === "buy" ? tr.attributes.to_token_amount : tr.attributes.from_token_amount);
        stats.amountChecked++;
        if (Math.abs(Math.abs(net) - cgAmt) / cgAmt > 0.005) { stats.amountBad++; flag(w, t.tx, "AMOUNT", `CoinGecko ${cgAmt} vs Helius ${Math.abs(net)}`); }
      }
      // B/C. Reference and fill vs CoinGecko minute candles (price of traded token in the other token)
      if (tr) {
        const ts = Math.floor(Date.parse(t.time) / 1000);
        const oh = await cg<Ohlcv>(`/onchain/networks/solana/pools/${t.pool}/ohlcv/minute?aggregate=1&before_timestamp=${ts + 60}&limit=4&currency=token&token=${traded}`);
        const candles: number[][] = oh?.data?.attributes?.ohlcv_list ?? [];
        if (candles.length) {
          const lo = Math.min(...candles.map((c) => c[3])), hi = Math.max(...candles.map((c) => c[2]));
          const fill = t.kind === "buy" ? Number(tr.attributes.from_token_amount) / Number(tr.attributes.to_token_amount) : Number(tr.attributes.to_token_amount) / Number(tr.attributes.from_token_amount);
          stats.fillChecked++;
          if (fill < lo * 0.97 || fill > hi * 1.03) { stats.fillOutside++; flag(w, t.tx, "FILL_OUTSIDE_CANDLES", `fill ${fill.toPrecision(5)} range ${lo.toPrecision(5)}-${hi.toPrecision(5)}`); }
          if (t.reference) {
            stats.refChecked++;
            if (t.reference.price < lo * 0.97 || t.reference.price > hi * 1.03) { stats.refOutside++; flag(w, t.tx, "REF_OUTSIDE_CANDLES", `ref ${t.reference.price.toPrecision(5)} range ${lo.toPrecision(5)}-${hi.toPrecision(5)} samples ${t.reference.sampleSize} age ${t.reference.secondsBefore}s`); }
          } else stats.noRef++;
        }
      }
    }
    // D. Internal consistency
    if (t.marketCostPct !== null && Math.abs(t.marketCostPct) > 15) flag(w, t.tx, "EXTREME_COST", `${t.marketCostPct.toFixed(2)}% on $${t.volumeUsd.toFixed(2)}`);
    if (t.limit && t.usedSlippageBps !== null && t.usedSlippageBps > t.limit.allowedBps + 50 && t.limit.source !== "pumpswap") flag(w, t.tx, "USED_GT_ALLOWED", `used ${t.usedSlippageBps} > allowed ${t.limit.allowedBps}`);
  }
  console.log(w.slice(0, 6), "txs", a.summary.trades, "cost $" + a.summary.totalCostUsd.toFixed(2), "on $" + a.summary.volumeUsd.toFixed(0), "causes", JSON.stringify(a.summary.causes), "slip", JSON.stringify(a.summary.slippage));
}
console.log("\nSTATS", stats);
const kinds: Record<string, number> = {}; for (const f of findings) kinds[f.kind] = (kinds[f.kind] ?? 0) + 1;
console.log("FINDINGS", kinds);
for (const f of findings) console.log(f.kind.padEnd(22), f.wallet, f.tx.slice(0, 10), f.detail);
