# Undertow

**See what your Solana trades really cost.**

Paste a wallet. Undertow prices every swap against the market at the moment it happened and shows the cost you never saw: worse-than-market fills, sandwich attacks, the slippage you allowed versus what you used, network fees and tips — in dollars, with a link to the data behind each number.

Built for the [Long Tail hackathon](https://superteam.fun/earn/hackathon/long-tail) (CoinGecko API × Superteam), Trading & Financial Markets track.

> Live at [undertow.baronal.xyz](https://undertow.baronal.xyz). Paste any Solana wallet to get its report.

## How it works

For each swap in a wallet:

| Step | Source |
|---|---|
| The wallet's swaps (pool, slot, amounts, USD prices) | CoinGecko — Trades by Wallet Address |
| Market price just before the swap (median of earlier trades in the same pool) | CoinGecko — Trades within Time Range by Pool Address |
| Sandwich check: same wallet trading before and after you in the same slot | CoinGecko pool trades + block order from Solana RPC |
| Quote and slippage you allowed | Decoded from the Jupiter v6 instruction (route and route_v2 layouts, read from Jupiter's on-chain IDL) |
| Network fee, Jito tips, rent | Solana RPC transaction metadata |
| Token risk (mint/freeze authority, honeypot, trust score) | CoinGecko — Token Info |

Anomalous trades are requested explicitly (`include_anomalous=true`): CoinGecko hides them by default, and bad fills are what Undertow exists to find.

## Setup

```bash
npm install
cp .env.example .env.local   # add your keys
npm test                     # engine tests on real recorded Solana data
npm run probe -- <wallet>    # live check of every CoinGecko endpoint used
npm run dev
```

Data by [CoinGecko API](https://www.coingecko.com/en/api).
