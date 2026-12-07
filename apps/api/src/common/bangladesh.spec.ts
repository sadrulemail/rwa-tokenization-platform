import {
  BD_DIVISIONS,
  dhakaDay,
  dhakaDayStart,
  fiscalYearOf,
  fiscalYearRange,
  formatBdMobile,
  isBoAccount,
  isDistrictOf,
  isEtin,
  isNid,
  landAreaFromDecimals,
  maskId,
  normaliseBdMobile,
  placeNameBn,
  TAX_CATEGORIES,
  taxCategoryFor,
  toAsciiDigits,
  toBanglaDigits,
  WITHHOLDING_PRESETS,
} from "@rwa/contracts";

describe("Bangladesh helpers", () => {
  it("converts between Bengali and ASCII digits", () => {
    expect(toAsciiDigits("০১৭১১-২৩৪৫৬৭")).toBe("01711-234567");
    expect(toBanglaDigits("2026-27")).toBe("২০২৬-২৭");
    expect(toAsciiDigits(toBanglaDigits("0123456789"))).toBe("0123456789");
  });

  it("checks NID, e-TIN and BO account lengths", () => {
    expect(["1987654321", "1987654321123", "19876543211234567", "১৯৮৭৬৫৪৩২১"].every(isNid)).toBe(true);
    expect(["198765432", "198765432112", "198765432A"].some(isNid)).toBe(false);
    expect(isEtin("1234-5678-9012")).toBe(true);
    expect(isEtin("12345678901")).toBe(false);
    expect(isBoAccount("1201 9500 1234 5678")).toBe(true);
    expect(isBoAccount("120195001234567")).toBe(false);
  });

  it("normalises Bangladesh mobile numbers to E.164", () => {
    for (const input of ["01711234567", "01711-234567", "+8801711234567", "+88 01711 234567", "008801711234567", "০১৭১১২৩৪৫৬৭"]) {
      expect(normaliseBdMobile(input)).toBe("+8801711234567");
    }
    // Operator codes are 013 to 019.
    expect(normaliseBdMobile("01311234567")).toBe("+8801311234567");
    expect(normaliseBdMobile("01211234567")).toBeNull();
    expect(normaliseBdMobile("0171123456")).toBeNull();
    expect(normaliseBdMobile("+971501234567")).toBeNull();
    expect(formatBdMobile("+8801711234567")).toBe("+880 1711-234567");
    expect(maskId("123456789012", 3)).toBe("•••••••••012");
  });

  it("uses Dhaka days, six hours ahead of UTC with no daylight saving", () => {
    expect(dhakaDay(new Date("2026-11-04T17:59:59Z"))).toBe("2026-11-04");
    expect(dhakaDay(new Date("2026-11-04T18:00:00Z"))).toBe("2026-11-05");
    expect(dhakaDayStart("2026-07-01")).toBe(Date.UTC(2026, 5, 30, 18) / 1000);
    expect(dhakaDayStart("2026-02-30")).toBeNaN();
  });

  it("labels the July to June fiscal year", () => {
    expect(fiscalYearOf(new Date("2026-06-30T17:59:59Z"))).toBe("2025-26");
    expect(fiscalYearOf(new Date("2026-06-30T18:00:00Z"))).toBe("2026-27");
    expect(fiscalYearOf(new Date("2027-01-15T00:00:00Z"))).toBe("2026-27");
    expect(fiscalYearRange("2026-27")).toEqual({ from: "2026-07-01", to: "2027-06-30" });
    expect(fiscalYearRange("2026-28")).toBeNull();
    expect(fiscalYearRange("2099-00")).toEqual({ from: "2099-07-01", to: "2100-06-30" });
  });

  it("lists the 8 divisions and 64 districts with Bangla names", () => {
    expect(BD_DIVISIONS).toHaveLength(8);
    const districts = BD_DIVISIONS.flatMap((d) => d.districts);
    expect(districts).toHaveLength(64);
    expect(new Set(districts.map((d) => d.name)).size).toBe(64);
    expect(districts.every((d) => /[ঀ-৿]/.test(d.nameBn))).toBe(true);
    expect(isDistrictOf("Chattogram", "Cox's Bazar")).toBe(true);
    expect(isDistrictOf("Dhaka", "Sylhet")).toBe(false);
    expect(placeNameBn("Sylhet")).toBe("সিলেট");
  });

  it("derives the withholding-tax category", () => {
    const resident = { residency: "RESIDENT" as const, entity: false, hasTin: true, returnFiled: true };
    expect(taxCategoryFor(resident)).toBe(1);
    expect(taxCategoryFor({ ...resident, returnFiled: false })).toBe(2);
    expect(taxCategoryFor({ ...resident, entity: true })).toBe(3);
    expect(taxCategoryFor({ ...resident, entity: true, hasTin: false })).toBe(4);
    expect(taxCategoryFor({ ...resident, residency: "NRB" })).toBe(5);
    expect(taxCategoryFor({ ...resident, residency: "FOREIGN", entity: true })).toBe(6);
    expect(taxCategoryFor({ ...resident, exempt: true })).toBe(7);
    expect(TAX_CATEGORIES.map((c) => c.id)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });

  it("keeps every withholding preset within the on-chain limits", () => {
    for (const preset of WITHHOLDING_PRESETS) {
      expect(preset.rates).toHaveLength(8);
      expect(preset.rates.every((r) => Number.isInteger(r) && r >= 0 && r <= 5000)).toBe(true);
      // Exempt investors pay nothing.
      expect(preset.rates[7]).toBe(0);
    }
  });

  it("converts land area in decimals", () => {
    const area = landAreaFromDecimals(33);
    expect(area.acres).toBeCloseTo(0.33);
    expect(area.sqft).toBeCloseTo(14_374.8);
    expect(area.katha).toBeCloseTo(19.965, 3);
    expect(area.bigha).toBeCloseTo(0.998, 3);
    expect(area.sqm).toBeCloseTo(1335.46, 2);
  });
});
