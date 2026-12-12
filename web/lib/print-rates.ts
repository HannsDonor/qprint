import type { PrintColor, PrintColorMode } from "./print-colors";

export function supportsPrintColor(available: PrintColor[], mode: PrintColorMode) {
  return mode === "mixed" ? available.includes("black_white") && available.includes("colored") : available.includes(mode);
}

export type PrintRates = {
  prices: Record<PrintColor, string>;
  availability: Record<PrintColor, boolean>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function amount(value: unknown) {
  const text = typeof value === "string" || typeof value === "number" ? String(value) : "";
  return /^\d{1,8}(?:\.\d{1,2})?$/.test(text) ? Number(text).toFixed(2) : null;
}

export function parsePrintRates(body: unknown): PrintRates | { error: string } {
  if (!isRecord(body) || !isRecord(body.prices)) return { error: "Enter both printing prices." };
  const black_white = amount(body.prices.black_white);
  const colored = amount(body.prices.colored);
  if (!black_white || !colored) return { error: "Enter prices from ₱0 to ₱99,999,999.99 with up to two decimals." };

  // Older clients used a zero price to turn off a mode.
  const flags = body.availability === undefined
    ? { black_white: Number(black_white) > 0, colored: Number(colored) > 0 }
    : body.availability;
  if (!isRecord(flags) || typeof flags.black_white !== "boolean" || typeof flags.colored !== "boolean") {
    return { error: "Choose availability for both printing options." };
  }
  if (!flags.black_white && !flags.colored) return { error: "Keep at least one printing option on. To stop taking orders, pause new orders." };
  if ((flags.black_white && !Number(black_white)) || (flags.colored && !Number(colored))) {
    return { error: "Enter a price above ₱0 for each enabled option." };
  }
  return { prices: { black_white, colored }, availability: { black_white: flags.black_white, colored: flags.colored } };
}
