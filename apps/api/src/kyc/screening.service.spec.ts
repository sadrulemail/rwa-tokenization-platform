import { ScreeningService, type ScreeningInput } from "./screening.service";

const base: ScreeningInput = {
  fullName: "Farhana Rahman",
  email: "farhana@example.com",
  dateOfBirth: "1988-04-12",
  addressLine: "House 12, Road 5, Dhanmondi, Dhaka 1205",
  countryAlpha2: "BD",
  documentType: "NATIONAL_ID",
  documentNumber: "1987654321",
  requestedTier: 1,
  duplicateOfOtherWallet: false,
  residency: "RESIDENT",
  mobile: "+8801711234567",
  hasTin: true,
  returnFiled: true,
  tinOfOtherWallet: false,
  pepDeclared: false,
};
const now = new Date("2026-11-05T00:00:00Z");
const service = new ScreeningService();
const check = (input: Partial<ScreeningInput>, name: string) =>
  service.screen({ ...base, ...input }, now).checks.find((c) => c.name === name)!;

describe("ScreeningService", () => {
  it("clears a complete retail application", () => {
    const result = service.screen(base, now);
    expect(result.recommendation).toBe("APPROVE");
    expect(result.riskLevel).toBe("LOW");
    expect(result.checks.every((c) => c.result === "CLEAR")).toBe(true);
  });

  it("rejects sanctioned jurisdictions, minors, watch-list names and duplicates", () => {
    expect(check({ countryAlpha2: "KP" }, "Jurisdiction").result).toBe("FAIL");
    expect(check({ dateOfBirth: "2010-01-01" }, "Age").result).toBe("FAIL");
    expect(check({ fullName: "Grey Harbour Logistics Ltd" }, "Sanctions list").result).toBe("FAIL");
    expect(check({ duplicateOfOtherWallet: true }, "Duplicate identity").result).toBe("FAIL");
    expect(service.screen({ ...base, countryAlpha2: "IR" }, now)).toMatchObject({
      recommendation: "REJECT",
      riskLevel: "HIGH",
    });
  });

  it("flags items for manual review", () => {
    expect(check({ email: "j.doe@finance.gov.uk" }, "Politically exposed person").result).toBe("REVIEW");
    expect(check({ documentNumber: "12" }, "Identity document").result).toBe("REVIEW");
    expect(check({ requestedTier: 3 }, "Investor category").result).toBe("REVIEW");
    const result = service.screen({ ...base, requestedTier: 3 }, now);
    expect(result.recommendation).toBe("REVIEW");
    expect(result.riskLevel).toBe("MEDIUM");
  });

  it("computes age on the exact birthday boundary", () => {
    expect(check({ dateOfBirth: "2008-11-05" }, "Age").result).toBe("CLEAR");
    expect(check({ dateOfBirth: "2008-11-06" }, "Age").result).toBe("FAIL");
  });

  it("counts the birthday on the Dhaka date, six hours ahead of UTC", () => {
    // 20:00 UTC on 4 November is 02:00 on 5 November in Dhaka.
    const late = new Date("2026-11-04T20:00:00Z");
    const age = (dateOfBirth: string) =>
      service.screen({ ...base, dateOfBirth }, late).checks.find((c) => c.name === "Age")!.result;
    expect(age("2008-11-05")).toBe("CLEAR");
    expect(age("2008-11-06")).toBe("FAIL");
  });

  it("checks Bangladesh NID lengths of 10, 13 and 17 digits", () => {
    for (const nid of ["1987654321", "1987654321123", "19876543211234567"]) {
      expect(check({ documentNumber: nid }, "Identity document")).toMatchObject({ result: "CLEAR" });
    }
    expect(check({ documentNumber: "198765432112" }, "Identity document")).toMatchObject({
      result: "REVIEW",
      detail: "An NID has 10, 13 or 17 digits",
    });
    // A foreign national's national ID card keeps the generic format check.
    expect(check({ residency: "FOREIGN", countryAlpha2: "GB", documentNumber: "AB12345" }, "Identity document").result).toBe(
      "CLEAR",
    );
  });

  it("sends a PEP or influential-person declaration to review", () => {
    const pep = check({ pepDeclared: true }, "Politically exposed person");
    expect(pep.result).toBe("REVIEW");
    expect(pep.detail).toContain("enhanced due diligence");
    expect(service.screen({ ...base, pepDeclared: true }, now).recommendation).toBe("REVIEW");
  });

  it("fails an e-TIN already used by another wallet", () => {
    expect(check({ tinOfOtherWallet: true }, "Duplicate identity")).toMatchObject({
      result: "FAIL",
      detail: "e-TIN already used by another wallet",
    });
  });

  it("reviews a resident without a mobile number and explains the tax position", () => {
    expect(check({ mobile: null }, "Mobile number").result).toBe("REVIEW");
    expect(check({ mobile: null, residency: "NRB", countryAlpha2: "AE" }, "Mobile number").result).toBe("CLEAR");
    expect(check({}, "Tax identification").detail).toContain("collect the PSR");
    expect(check({ returnFiled: false }, "Tax identification").detail).toContain("higher withholding rate");
    expect(check({ hasTin: false, returnFiled: false }, "Tax identification").detail).toBe(
      "No e-TIN: the higher withholding rate applies",
    );
    expect(check({ residency: "NRB", countryAlpha2: "AE" }, "Tax identification").detail).toContain("non-resident");
  });
});
