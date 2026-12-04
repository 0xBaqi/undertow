import { describe, expect, it } from "vitest";
import { cleanLabel } from "@/lib/clean";

describe("token labels", () => {
  it("masks slurs, including run-together and spaced-out ones", () => {
    expect(cleanLabel("NIGGACOIN")).toBe("N****COIN");
    expect(cleanLabel("n.i.g.g.e.r")).not.toMatch(/nigger/i);
    expect(cleanLabel("Retard Cat")).toBe("R***** Cat");
  });

  it("masks profanity as whole words only", () => {
    expect(cleanLabel("Fuck Jeets")).toBe("F*** Jeets");
    expect(cleanLabel("Scunthorpe")).toBe("Scunthorpe");
    expect(cleanLabel("raccoon")).toBe("raccoon");
    expect(cleanLabel("Spicy Dog")).toBe("Spicy Dog");
  });

  it("leaves ordinary names alone and trims long ones", () => {
    expect(cleanLabel("Jellykit")).toBe("Jellykit");
    expect(cleanLabel("2027 Year of the Goat")).toBe("2027 Year of the Goat");
    expect(cleanLabel("x".repeat(40), 16)).toHaveLength(16);
    expect(cleanLabel(null)).toBe("");
  });
});

import { dateSpan } from "@/lib/present";
describe("report date span", () => {
  const d = (s: string) => Date.parse(s);
  it("names the real dates the swaps cover", () => {
    expect(dateSpan(d("2026-12-02T08:00:00Z"), d("2026-12-04T00:07:00Z"))).toBe("from 2 to 4 Dec");
    expect(dateSpan(d("2026-12-03T01:00:00Z"), d("2026-12-03T23:00:00Z"))).toBe("on 3 Dec");
    expect(dateSpan(d("2026-11-29T01:00:00Z"), d("2026-12-03T23:00:00Z"))).toBe("from 29 Nov to 3 Dec");
  });
});
