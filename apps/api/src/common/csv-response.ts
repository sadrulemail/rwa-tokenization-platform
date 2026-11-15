import type { Response } from "express";

const BOM = String.fromCharCode(0xfeff);

/**
 * Sends a CSV download. The UTF-8 byte-order mark makes Excel read accented names correctly;
 * no-store keeps personal data out of shared caches.
 */
export function csvResponse(res: Response, fileName: string, csv: string): string {
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);
  res.setHeader("Cache-Control", "no-store");
  return BOM + csv;
}
