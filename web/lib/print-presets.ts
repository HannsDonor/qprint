import { printColors, type PrintColor } from "@/lib/print-colors";
import { printPaperSizes, type PrintOrientation } from "@/lib/print-pdf";

export type PrintPreset = {
  name: string; paper: string; orientation: PrintOrientation; color: PrintColor;
};

export const maxPrintPresets = 12;

export function parsePrintPresets(value: unknown): PrintPreset[] | null {
  if (!Array.isArray(value) || value.length > maxPrintPresets) return null;
  const presets: PrintPreset[] = [];
  const names = new Set<string>();
  for (const item of value) {
    if (!item || typeof item !== "object") return null;
    const name = typeof item.name === "string" ? item.name.trim() : "";
    if (!name || name.length > 60 || names.has(name.toLowerCase()) || !printPaperSizes.includes(item.paper)
      || !printColors.includes(item.color) || (item.orientation !== "portrait" && item.orientation !== "landscape")) return null;
    presets.push({ name, paper: item.paper, orientation: item.orientation, color: item.color });
    names.add(name.toLowerCase());
  }
  return presets;
}
