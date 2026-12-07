import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { bn, en, interpolate, type MessageKey } from "./messages";

const placeholders = (text: string) =>
  [...text.matchAll(/\{(\w+)\}/g)]
    .map((m) => m[1])
    .sort()
    .join(",");

const BENGALI = /[ঀ-৿]/;
/** Entries that are the same in both languages on purpose. */
const SAME_IN_BOTH: MessageKey[] = ["lang.switch"];

describe("interface text", () => {
  const keys = Object.keys(en) as MessageKey[];

  it("has a Bangla text for every English key", () => {
    assert.deepEqual(Object.keys(bn).sort(), [...keys].sort());
    const empty = keys.filter((k) => !bn[k]?.trim());
    assert.deepEqual(empty, []);
  });

  it("keeps the same placeholders in both languages", () => {
    const mismatched = keys.filter((k) => placeholders(en[k]) !== placeholders(bn[k]));
    assert.deepEqual(mismatched, []);
  });

  it("writes the Bangla texts in Bengali script", () => {
    const untranslated = keys.filter((k) => !SAME_IN_BOTH.includes(k) && !BENGALI.test(bn[k]));
    assert.deepEqual(untranslated, []);
  });

  it("fills placeholders and leaves unknown ones visible", () => {
    assert.equal(interpolate("{n} of max {max}", { n: 3, max: 10 }), "3 of max 10");
    assert.equal(interpolate("Hello {name}"), "Hello {name}");
  });
});
