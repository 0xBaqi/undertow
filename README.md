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

Every report has its own link (`/r/<wallet>`). When you share it, the preview card on X shows that wallet's own number. The numbers in the link are signed on the server, so the card draws them without re-running the analysis, and nobody can edit them or move them to another wallet.

Anomalous trades are requested explicitly (`include_anomalous=true`): CoinGecko hides them by default, and bad fills are what Undertow exists to find.

## Accuracy

The track asks whether the numbers are right, so Undertow is audited against sources it doesn't use for its own figures. On 15 real retail wallets (81 single-leg swaps, December 2026):

| Check | Result |
|---|---|
| Token amount: CoinGecko trade vs Helius's independent transaction parser | 76 / 76 match |
| Market reference inside CoinGecko's own minute candles (±3%) | 75 / 75 |
| Fill price inside the same candles | 77 / 77 |
| Slippage used ≤ slippage allowed on Jupiter swaps | 0 violations |

Bugs the audit caught and fixed: gasless swaps where a relayer pays the fee (fees were charged to the trader) and swap-and-send flows (slippage was measured on the trader's balance instead of the swap output). Both are regression-tested with the real transactions.

Run it on any wallets: `npx tsx scripts/audit.mts <wallet> [<wallet> ...]`

## Known limits

- Sandwiches spread across several slots ("wide" sandwiches) aren't detected; only Solscan's single-slot definition is.
- A swap is priced against the market only when its reference is trustworthy: at least 3 earlier trades, the oldest within 60 s, and within 6% of each other. Otherwise it shows why and counts only its fees. The rule looks at the reference, never the result, so it can't push totals either way. In fast memecoins this leaves a good share of swaps unpriced, and the page says how many.
- Better-than-market fills are netted against worse ones. The reference is a median of nearby trades and misses in both directions; counting only the misses that look like costs would inflate every total.
- Trades earlier in the same slot aren't in the reference, so a big trade just ahead of you in the same block can make a fill look better or worse than it was.
- About 18% of swaps go through Jupiter, where the slippage limit is readable; apps that keep the setting off-chain show "limit set in app".
- Token risk shows CoinGecko's data as reported. Holder concentration counts pools and exchanges as holders, so it's shown as context, not as a warning.

## Setup

```bash
npm install
cp .env.example .env.local   # add your keys
npm test                     # engine tests on real recorded Solana data
npm run probe -- <wallet>    # live check of every CoinGecko endpoint used
npm run dev
```

Data by [CoinGecko API](https://www.coingecko.com/en/api).
