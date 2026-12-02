// Orchestrates a wallet analysis: CoinGecko trades -> per-trade pool context, tx, block order -> autopsy.
// Server-only (uses the CoinGecko key).

import { poolTradesInRange, walletTrades, type CgTrade } from "./sources/coingecko";
import { getBlockSignatures, getTransaction } from "./sources/solana";
import { autopsyTrade, legsByTx, summarize, type TradeAutopsy, type WalletSummary } from "./engine/autopsy";
import { WSOL } from "./engine/txcosts";

export type WalletAnalysis = { wallet: string; from: string; to: string; trades: TradeAutopsy[]; summary: WalletSummary };

export async function analyzeWallet(
  wallet: string,
  opts: { days?: number; maxTrades?: number; onProgress?: (msg: string) => void } = {},
): Promise<WalletAnalysis> {
  const { days = 7, maxTrades = 25, onProgress } = opts;
  const to = new Date();
  const from = new Date(to.getTime() - Math.min(days, 30) * 86_400_000);

  const all = await walletTrades(wallet, from, to);
  const mine = all
    .filter((t) => t.attributes.tx_from_address === wallet && t.attributes.pool_address)
    .sort((a, b) => b.attributes.block_number - a.attributes.block_number);
  // Keep the latest `maxTrades` transactions, with every leg of each.
  const keepTx = new Set<string>();
  for (const t of mine) {
    if (keepTx.size >= maxTrades && !keepTx.has(t.attributes.tx_hash)) break;
    keepTx.add(t.attributes.tx_hash);
  }
  const trades = mine.filter((t) => keepTx.has(t.attributes.tx_hash));
  onProgress?.(`${all.length} trades found, analysing ${keepTx.size} transactions (${trades.length} legs)`);

  // A SOL price to value fees on trades with no SOL leg.
  const solTrade = all.find((t) => t.attributes.from_token_address === WSOL || t.attributes.to_token_address === WSOL);
  const solUsd = solTrade
    ? Number(solTrade.attributes.from_token_address === WSOL ? solTrade.attributes.price_from_in_usd : solTrade.attributes.price_to_in_usd)
    : undefined;

  const legs = legsByTx(trades);
  const txCache = new Map<string, Awaited<ReturnType<typeof getTransaction>>>();
  const results: TradeAutopsy[] = [];
  // Sequential on purpose: keeps us well inside CoinGecko and RPC rate limits.
  for (const [i, trade] of trades.entries()) {
    const a = trade.attributes;
    const ts = Date.parse(a.block_timestamp);
    const [poolTrades, tx] = await Promise.all([
      poolTradesInRange(a.pool_address!, new Date(ts - 3 * 60_000), new Date(ts + 60_000)).catch(() => [] as CgTrade[]),
      txCache.has(a.tx_hash)
        ? Promise.resolve(txCache.get(a.tx_hash)!)
        : getTransaction(a.tx_hash).catch(() => null).then((tx) => (txCache.set(a.tx_hash, tx), tx)),
    ]);
    const sameSlot = poolTrades.filter((t) => t.attributes.block_number === a.block_number);
    const needsOrder = sameSlot.some((t) => t.attributes.tx_from_address !== wallet);
    const blockOrder = needsOrder ? await getBlockSignatures(a.block_number).catch(() => undefined) : undefined;
    results.push(autopsyTrade({ trade, poolTrades, tx, blockOrder, solUsd, leg: legs.get(trade.id) }));
    onProgress?.(`analysed ${i + 1}/${trades.length}`);
  }

  return { wallet, from: from.toISOString(), to: to.toISOString(), trades: results, summary: summarize(results) };
}
