# Undertow

**See what your Solana trades really cost.**

Paste a Solana wallet. Undertow takes its latest 20 swaps from the last 7 days and prices each fill against the trades in the same pool just before it. It shows what the wallet paid on top of the market, which swaps were worst and why, how much room the slippage limits left for bots, the setting the fills actually needed, any confirmed sandwiches, and risk flags on the tokens traded. It only reads public data: no wallet connection and no sign-in.

**Live: [undertow.baronal.xyz](https://undertow.baronal.xyz)** ([example report](https://undertow.baronal.xyz/example) if you don't have a wallet handy)

**Demo video (2:52): [youtu.be/arxonRHppos](https://youtu.be/arxonRHppos)**

Built for the [Long Tail hackathon](https://superteam.fun/earn/hackathon/long-tail) (CoinGecko API × Superteam), Trading & Financial Markets track. Built from scratch during the event: the first commit is on 1 Dec 2026 and the full history is public.

![Undertow report: net cost vs the market and the wallet's three worst fills, each with why](docs/screenshots/report.png)

## What you get

**1. One number, with what's behind it.** The net cost of the latest swaps compared with the market, the real date range, and how many swaps could be priced. Better-than-market fills are netted against worse ones, so a wallet can come out ahead. The percentage covers only the swaps that could be priced, and the page says why the others couldn't be.

**2. The worst fills, and why.** The three swaps that cost the most against the market, each with what the numbers say about it: how far the fill was from the pool's trades just before it, whether the price moved between the app's quote and the swap landing, whether the limit could have mattered, and how much a loose limit left open to bots. A limit is only discussed where it was read.

**3. The setting that would have helped.** Trading apps send swaps through a router that enforces the user's limit. Undertow reads that limit for Jupiter, OKX's DEX router, DFlow and PumpSwap, which covers most trading-app swaps, and compares what the wallet allowed with what its fills actually needed. It works out how much those limits left open to bots, and how much a tighter setting would have left. This is labelled as room a bot could use, never as money lost: a tighter limit saves nothing on a clean fill. No setting is suggested from fewer than 5 measured fills.

![Slippage panel: the limit the wallet allowed, what its fills needed, and the room left to bots](docs/screenshots/slippage.png)

Every report also says what the sandwich check covered: how many swaps were checked, how many shared their block with other traders (the only ones that could be sandwiched), and any that came close but failed a check. Same-block sandwiches are now rare on Solana: a scan of the latest trades in 114 busy pools on 9 Dec 2026 found none, so "none found" is the usual result, and the page shows the check behind it. [A recorded report](https://undertow.baronal.xyz/example/sandwich) shows a real one it caught on 9 Dec 2026.

**4. Every swap, with its cause.** Each row shows the swap's size, its fill against the market, how much of its slippage limit it used, and a link to Solscan. Rows are flagged calm, loose slippage, or moved the price / sandwiched.

![Swap list with per-swap cost vs market and slippage limit](docs/screenshots/swaps-top.png)

**5. Token risk.** Mint and freeze authority, trust score and holder concentration from CoinGecko, for every token the wallet traded.

![Token risk table](docs/screenshots/risks.png)

**6. A share card that can't be faked.** Every report has its own link (`/r/<wallet>`). On X, the preview shows that wallet's own numbers. They're signed on the server, so the card loads instantly without re-running the analysis, and nobody can edit the numbers or attach them to another wallet.

| Typical wallet | Wallet with a 100% slippage limit |
|---|---|
| ![Share card](docs/screenshots/card.png) | ![Share card for a wide-open limit](docs/screenshots/card-wide-open.png) |

<details>
<summary>Home page and mobile</summary>

![Home page](docs/screenshots/home.png)

<img src="docs/screenshots/mobile.png" width="320" alt="Report on mobile">

</details>

## How it works

For each swap:

| Step | Source |
|---|---|
| The wallet's swaps (pool, slot, amounts, USD prices) | CoinGecko — Trades by Wallet Address |
| Market price just before the swap (median of earlier trades in the same pool) | CoinGecko — Trades within Time Range by Pool Address |
| Sandwich check: the same wallet trading right before and right after you in the same slot | CoinGecko pool trades + block order from Solana RPC |
| Quote and the slippage you allowed | Decoded from the outermost router instruction: Jupiter v6, OKX DEX Router or DFlow, using each program's on-chain Anchor IDL; or the PumpSwap limit price |
| Network fee, Jito tips | Solana RPC transaction metadata |
| Token names and risk (mint/freeze authority, honeypot, trust score, holders) | CoinGecko — Tokens Multi, Token Info |

Anomalous trades are requested explicitly (`include_anomalous=true`). CoinGecko hides them by default, and bad fills are exactly what Undertow exists to find.

Engine rules that keep the numbers honest:

- **The trader is CoinGecko's `tx_from_address`**, not whoever paid the fee. Fees and tips count only when the trader paid them (gasless apps and relayers often pay instead).
- **A swap is priced only against a trustworthy reference:** at least 3 earlier trades, the oldest within 60 s, all within 6% of each other. The rule looks only at the reference, never at the result, so it can't push totals either way. Swaps that fail the rule count only their fees, and stay out of the cost percentage on both sides: their cost is unknown, so counting their volume would make the total look cheaper than it was.
- **"Slippage used" is the router's quote vs the recorded output.** A value above the allowed limit means the output went somewhere it can't be attributed to, so it's never shown. A split route that rejoins counts every branch; legs that end in different tokens are skipped.
- **The user's limit is the outermost router's.** DFlow and others can call Jupiter internally with a limit they chose; that inner limit isn't the user's. A transaction with two router swaps side by side reads no limit, because the CoinGecko trade could belong to either.
- **Advice compares like with like:** "needed" and "allowed" come from the same swaps (the ones with a readable limit). A suggested setting is only shown when it's tighter than the current one. A limit of 10% or more is never called "right".
- **Multi-hop swaps count once:** legs are grouped per transaction, so fees, volume and settings aren't double-counted.

## Accuracy

The track asks whether the numbers are right, so Undertow is audited against sources it doesn't use for its own figures. On 15 real retail wallets (81 single-leg swaps, December 2026):

| Check | Result |
|---|---|
| Token amount: CoinGecko trade vs Helius's independent transaction parser | 76 / 76 match |
| Market reference inside CoinGecko's own minute candles (±3%) | 75 / 75 |
| Fill price inside the same candles | 77 / 77 |
| Slippage used ≤ slippage allowed on Jupiter swaps | 0 violations |
| OKX and DFlow limits: our byte offsets vs a full decode with each program's on-chain IDL (28 real transactions, 7 instruction variants) | exact match, in the test suite |
| OKX and DFlow swaps: amount received ≥ decoded minimum (48 successful swaps) | 0 violations |
| Slippage used vs the wallet's on-chain balance change (9 router swaps from 3 wallets) | 9 / 9 match |
| Sandwich detector on a real recorded sandwich (BAG pool, slot 476441129) | confirmed, loss split across its victims, in the test suite |
| Sandwich detector on a real busy market maker trading around a user (slot 476412044) | correctly not a sandwich, in the test suite |
| Sandwich detector on a real PumpSwap sandwich from 9 Dec 2026 (slot 479318472, bot at #86 and #599 around the victim at #156) | confirmed with the exact front-run and back-run; bot gain ≈ $2.28, matching ~0.0313 SOL measured from the transactions; in the test suite and [as a recorded report](https://undertow.baronal.xyz/example/sandwich) |

Bugs found this way and fixed, each regression-tested with the real transaction:

- Gasless swaps: a relayer paid the fee, but the fee was charged to the trader.
- Swap-and-send flows: slippage was measured on the trader's balance instead of the swap output.
- Multi-hop routes whose CoinGecko legs end in two different tokens: these produced a fake "fills needed 97%", which led to telling a 100%-slippage wallet that its setting was fine.
- Split routes that rejoin into the same token: only the first branch's output was counted, so a 0.7% fill read as 34% slippage used.
- Unpriced swaps in the percentage (found 22 Dec 2026, after the hackathon): their volume was in the denominator while their cost wasn't counted, so the percentage read too low, 0.49% instead of 1.69% on one wallet. The page also blamed every unpriced swap on a fast-moving price, when most had too few recent trades.
- DFlow routes that call Jupiter internally: the inner Jupiter limit, set by DFlow, was reported as the user's setting.

Run the audit on any wallets: `npx tsx scripts/audit.mts <wallet> [<wallet> ...]`

## Known limits

- Sandwiches spread across several slots ("wide" sandwiches) aren't detected; only Solscan's single-slot definition is.
- The suggested slippage never goes below 0.5%, however little the fills needed; the page says when a suggestion sits at that floor.
- Trades earlier in the same slot aren't in the reference, so a big trade just ahead of you in the same block can make a fill look better or worse than it was.
- Many swaps go unpriced in quiet pools, where there aren't 3 trades in the minute before. On 11 active wallets checked on 22 Dec 2026, between 2 and 18 of the latest 20 swaps could be priced. The page states how many, and why.
- Slippage limits are read for Jupiter, OKX, DFlow and PumpSwap. Routers that don't publish their instruction layout (some trading apps' own programs) show "limit set in app" rather than a guess.
- The report covers the latest 20 swaps from the last 7 days, which keeps each check around 15 s within the 60 s function limit. The verdict shows the real date range.
- Token risk shows CoinGecko's data as reported. Holder concentration counts pools and exchanges as holders, so it's shown as context, not as a warning.

## Run it yourself

**You need:** Node.js 22 or newer, a CoinGecko API key (Analyst plan; free for Long Tail builders until 31 Dec 2026), and a Solana RPC URL (a free [Helius](https://helius.dev) key works; the public RPC is too rate-limited).

```bash
git clone https://github.com/0xBaqi/undertow.git
cd undertow
npm install
cp .env.example .env.local     # then fill in the keys below
npm test                       # 81 tests on real recorded Solana data, no keys needed
npm run dev                    # http://localhost:3000
```

`.env.local`:

| Variable | Required | What it is |
|---|---|---|
| `COINGECKO_API_KEY` | yes | CoinGecko Pro API key (sent as `x-cg-pro-api-key`) |
| `SOLANA_RPC_URL` | yes | e.g. `https://mainnet.helius-rpc.com/?api-key=…` |
| `NEXT_PUBLIC_SITE_URL` | for share cards | Public URL of the site, for absolute links in previews (`http://localhost:3000` locally) |
| `SHARE_SECRET` | no | Signs share-card numbers. Without it, a key derived from the CoinGecko key is used. |

If a key is missing, the page says which one instead of failing silently. Keys stay in `.env.local`, which git ignores.

Other commands:

| Command | What it does |
|---|---|
| `npm run probe -- <wallet>` | Live check of every CoinGecko endpoint Undertow uses |
| `npx tsx scripts/autopsy-wallet.mts <wallet>` | Full analysis of one wallet in the terminal |
| `npx tsx scripts/audit.mts <wallet> …` | The independent accuracy audit above |
| `npm run build && npm start` | Production build |
| `npm run lint` | ESLint |

The analysis is also available as JSON: `GET /api/analyze?wallet=<address>`. Results are cached for 10 minutes, with a limit of 10 analyses per IP per 10 minutes.

## Code map

```
src/lib/sources/coingecko.ts   wallet trades, pool trades, token info, tokens/multi, OHLCV
src/lib/sources/solana.ts      RPC (getTransaction, block order)
src/lib/engine/jupiter.ts      Jupiter v6 instruction decoding (route / route_v2)
src/lib/engine/routers.ts      the user's limit from the outermost router: Jupiter, OKX DEX Router, DFlow
src/lib/engine/pumpswap.ts     PumpSwap limit price (buy / sell / buy_exact_quote_in, v2)
src/lib/engine/market.ts       market reference and its quality gate
src/lib/engine/sandwich.ts     single-slot sandwich detection and victim loss
src/lib/engine/txcosts.ts      network fee, Jito tips, who paid
src/lib/engine/pricing.ts      cost percentage, over the priced swaps only
src/lib/engine/risk.ts         token risk
src/lib/engine/autopsy.ts      per-swap autopsy and wallet summary
src/lib/analyze.ts             pipeline (4 workers)
src/app/api/analyze/route.ts   API: validation, cache, rate limit, signed share token
src/lib/share.ts, og.tsx       signed snapshots and share cards
src/app/undertow.tsx           the UI
test/                          vitest, with real recorded transactions in test/fixtures
```

Stack: Next.js 15 (App Router, TypeScript), vitest, deployed on Vercel. Security headers (CSP, HSTS, frame-deny, nosniff) are set in `next.config.ts`.

Market data by [CoinGecko API](https://www.coingecko.com/en/api). Transactions from Solana.
