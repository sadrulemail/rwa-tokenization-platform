import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  formatAge,
  formatMonth,
  formatShares,
  formatUsd,
  isoDay,
  parseAmount,
  payoutFor,
  sharesFor,
  shortAddress,
  walletLabel,
} from "./format";

describe("format helpers", () => {
  it("formats stablecoin amounts", () => {
    assert.equal(formatUsd("1234560000"), "$1,234.56");
    assert.equal(formatUsd("4262124000000", { compact: true }), "$4.26M");
    assert.equal(formatUsd(null), "$0.00");
  });

  it("formats share amounts", () => {
    assert.equal(formatShares("94500000000000000000000"), "94,500");
    assert.equal(formatShares("1500000000000000000"), "1.5");
  });

  it("parses user input safely", () => {
    assert.equal(parseAmount("1,250.5", 6), 1_250_500_000n);
    assert.equal(parseAmount("0.0000001", 6), null);
    assert.equal(parseAmount("abc", 6), null);
    assert.equal(parseAmount("-1", 6), null);
  });

  it("prices subscriptions and redemptions at NAV", () => {
    const nav = 10_480_000n; // $10.48
    assert.equal(sharesFor(10_480_000_000n, nav), 1_000n * 10n ** 18n);
    assert.equal(payoutFor(1_000n * 10n ** 18n, nav), 10_480_000_000n);
    assert.equal(sharesFor(1n, 0n), 0n);
  });

  it("labels local development wallets", () => {
    assert.equal(walletLabel("0x70997970C51812dc3A010C7d01b50e0d17dc79C8"), "Compliance officer");
    assert.equal(walletLabel("0x0000000000000000000000000000000000000001"), null);
    assert.equal(shortAddress("0x70997970C51812dc3A010C7d01b50e0d17dc79C8"), "0x7099…79C8");
  });

  it("describes queue ages and periods", () => {
    assert.equal(formatAge(1_000, 1_000 + 20 * 60), "20 min");
    assert.equal(formatAge(1_000, 1_000 + 5 * 3_600), "5 h");
    assert.equal(formatAge(1_000, 1_000 + 86_400), "1 day");
    assert.equal(formatAge(1_000, 1_000 + 3 * 86_400 + 100), "3 days");
    assert.equal(isoDay(new Date("2026-11-15T23:30:00Z")), "2026-11-15");
    assert.equal(formatMonth("2026-03"), "Mar 2026");
  });
});
