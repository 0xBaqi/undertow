// Orchestrates a wallet analysis: CoinGecko trades -> per-trade pool context, tx, block order -> autopsy.
// Server-only (uses the CoinGecko key).

import { poolTradesInRange, tokenInfo, tokensMulti, walletTrades, type CgTrade, type TokenMeta } from "./sources/coingecko";
import { getBlockSignatures, getTransaction } from "./sources/solana";
import { autopsyTrade, legsByTx, summarize, type TradeAutopsy, type WalletSummary } from "./engine/autopsy";
import { WSOL } from "./engine/txcosts";
import { tokenRisk, type TokenRisk } from "./engine/risk";
import { QUOTE_LIKE } from "./present";

export type WalletAnalysis = {
  wallet: string;
  from: string;
  to: string;
  /** total swaps CoinGecko returned for the window, before limiting */
  totalTradesInWindow: number;
  trades: TradeAutopsy[];
  summary: WalletSummary;
  tokens: Record<string, TokenMeta>;
  /** CoinGecko token info for every non-quote token traded; missing when the lookup failed */
  risk: Record<string, TokenRisk>;
};

export async function analyzeWallet(
  wallet: string,
  opts: { days?: number; maxTrades?: number; concurrency?: number; onProgress?: (msg: string) => void } = {},
): Promise<WalletAnalysis> {
  const { days = 7, maxTrades = 25, concurrency = 4, onProgress } = opts;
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
  const txCache = new Map<string, ReturnType<typeof getTransaction> extends Promise<infer R> ? Promise<R | null> : never>();
  const results: TradeAutopsy[] = new Array(trades.length);
  let done = 0;
  // Small worker pool: fast enough for a page load, well inside CoinGecko (500/min) and RPC limits.
  const queue = trades.map((t, i) => [t, i] as const);
  const worker = async () => {
    for (let item = queue.shift(); item; item = queue.shift()) {
      const [trade, i] = item;
      const a = trade.attributes;
      const ts = Date.parse(a.block_timestamp);
      if (!txCache.has(a.tx_hash)) txCache.set(a.tx_hash, getTransaction(a.tx_hash).catch(() => null));
      const [poolTrades, tx] = await Promise.all([
        poolTradesInRange(a.pool_address!, new Date(ts - 3 * 60_000), new Date(ts + 60_000)).catch(() => [] as CgTrade[]),
        txCache.get(a.tx_hash)!,
      ]);
      const sameSlot = poolTrades.filter((t) => t.attributes.block_number === a.block_number);
      const needsOrder = sameSlot.some((t) => t.attributes.tx_from_address !== wallet);
      const blockOrder = needsOrder ? await getBlockSignatures(a.block_number).catch(() => undefined) : undefined;
      results[i] = autopsyTrade({ trade, poolTrades, tx, blockOrder, solUsd, leg: legs.get(trade.id) });
      onProgress?.(`analysed ${++done}/${trades.length}`);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, trades.length) }, worker));

  const mints = [...new Set(trades.flatMap((t) => [t.attributes.from_token_address, t.attributes.to_token_address]))];
  // Token risk for everything traded except SOL and stablecoins (USDC keeps a freeze authority by design).
  const riskMints = mints.filter((m) => !QUOTE_LIKE.has(m)).slice(0, 20);
  const [tokens, riskList] = await Promise.all([
    tokensMulti(mints).catch(() => ({})),
    Promise.all(riskMints.map((m) => tokenInfo(m).then(tokenRisk).catch(() => null))),
  ]);
  const risk: Record<string, TokenRisk> = {};
  for (const r of riskList) if (r) risk[r.mint] = r;
  return {
    wallet, from: from.toISOString(), to: to.toISOString(), totalTradesInWindow: mine.length,
    trades: results, summary: summarize(results), tokens, risk,
  };
}
