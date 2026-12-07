import { BadRequestException } from "@nestjs/common";
import { plainToInstance } from "class-transformer";
import { validateSync } from "class-validator";

import { SubmitKycDto } from "./kyc.dto";
import { KycService } from "./kyc.service";

const resident = {
  residency: "RESIDENT",
  fullName: "Farhana Rahman",
  fatherName: "Abdur Rahman",
  motherName: "Rokeya Begum",
  mobile: "01711-234567",
  occupation: "Service (private)",
  email: "farhana@example.com",
  dateOfBirth: "1988-04-12",
  addressLine: "House 12, Road 5, Dhanmondi, Dhaka 1205",
  division: "Dhaka",
  district: "Dhaka",
  country: "BD",
  documentType: "NATIONAL_ID",
  documentNumber: "1987654321",
  tin: "123456789012",
  returnFiled: true,
  requestedTier: 1,
  sourceOfFunds: "EMPLOYMENT_INCOME",
} as const;

const dto = (overrides: Record<string, unknown> = {}) =>
  plainToInstance(SubmitKycDto, { ...resident, ...overrides });

/** Runs the cross-field rules and returns the problems, or the E.164 mobile when there are none. */
function check(overrides: Record<string, unknown> = {}): string[] | string | null {
  const d = dto(overrides);
  try {
    return KycService.checkProfile(d, d.documentNumber.replace(/[\s-]/g, "").toUpperCase());
  } catch (error) {
    if (!(error instanceof BadRequestException)) throw error;
    return (error.getResponse() as { message: string[] }).message;
  }
}

describe("SubmitKycDto", () => {
  it("accepts a resident's application and converts Bengali digits", () => {
    const d = dto({ documentNumber: "১৯৮৭৬৫৪৩২১", tin: "১২৩৪-৫৬৭৮-৯০১২", mobile: "০১৭১১২৩৪৫৬৭" });
    expect(validateSync(d)).toEqual([]);
    expect(d.documentNumber).toBe("1987654321");
    expect(d.tin).toBe("123456789012");
    expect(d.mobile).toBe("01711234567");
  });

  it("rejects a malformed e-TIN, BO account, residency and division", () => {
    const errors = validateSync(
      dto({ tin: "12345", boAccount: "1201", residency: "EXPAT", division: "Dhaka North" }),
    ).map((e) => e.property);
    expect(errors.sort()).toEqual(["boAccount", "division", "residency", "tin"]);
  });

  it("validates nominees", () => {
    const errors = validateSync(dto({ nominees: [{ name: "Ayaan Rahman", relationship: "Cousin", sharePct: 0 }] }));
    expect(errors.map((e) => e.property)).toEqual(["nominees"]);
  });
});

describe("KycService.checkProfile", () => {
  it("returns the mobile number in E.164 form", () => {
    expect(check()).toBe("+8801711234567");
    expect(check({ mobile: "+88 01811-234567" })).toBe("+8801811234567");
  });

  it("requires a resident to live in Bangladesh with a Bangladesh mobile and a matching district", () => {
    expect(check({ country: "AE" })).toContain("A resident of Bangladesh must give Bangladesh as the country of residence");
    expect(check({ mobile: "+971 50 123 4567" })).toContain("Give a Bangladesh mobile number such as 01711-234567");
    expect(check({ mobile: undefined })).toContain("A mobile number is required");
    expect(check({ district: "Sylhet" })).toContain("Sylhet is not a district of Dhaka division");
    expect(check({ division: undefined, district: undefined })).toContain(
      "Give the division and district of your present address",
    );
  });

  it("checks the NID length and parents' names for Bangladeshi individuals", () => {
    expect(check({ documentNumber: "123456789012" })).toContain("A Bangladesh NID number has 10, 13 or 17 digits");
    expect(check({ fatherName: undefined })).toContain("Give your father's and mother's names as on your NID or passport");
    // An institution has no parents' names.
    expect(check({ requestedTier: 3, fatherName: undefined, motherName: undefined })).toBe("+8801711234567");
  });

  it("lets a non-resident Bangladeshi give a foreign country and an international number", () => {
    const nrb = { residency: "NRB", country: "AE", division: undefined, district: undefined };
    expect(check({ ...nrb, mobile: "+971 50 123 4567" })).toBe("+971501234567");
    expect(check({ ...nrb, mobile: "050 123 4567" })).toContain(
      "Give the mobile number with the country code, such as +971 50 123 4567",
    );
    expect(check({ ...nrb, country: "BD" })).toContain(
      "Non-resident Bangladeshis and foreign nationals give the country they live in",
    );
  });

  it("requires a passport from a foreign national", () => {
    const foreign = {
      residency: "FOREIGN",
      country: "GB",
      division: undefined,
      district: undefined,
      fatherName: undefined,
      motherName: undefined,
      mobile: "+44 7700 900123",
    };
    expect(check({ ...foreign, documentType: "PASSPORT", documentNumber: "533401287" })).toBe("+447700900123");
    expect(check(foreign)).toContain("A foreign national is identified by passport");
  });

  it("checks nominee shares and the proof of return", () => {
    const nominees = [
      { name: "Ayaan Rahman", relationship: "Son", sharePct: 60 },
      { name: "Rokeya Begum", relationship: "Mother", sharePct: 30 },
    ];
    expect(check({ nominees })).toContain("Nominee shares add up to 90%; they must add up to 100%");
    expect(check({ nominees: [{ ...nominees[0], sharePct: 100 }] })).toBe("+8801711234567");
    expect(check({ tin: undefined })).toContain("Give your e-TIN together with the proof of submission of return");
  });
});

describe("KycService.suggestedTaxCategory", () => {
  const app = { residency: "RESIDENT", requestedTier: 1, approvedTier: null, tinEnc: "x", returnFiled: true } as const;
  it("follows residency, investor type and the proof of return", () => {
    expect(KycService.suggestedTaxCategory(app)).toBe(1);
    expect(KycService.suggestedTaxCategory({ ...app, returnFiled: false })).toBe(2);
    expect(KycService.suggestedTaxCategory({ ...app, tinEnc: null })).toBe(2);
    expect(KycService.suggestedTaxCategory({ ...app, approvedTier: 3 })).toBe(3);
    expect(KycService.suggestedTaxCategory({ ...app, approvedTier: 3, returnFiled: false })).toBe(4);
    expect(KycService.suggestedTaxCategory({ ...app, residency: "NRB" })).toBe(5);
    expect(KycService.suggestedTaxCategory({ ...app, residency: "FOREIGN", requestedTier: 3 })).toBe(6);
  });
});
