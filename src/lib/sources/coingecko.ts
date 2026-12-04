// CoinGecko onchain API client (Pro / Analyst plan).
import { cleanLabel } from "../clean";
// Every number Undertow shows traces back to one of these calls.
// Docs: https://docs.coingecko.com/reference/onchain-wallets-overview

const BASE = process.env.COINGECKO_BASE_URL ?? "https://pro-api.coingecko.com/api/v3";

export const NETWORK = "solana";

export type CgTrade = {
  id: string;
  type: "trade";
  attributes: {
    block_number: number; // Solana slot
    block_timestamp: string;
    tx_hash: string;
    tx_from_address: string;
    kind: "buy" | "sell";
    from_token_address: string;
    to_token_address: string;
    from_token_amount: string;
    to_token_amount: string;
    price_from_in_usd: string;
    price_to_in_usd: string;
    price_from_in_currency_token: string;
    price_to_in_currency_token: string;
    volume_in_usd: string;
    is_anomalous?: boolean;
    // Only on wallet trades:
    pool_address?: string;
    pool_dex?: string;
  };
};

type Page<T> = { data: T[]; meta?: { next_cursor?: string | null } };

function apiKey(): string {
  const key = process.env.COINGECKO_API_KEY;
  if (!key) throw new Error("COINGECKO_API_KEY is not set");
  return key;
}

async function get<T>(path: string, params: Record<string, string | number | boolean | undefined> = {}): Promise<T> {
  const url = new URL(BASE + path);
  for (const [k, v] of Object.entries(params)) if (v !== undefined) url.searchParams.set(k, String(v));
  const res = await fetch(url, { headers: { "x-cg-pro-api-key": apiKey(), accept: "application/json" } });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`CoinGecko ${res.status} on ${path}: ${body.slice(0, 300)}`);
  }
  return res.json() as Promise<T>;
}

async function allPages<T>(path: string, params: Record<string, string | number | boolean | undefined>, maxPages = 10): Promise<T[]> {
  const out: T[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < maxPages; i++) {
    const page = await get<Page<T>>(path, { ...params, cursor, per_page: 300 });
    out.push(...page.data);
    cursor = page.meta?.next_cursor ?? undefined;
    if (!cursor) break;
  }
  return out;
}

const iso = (d: Date) => d.toISOString().slice(0, 16); // YYYY-MM-DDTHH:MM

/** A wallet's swaps. Window must be <= 30 days. */
export function walletTrades(address: string, from: Date, to: Date) {
  return allPages<CgTrade>(`/onchain/networks/${NETWORK}/wallets/${address}/trades`, {
    from: iso(from),
    to: iso(to),
    // Bad fills are exactly what Undertow looks for; CoinGecko hides anomalous trades by default.
    include_anomalous: true,
  });
}

/** Every trade in a pool within a window (<= 30 days). Used for the market reference and sandwich checks. */
export function poolTradesInRange(pool: string, from: Date, to: Date) {
  return allPages<CgTrade>(`/onchain/networks/${NETWORK}/pools/${pool}/trades/range`, {
    from: iso(from),
    to: iso(to),
    include_anomalous: true,
  });
}

export type CgTokenInfo = {
  data: {
    attributes: {
      address: string;
      name: string;
      symbol: string;
      gt_score?: number | null;
      mint_authority?: string | null;
      freeze_authority?: string | null;
      // Docs: boolean or "unknown".
      is_honeypot?: boolean | string;
      holders?: { count?: number; distribution_percentage?: Record<string, string> } | null;
    };
  };
};

export function tokenInfo(address: string) {
  return get<CgTokenInfo>(`/onchain/networks/${NETWORK}/tokens/${address}/info`);
}

export function poolOhlcv(pool: string, timeframe: "second" | "minute" | "hour", beforeTs: number, limit = 120) {
  return get<{ data: { attributes: { ohlcv_list: number[][] } } }>(
    `/onchain/networks/${NETWORK}/pools/${pool}/ohlcv/${timeframe}`,
    { before_timestamp: beforeTs, limit, include_empty_intervals: true },
  );
}

export type TokenMeta = { symbol: string; name: string; image?: string };

/** Symbols and names for up to 30 tokens in one call. */
export async function tokensMulti(addresses: string[]): Promise<Record<string, TokenMeta>> {
  const out: Record<string, TokenMeta> = {};
  for (let i = 0; i < addresses.length; i += 30) {
    const chunk = addresses.slice(i, i + 30);
    const res = await get<{ data: { attributes: { address: string; symbol: string; name: string; image_url?: string } }[] }>(
      `/onchain/networks/${NETWORK}/tokens/multi/${chunk.join(",")}`,
    );
    for (const t of res.data) {
      const a = t.attributes;
      out[a.address] = { symbol: cleanLabel(a.symbol, 16), name: cleanLabel(a.name), image: a.image_url && a.image_url !== "missing.png" ? a.image_url : undefined };
    }
  }
  return out;
}
