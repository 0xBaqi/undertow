// Lines the engine and the page share. Kept free of imports so the page can use them without
// pulling the engine into the browser bundle.

/** A fill this much worse than the market (%) is flagged "moved the price". */
export const HIGH_IMPACT_PCT = 3;
/** Below this many measured fills, a 90th percentile is one or two swaps: no setting is suggested. */
export const MIN_MEASURED = 5;
/** The lowest slippage setting suggested (bps), however little the fills needed: tighter limits fail on ordinary ticks. */
export const MIN_SUGGEST_BPS = 50;
