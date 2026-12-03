import { CARD, genericCard } from "@/lib/og";

export const alt = "Undertow: see what your Solana trades really cost";
export const size = CARD;
export const contentType = "image/png";

export default function OpenGraphImage() {
  return genericCard();
}
