import { printColors, type PrintColor } from "./print-colors";
import { paperRatePriority } from "./paper-runs";
import type { PrintShop } from "./print-shops";

export type PaperEstimate = { paper: string; pages: Record<PrintColor, number> };

export function estimatePrintTotal(
  rates: PrintShop["prices"], runs: readonly PaperEstimate[], copies: number,
) {
  let total = 0;
  for (const { paper, pages } of runs) {
    for (const color of printColors) {
      if (!pages[color]) continue;
      const rate = rates.filter((price) => price.colorMode === color && paperRatePriority(paper, price.paperSize) < 3)
        .sort((a, b) => paperRatePriority(paper, a.paperSize) - paperRatePriority(paper, b.paperSize))[0];
      if (!rate) return null;
      total += Math.round(rate.price * 100) * pages[color] * copies;
    }
  }
  return Number.isSafeInteger(total) && total > 0 && total <= 9_999_999_999 ? total : null;
}
