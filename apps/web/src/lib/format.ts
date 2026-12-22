import { ANVIL_MNEMONIC, dhakaDay, LOCAL_ACCOUNTS, MARKET, toAsciiDigits, toBanglaDigits } from "@rwa/contracts";
import { formatUnits, parseUnits } from "viem";
import { mnemonicToAccount } from "viem/accounts";

/** Decimals of the taka settlement token and of asset shares. */
export const TAKA = 6;
export const SHARES = 18;

export type Lang = "en" | "bn";

let language: Lang = "en";

/**
 * Language of every formatter below. The language provider sets it before its subtree renders and
 * remounts the subtree when it changes, so plain function calls stay in step with the UI language.
 */
export function setFormatLanguage(next: Lang) {
  language = next;
}

export function formatLanguage(): Lang {
  return language;
}

/** Digits in the reader's script: Bengali digits when the UI is in Bangla. */
export function digits(text: string): string {
  return language === "bn" ? toBanglaDigits(text) : text;
}

type Amount = string | bigint | null | undefined;

const big = (v: Amount) => (v === null || v === undefined || v === "" ? 0n : BigInt(v));

export function toNumber(value: Amount, decimals: number): number {
  return Number(formatUnits(big(value), decimals));
}

/** South Asian grouping (12,34,567.89), the way amounts are written in Bangladesh. */
function grouped(n: number, minFraction: number, maxFraction: number): string {
  return new Intl.NumberFormat("en-IN", {
    minimumFractionDigits: minFraction,
    maximumFractionDigits: maxFraction,
  }).format(n);
}

const UNITS = { en: { crore: "crore", lakh: "lakh" }, bn: { crore: "কোটি", lakh: "লাখ" } } as const;

/**
 * "৳12,34,567.89", or "৳4.26 crore" / "৳12.5 lakh" with compact. `decimals` is the token's decimals
 * (taka has 6); `fraction` the decimals shown.
 */
export function formatTaka(value: Amount, opts: { compact?: boolean; decimals?: number; fraction?: number } = {}): string {
  const n = toNumber(value, opts.decimals ?? TAKA);
  const sign = n < 0 ? "-" : "";
  const abs = Math.abs(n);
  let body: string;
  if (opts.compact && abs >= 1e7) body = `${grouped(abs / 1e7, 0, 2)} ${UNITS[language].crore}`;
  else if (opts.compact && abs >= 1e5) body = `${grouped(abs / 1e5, 0, 2)} ${UNITS[language].lakh}`;
  else if (opts.compact) body = grouped(abs, 0, 0);
  else body = grouped(abs, opts.fraction ?? 2, opts.fraction ?? 2);
  return digits(`${sign}${MARKET.currency.symbol}${body}`);
}

export function formatShares(value: Amount, maxFractionDigits = 2): string {
  return digits(grouped(toNumber(value, SHARES), 0, maxFractionDigits));
}

export function formatNumber(n: number, maxFractionDigits = 0): string {
  return digits(grouped(n, 0, maxFractionDigits));
}

export function formatPct(fraction: number, fractionDigits = 2): string {
  const sign = fraction > 0 ? "+" : "";
  return digits(`${sign}${(fraction * 100).toFixed(fractionDigits)}%`);
}

/** "12.50%" from basis points. */
export function formatBps(bps: number, fractionDigits = 2): string {
  return digits(`${(bps / 100).toFixed(fractionDigits)}%`);
}

/** Country name in the interface language from its ISO alpha-2 code; `fallback` is the English name. */
export function countryName(alpha2: string, fallback?: string): string {
  if (language === "en" && fallback) return fallback;
  try {
    return new Intl.DisplayNames([language], { type: "region" }).of(alpha2) ?? fallback ?? alpha2;
  } catch {
    return fallback ?? alpha2;
  }
}

export function shortAddress(address?: string | null): string {
  if (!address) return "";
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

/** "05 Nov 2026" (or "০৫ নভে, ২০২৬") on the Dhaka calendar, optionally with the Dhaka time. */
export function formatDate(unixSeconds: Amount | number | Date, withTime = false): string {
  const date =
    unixSeconds instanceof Date ? unixSeconds : new Date(Number(typeof unixSeconds === "number" ? unixSeconds : big(unixSeconds)) * 1000);
  return new Intl.DateTimeFormat(language === "bn" ? "bn-BD" : "en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: MARKET.timeZone,
    ...(withTime ? { hour: "2-digit", minute: "2-digit", hourCycle: "h23" as const } : {}),
  }).format(date);
}

const BN_MONTHS: Record<string, string> = {
  জানু: "Jan", ফেব: "Feb", মার্চ: "Mar", এপ্রি: "Apr", মে: "May", জুন: "Jun",
  জুল: "Jul", আগ: "Aug", সেপ: "Sep", অক্টো: "Oct", নভে: "Nov", ডিসে: "Dec",
};

/**
 * Audit summaries are written from the formatters above, which follow the signer's language. The
 * audit trail is one record for every reader, so this puts amounts, units and dates back in English:
 * "৳১৩.৮৫ কোটি as of ২২ ডিসে, ২০২৬" becomes "৳13.85 crore as of 22 Dec 2026".
 */
export function toAuditText(text: string): string {
  const months = Object.keys(BN_MONTHS).join("|");
  return toAsciiDigits(text)
    .replace(new RegExp(`(\\d{1,2}) (${months}),? (\\d{4})`, "gu"), (_, d: string, m: string, y: string) => `${d} ${BN_MONTHS[m]} ${y}`)
    .replace(/কোটি/gu, "crore")
    .replace(/লাখ/gu, "lakh");
}

/** How long ago `since` was, relative to `now` (both unix seconds): "45 min", "6 h", "3 days". */
export function formatAge(since: number, now: number): string {
  const seconds = Math.max(0, now - since);
  const bn = language === "bn";
  if (seconds < 3_600) {
    const minutes = Math.max(1, Math.round(seconds / 60));
    return digits(bn ? `${minutes} মিনিট` : `${minutes} min`);
  }
  if (seconds < 86_400) {
    const hours = Math.round(seconds / 3_600);
    return digits(bn ? `${hours} ঘণ্টা` : `${hours} h`);
  }
  const days = Math.floor(seconds / 86_400);
  return digits(bn ? `${days} দিন` : `${days} ${days === 1 ? "day" : "days"}`);
}

/** "YYYY-MM-DD" of the Dhaka date, for date inputs and API filters (ASCII digits). */
export function isoDay(date: Date): string {
  return dhakaDay(date);
}

/** "Nov 2026" (or "নভে ২০২৬") for a "2026-11" month key. */
export function formatMonth(key: string): string {
  return new Intl.DateTimeFormat(language === "bn" ? "bn-BD" : "en-GB", { month: "short", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${key}-01T00:00:00Z`),
  );
}

/** Short axis label for a taka amount given as a number: "৳4.3 cr", "৳12.5 L", "৳950k" (Bangla units in Bangla). */
export function formatTakaAxis(taka: number): string {
  const bn = language === "bn";
  const short = (n: number) => String(Number(n.toFixed(1)));
  const abs = Math.abs(taka);
  const sign = taka < 0 ? "-" : "";
  let body: string;
  if (abs >= 1e7) body = `${short(abs / 1e7)} ${bn ? "কোটি" : "cr"}`;
  else if (abs >= 1e5) body = `${short(abs / 1e5)} ${bn ? "লাখ" : "L"}`;
  else if (abs >= 1e3) body = bn ? `${short(abs / 1e3)} হাজার` : `${short(abs / 1e3)}k`;
  else body = short(abs);
  return digits(`${sign}${MARKET.currency.symbol}${body}`);
}

/** "Nov 2026" (or "নভে ২০২৬") of a unix time, on the Dhaka calendar. */
export function formatMonthOf(unixSeconds: Amount | number): string {
  const seconds = typeof unixSeconds === "number" ? unixSeconds : Number(big(unixSeconds));
  return formatMonth(dhakaDay(new Date(seconds * 1000)).slice(0, 7));
}

/** Parses user input like "1,250.5" or "১,২৫০.৫" into token units; null when invalid. */
export function parseAmount(input: string, decimals: number): bigint | null {
  const clean = toAsciiDigits(input).replace(/,/g, "").trim();
  if (!/^\d+(\.\d+)?$/.test(clean)) return null;
  const [, fraction = ""] = clean.split(".");
  if (fraction.length > decimals) return null;
  try {
    return parseUnits(clean, decimals);
  } catch {
    return null;
  }
}

/** Shares bought for `payment` taka at `navPerShare`. */
export function sharesFor(payment: bigint, navPerShare: bigint): bigint {
  return navPerShare === 0n ? 0n : (payment * 10n ** 18n) / navPerShare;
}

/** Taka paid for redeeming `shares` at `navPerShare`. */
export function payoutFor(shares: bigint, navPerShare: bigint): bigint {
  return (shares * navPerShare) / 10n ** 18n;
}

let localLabels: Map<string, string> | null = null;

/** Display names of the local Anvil accounts (local chain only). */
export function walletLabel(address?: string | null): string | null {
  if (!address) return null;
  if (!localLabels) {
    localLabels = new Map(
      LOCAL_ACCOUNTS.map((a) => [
        mnemonicToAccount(ANVIL_MNEMONIC, { addressIndex: a.index }).address.toLowerCase(),
        a.label,
      ]),
    );
  }
  return localLabels.get(address.toLowerCase()) ?? null;
}
