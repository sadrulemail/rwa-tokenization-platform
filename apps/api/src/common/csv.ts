import { dhakaDay, MARKET } from "@rwa/contracts";
import { formatUnits } from "viem";

export type CsvCell = string | number | bigint | boolean | null | undefined;

/** Cells that start with these characters run as formulas when the file is opened in a spreadsheet. */
const FORMULA_START = /^[=+\-@\t\r]/;
const NUMERIC = /^-?\d+(\.\d+)?$/;

/**
 * One RFC 4180 cell. Text that a spreadsheet would read as a formula gets a leading apostrophe
 * (OWASP CSV injection guidance); plain negative numbers are left alone.
 */
export function csvCell(value: CsvCell): string {
  if (value === null || value === undefined) return "";
  let text = typeof value === "string" ? value : String(value);
  if (typeof value === "string" && FORMULA_START.test(text) && !NUMERIC.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** A complete CSV document with a header row and CRLF line endings. */
export function toCsv(headers: string[], rows: CsvCell[][]): string {
  return [headers, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

/** Token units as a plain decimal string ("1250.5"), which spreadsheets read as a number. */
export function units(value: string | bigint | null | undefined, decimals: number): string {
  if (value === null || value === undefined || value === "") return "";
  return formatUnits(BigInt(value), decimals);
}

/** Unix seconds as an ISO 8601 timestamp in Dhaka time, "2026-11-15T10:30:00+06:00". */
export function isoTime(unixSeconds: string | number | bigint | null | undefined): string {
  if (unixSeconds === null || unixSeconds === undefined || unixSeconds === "") return "";
  const local = new Date((Number(unixSeconds) + MARKET.utcOffsetSeconds) * 1000).toISOString().slice(0, 19);
  return `${local}${MARKET.utcOffset}`;
}

/**
 * File name such as "cap-table_GLOT_2026-11-15.csv". A name that already carries a period
 * ("2026-01-01-to-2026-06-30") is not given today's date as well.
 */
export function reportFileName(report: string, ...parts: (string | undefined)[]): string {
  const given = parts.filter((p): p is string => !!p);
  const dated = given.some((p) => /\d{4}-\d{2}-\d{2}/.test(p));
  const all = dated ? [report, ...given] : [report, ...given, dhakaDay(new Date())];
  return `${all.map((p) => p.replace(/[^A-Za-z0-9_-]+/g, "-")).join("_")}.csv`;
}
