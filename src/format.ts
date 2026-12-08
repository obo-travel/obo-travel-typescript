import type { Money, Price } from "./types.js";

/**
 * A short text for a price block or an amount, such as "180 USD".
 * Returns "price unknown" when there is no amount.
 */
export function priceText(price: Price | Money | null | undefined): string {
  if (!price) {
    return "price unknown";
  }
  const money = (price as Price).total ?? (price as Money);
  const amount = money && typeof money.amount === "number" ? money.amount : null;
  if (amount === null) {
    return "price unknown";
  }
  const currency = typeof money.currency === "string" ? money.currency : "";
  return currency ? `${amount} ${currency}` : String(amount);
}
