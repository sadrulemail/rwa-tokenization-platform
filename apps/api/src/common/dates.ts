import { BadRequestException } from "@nestjs/common";
import { dhakaDayStart } from "@rwa/contracts";

/**
 * Report and statement periods are calendar days in Bangladesh Standard Time (UTC+06:00), so a
 * statement "to 30 June" includes the evening of 30 June in Dhaka.
 */

/** "YYYY-MM-DD", a day in Dhaka. */
export const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** Unix seconds at 00:00:00 Dhaka time of the given day. */
export function dayStart(day: string): number {
  const start = DAY_PATTERN.test(day) ? dhakaDayStart(day) : Number.NaN;
  if (Number.isNaN(start)) throw new BadRequestException(`Invalid date ${day}`);
  return start;
}

/** Unix seconds at 23:59:59 Dhaka time of the given day. */
export function dayEnd(day: string): number {
  return dayStart(day) + 86_399;
}

/** A from/to window in unix seconds; either end may be open. Rejects a window that ends before it starts. */
export function window(from?: string, to?: string): { from?: number; to?: number } {
  const w = { from: from ? dayStart(from) : undefined, to: to ? dayEnd(to) : undefined };
  if (w.from !== undefined && w.to !== undefined && w.to < w.from) {
    throw new BadRequestException("The end date is before the start date");
  }
  return w;
}
