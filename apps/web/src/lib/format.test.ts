import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";

import {
  countryName,
  formatAge,
  formatBps,
  formatDate,
  formatMonth,
  formatMonthOf,
  formatShares,
  formatTaka,
  formatTakaAxis,
  isoDay,
  parseAmount,
  payoutFor,
  setFormatLanguage,
  sharesFor,
  toAuditText,
  shortAddress,
  walletLabel,
} from "./format";

describe("format helpers", () => {
  afterEach(() => setFormatLanguage("en"));

  it("formats taka with lakh and crore grouping", () => {
    assert.equal(formatTaka("1234560000"), "৳1,234.56");
    assert.equal(formatTaka("123456789000000"), "৳12,34,56,789.00");
    assert.equal(formatTaka("4262124000000", { compact: true }), "৳42.62 lakh");
    assert.equal(formatTaka("426212400000000", { compact: true }), "৳42.62 crore");
    assert.equal(formatTaka("95000000000", { compact: true }), "৳95,000");
    assert.equal(formatTaka(null), "৳0.00");
    assert.equal(formatTaka(-2_500_000n), "-৳2.50");
  });

  it("writes Bengali digits and units in Bangla", () => {
    setFormatLanguage("bn");
    assert.equal(formatTaka("123456789000000"), "৳১২,৩৪,৫৬,৭৮৯.০০");
    assert.equal(formatTaka("4262124000000", { compact: true }), "৳৪২.৬২ লাখ");
    assert.equal(formatTaka("426212400000000", { compact: true }), "৳৪২.৬২ কোটি");
    assert.equal(formatBps(1500), "১৫.০০%");
    assert.equal(formatAge(1_000, 1_000 + 20 * 60), "২০ মিনিট");
    assert.equal(formatTakaAxis(1_250_000), "৳১২.৫ লাখ");
    assert.equal(countryName("BD", "Bangladesh"), "বাংলাদেশ");
  });

  it("labels chart axes in short taka units", () => {
    assert.equal(formatTakaAxis(42_621_240), "৳4.3 cr");
    assert.equal(formatTakaAxis(1_250_000), "৳12.5 L");
    assert.equal(formatTakaAxis(9_500), "৳9.5k");
    assert.equal(formatTakaAxis(500), "৳500");
  });

  it("formats share amounts and rates", () => {
    assert.equal(formatShares("94500000000000000000000"), "94,500");
    assert.equal(formatShares("12345678000000000000000000"), "1,23,45,678");
    assert.equal(formatShares("1500000000000000000"), "1.5");
    assert.equal(formatBps(1500), "15.00%");
    assert.equal(formatBps(825, 1), "8.3%");
    assert.equal(countryName("BD", "Bangladesh"), "Bangladesh");
  });

  it("parses user input safely, including Bengali digits", () => {
    assert.equal(parseAmount("1,250.5", 6), 1_250_500_000n);
    assert.equal(parseAmount("১,২৫০.৫", 6), 1_250_500_000n);
    assert.equal(parseAmount("12,50,000", 6), 1_250_000_000_000n);
    assert.equal(parseAmount("0.0000001", 6), null);
    assert.equal(parseAmount("abc", 6), null);
    assert.equal(parseAmount("-1", 6), null);
  });

  it("prices subscriptions and redemptions at NAV", () => {
    const nav = 104_800_000n; // ৳104.80
    assert.equal(sharesFor(104_800_000_000n, nav), 1_000n * 10n ** 18n);
    assert.equal(payoutFor(1_000n * 10n ** 18n, nav), 104_800_000_000n);
    assert.equal(sharesFor(1n, 0n), 0n);
  });

  it("labels local development wallets", () => {
    assert.equal(walletLabel("0x70997970C51812dc3A010C7d01b50e0d17dc79C8"), "Compliance officer");
    assert.equal(walletLabel("0x0000000000000000000000000000000000000001"), null);
    assert.equal(shortAddress("0x70997970C51812dc3A010C7d01b50e0d17dc79C8"), "0x7099…79C8");
  });

  it("uses Dhaka time (UTC+06:00) for days, dates and months", () => {
    const lateEveningUtc = new Date("2026-11-15T23:30:00Z"); // 05:30 on 16 November in Dhaka
    assert.equal(isoDay(lateEveningUtc), "2026-11-16");
    assert.equal(formatDate(lateEveningUtc), "16 Nov 2026");
    assert.equal(formatDate(lateEveningUtc.getTime() / 1000, true), "16 Nov 2026, 05:30");
    assert.equal(formatMonthOf(Date.UTC(2026, 5, 30, 19) / 1000), "Jul 2026");
    assert.equal(formatMonth("2026-03"), "Mar 2026");
  });

  it("describes queue ages", () => {
    assert.equal(formatAge(1_000, 1_000 + 20 * 60), "20 min");
    assert.equal(formatAge(1_000, 1_000 + 5 * 3_600), "5 h");
    assert.equal(formatAge(1_000, 1_000 + 86_400), "1 day");
    assert.equal(formatAge(1_000, 1_000 + 3 * 86_400 + 100), "3 days");
  });
});

describe("audit text", () => {
  afterEach(() => setFormatLanguage("en"));

  it("keeps audit summaries in English whatever language the signer reads", () => {
    setFormatLanguage("bn");
    const summary = `GLOT reserves ${formatTaka(138_500_000_000_000n, { compact: true })} as of ${formatDate(1_798_000_000)}`;
    assert.match(summary, /[০-৯]/u);
    setFormatLanguage("en");
    const english = `GLOT reserves ${formatTaka(138_500_000_000_000n, { compact: true })} as of ${formatDate(1_798_000_000)}`;
    assert.equal(toAuditText(summary), english);
  });

  it("leaves English text alone", () => {
    assert.equal(toAuditText("Bought 10 TSIS at ৳1,004.00 (order #3)"), "Bought 10 TSIS at ৳1,004.00 (order #3)");
  });
});
