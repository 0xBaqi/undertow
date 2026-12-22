import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import { decodeSnapshot, encodeSnapshot, type Snapshot } from "@/lib/share";

const W = "9XqwcSGu1bqf9wPNjaG22avEqtRa2RKmsShAw5sKoEjv";
const snap: Snapshot = {
  wallet: W, at: 1764720000, trades: 20, volumeUsd: 1234.567, totalCostUsd: 12.345, sandwichCostUsd: 2.28,
  sandwiched: 1, calm: 14, caution: 4, hazard: 2, typicalAllowedBps: 500, p90UsedBps: 70, suggestedBps: 100,
  exposedUsd: 61.73, exposedAtSuggestedUsd: 12.35,
  pricedVolumeUsd: 1000.5, pricedCostUsd: 11.9,
};

describe("share snapshot", () => {
  const env = { ...process.env };
  beforeEach(() => {
    process.env.SHARE_SECRET = "test-secret";
  });
  afterEach(() => {
    process.env = { ...env };
  });

  it("round-trips, money to the cent", () => {
    const t = encodeSnapshot(snap)!;
    expect(t).toMatch(/^[\w-]+\.[\w-]+$/);
    expect(decodeSnapshot(t, W)).toEqual({ ...snap, volumeUsd: 1234.57, totalCostUsd: 12.35 });
  });

  it("still reads tokens made before the exposure fields existed", () => {
    const body = Buffer.from(JSON.stringify([1, W, snap.at, 20, 123457, 1235, 228, 1, 14, 4, 2, 500, 70, 100])).toString("base64url");
    const sig = createHmac("sha256", Buffer.from("test-secret")).update(body).digest().subarray(0, 16).toString("base64url");
    expect(decodeSnapshot(`${body}.${sig}`, W)).toMatchObject({ trades: 20, exposedUsd: null, exposedAtSuggestedUsd: null, pricedVolumeUsd: null, pricedCostUsd: null });
  });

  it("rejects a token moved to another wallet", () => {
    expect(decodeSnapshot(encodeSnapshot(snap), "FRx6NVCuciWmEjHA8veHMWP63uUR39mjDNyDxogtHcdk")).toBeNull();
  });

  it("rejects edited numbers", () => {
    const [body, sig] = encodeSnapshot(snap)!.split(".");
    const a = JSON.parse(Buffer.from(body, "base64url").toString());
    a[5] = 400000; // claim $4,000 lost
    const forged = `${Buffer.from(JSON.stringify(a)).toString("base64url")}.${sig}`;
    expect(decodeSnapshot(forged, W)).toBeNull();
  });

  it("rejects tokens signed with another secret, and junk", () => {
    const t = encodeSnapshot(snap)!;
    process.env.SHARE_SECRET = "other";
    expect(decodeSnapshot(t, W)).toBeNull();
    expect(decodeSnapshot("abc.def", W)).toBeNull();
    expect(decodeSnapshot("nodot", W)).toBeNull();
    expect(decodeSnapshot(undefined, W)).toBeNull();
  });

  it("falls back to a key derived from the CoinGecko key, and to nothing without either", () => {
    delete process.env.SHARE_SECRET;
    process.env.COINGECKO_API_KEY = "cg-test";
    const t = encodeSnapshot(snap)!;
    expect(decodeSnapshot(t, W)?.trades).toBe(20);
    delete process.env.COINGECKO_API_KEY;
    expect(encodeSnapshot(snap)).toBeNull();
    expect(decodeSnapshot(t, W)).toBeNull();
  });
});
