import { printColors, type PrintColor } from "./print-colors";
import type { PrintShop } from "./print-shops";

export function estimatePrintTotal(
  rates: PrintShop["prices"], paper: string, pages: Record<PrintColor, number>, copies: number,
) {
  let total = 0;
  for (const color of printColors) {
    if (!pages[color]) continue;
    const rate = rates.find((price) => price.colorMode === color && price.paperSize === paper)
      ?? rates.find((price) => price.colorMode === color && price.paperSize === null);
    if (!rate) return null;
    total += Math.round(rate.price * 100) * pages[color] * copies;
  }
  return Number.isSafeInteger(total) && total > 0 && total <= 9_999_999_999 ? total : null;
}
