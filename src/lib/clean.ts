// Token names and symbols come straight from whoever launched the token, so some are slurs or
// profanity. Mask those before anything is shown. Whole words only for general profanity (so "Scunthorpe"
// survives); a short list of slurs is also caught inside run-together names like "XSLURCOIN".

const EMBEDDED = ["nigger", "nigga", "faggot", "fagot", "retard", "kike", "tranny"];
const WORDS = new Set([
  ...EMBEDDED,
  "fag", "fags", "dyke", "chink", "spic", "coon", "gook", "wetback", "raghead", "towelhead", "paki",
  "fuck", "fucking", "fucker", "motherfucker", "shit", "shitcoin", "cunt", "bitch", "whore", "slut",
  "cock", "dick", "pussy", "rape", "rapist", "nazi", "hitler", "kkk", "porn",
]);

const mask = (w: string) => (w.length <= 1 ? "*" : w[0] + "*".repeat(w.length - 1));

/** The label with offensive words masked (first letter kept), trimmed to a sane length. */
export function cleanLabel(raw: string | null | undefined, max = 32): string {
  let s = (raw ?? "").replace(/\s+/g, " ").trim();
  if (s.length > max) s = `${s.slice(0, max - 1)}…`;
  // Run-together slurs, matched case-insensitively and letters-only.
  for (const bad of EMBEDDED) {
    s = s.replace(new RegExp(bad.split("").join("[^a-z]?"), "gi"), (m) => mask(m));
  }
  // Whole words.
  return s.replace(/[A-Za-z]+/g, (w) => (WORDS.has(w.toLowerCase()) ? mask(w) : w));
}
