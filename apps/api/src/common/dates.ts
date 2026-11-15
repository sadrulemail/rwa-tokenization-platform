import { BadRequestException } from "@nestjs/common";

/** "YYYY-MM-DD" in UTC. */
export const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** Unix seconds at 00:00:00 UTC of the given day. */
export function dayStart(day: string): number {
  const ms = Date.parse(`${day}T00:00:00Z`);
  if (!DAY_PATTERN.test(day) || Number.isNaN(ms)) throw new BadRequestException(`Invalid date ${day}`);
  return Math.floor(ms / 1000);
}

/** Unix seconds at 23:59:59 UTC of the given day. */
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
