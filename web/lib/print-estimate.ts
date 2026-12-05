import { printColors, type PrintColor } from "./print-colors";
import { paperRatePriority } from "./paper-runs";
import type { PrintShop } from "./print-shops";

export type PaperEstimate = { paper: string; pages: Record<PrintColor, number> };

export function printerSupportsEstimate(shop: PrintShop, runs: readonly PaperEstimate[]) {
  const printer = shop.live?.printer;
  return !printer || runs.every(({ paper, pages }) => printer.paperSizes.includes(paper) && (!pages.colored || printer.color));
}

export function estimateShopPrintTotal(shop: PrintShop, runs: readonly PaperEstimate[], priority: boolean) {
  const fee = priority ? shop.priorityFeeCents : 0;
  if (fee == null) return null;
  const base = estimatePrintTotal(shop.prices, runs);
  return base !== null && base + fee <= 9_999_999_999 ? base + fee : null;
}

export function estimatePrintTotal(
  rates: PrintShop["prices"], runs: readonly PaperEstimate[],
) {
  let total = 0;
  for (const { paper, pages } of runs) {
    for (const color of printColors) {
      if (!pages[color]) continue;
      const rate = rates.filter((price) => price.colorMode === color && paperRatePriority(paper, price.paperSize) < 3)
        .sort((a, b) => paperRatePriority(paper, a.paperSize) - paperRatePriority(paper, b.paperSize))[0];
      if (!rate) return null;
      total += Math.round(rate.price * 100) * pages[color];
    }
  }
  return Number.isSafeInteger(total) && total > 0 && total <= 9_999_999_999 ? total : null;
}
