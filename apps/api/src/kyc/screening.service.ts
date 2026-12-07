import { Injectable } from "@nestjs/common";
import { dhakaDay, isNid, type Residency, SANCTIONED_COUNTRIES } from "@rwa/contracts";

import type { ScreeningCheck, ScreeningResult } from "../database/entities";

export type ScreeningInput = {
  fullName: string;
  email: string;
  dateOfBirth: string; // YYYY-MM-DD
  addressLine: string;
  countryAlpha2: string;
  documentType: string;
  documentNumber: string;
  requestedTier: number;
  duplicateOfOtherWallet: boolean;
  residency: Residency;
  /** E.164 mobile number, when given. */
  mobile: string | null;
  hasTin: boolean;
  returnFiled: boolean;
  tinOfOtherWallet: boolean;
  pepDeclared: boolean;
};

/**
 * Stand-in for a KYC/AML vendor (sanctions, PEP, document and age checks). It is deterministic
 * so reviews are reproducible; swap it for a real provider behind the same interface, for example
 * NID verification against the Election Commission and a sanctions and PEP screening service.
 * The checks follow the customer due diligence a Bangladeshi capital-market intermediary does:
 * identity document, PEP or influential-person declaration, contact number, e-TIN and residency.
 */
@Injectable()
export class ScreeningService {
  static readonly PROVIDER = "Simulated screening v2 (Bangladesh)";

  /** Fictional watch-list entries used by the simulated sanctions check. */
  private static readonly WATCHLIST = ["NORTHWIND SHELL TRADING", "GREY HARBOUR LOGISTICS", "ORION FRONT HOLDINGS"];

  private static readonly DOCUMENT_PATTERNS: Record<string, RegExp> = {
    PASSPORT: /^[A-Z0-9]{6,9}$/,
    NATIONAL_ID: /^[A-Z0-9]{5,20}$/,
    DRIVING_LICENCE: /^[A-Z0-9]{5,20}$/,
  };

  screen(input: ScreeningInput, now = new Date()): ScreeningResult {
    const checks: ScreeningCheck[] = [];
    const name = input.fullName.trim().toUpperCase().replace(/\s+/g, " ");

    const listed = ScreeningService.WATCHLIST.some((entry) => name.includes(entry));
    checks.push({
      name: "Sanctions list",
      result: listed ? "FAIL" : "CLEAR",
      detail: listed ? "Name matches a watch-list entry" : "No match",
    });

    const sanctionedCountry = SANCTIONED_COUNTRIES.includes(input.countryAlpha2.toUpperCase());
    checks.push({
      name: "Jurisdiction",
      result: sanctionedCountry ? "FAIL" : "CLEAR",
      detail: sanctionedCountry ? "Residence in a comprehensively sanctioned country" : "Permitted country",
    });

    const officialDomain = /\.(gov|gob|gouv|mil)(\.[a-z]{2})?$/i.test(input.email.split("@")[1] ?? "");
    checks.push({
      name: "Politically exposed person",
      result: officialDomain || input.pepDeclared ? "REVIEW" : "CLEAR",
      detail: input.pepDeclared
        ? "Declared a PEP, influential person or close associate; enhanced due diligence and senior approval"
        : officialDomain
          ? "Public-sector e-mail domain; confirm PEP status"
          : "No indicator",
    });

    const age = this.age(input.dateOfBirth, now);
    checks.push({
      name: "Age",
      result: age >= 18 ? "CLEAR" : "FAIL",
      detail: Number.isFinite(age) ? `${age} years old` : "Invalid date of birth",
    });

    const bangladeshiNid = input.documentType === "NATIONAL_ID" && input.residency !== "FOREIGN";
    const pattern = ScreeningService.DOCUMENT_PATTERNS[input.documentType];
    const number = input.documentNumber.trim().toUpperCase();
    const docOk = bangladeshiNid ? isNid(number) : !!pattern && pattern.test(number);
    checks.push({
      name: "Identity document",
      result: docOk ? "CLEAR" : "REVIEW",
      detail: docOk
        ? bangladeshiNid
          ? `NID format valid (${number.length} digits)`
          : "Format valid"
        : bangladeshiNid
          ? "An NID has 10, 13 or 17 digits"
          : "Number format unusual for this document type",
    });

    checks.push({
      name: "Duplicate identity",
      result: input.duplicateOfOtherWallet || input.tinOfOtherWallet ? "FAIL" : "CLEAR",
      detail: input.duplicateOfOtherWallet
        ? "Document already used by another wallet"
        : input.tinOfOtherWallet
          ? "e-TIN already used by another wallet"
          : "Unique",
    });

    const bdMobile = !!input.mobile?.startsWith("+8801");
    checks.push({
      name: "Mobile number",
      result: input.mobile ? "CLEAR" : input.residency === "RESIDENT" ? "REVIEW" : "CLEAR",
      detail: input.mobile
        ? bdMobile
          ? "Bangladesh mobile number given; confirm by one-time code"
          : "International number given"
        : input.residency === "RESIDENT"
          ? "No mobile number"
          : "Not given (non-resident)",
    });

    checks.push({
      name: "Tax identification",
      result: "CLEAR",
      detail:
        input.residency !== "RESIDENT"
          ? "Non-resident: the non-resident withholding rate applies"
          : input.hasTin && input.returnFiled
            ? "e-TIN given and proof of return declared; collect the PSR before approval"
            : input.hasTin
              ? "e-TIN given, no proof of return: the higher withholding rate applies"
              : "No e-TIN: the higher withholding rate applies",
    });

    checks.push({
      name: "Proof of address",
      result: input.addressLine.trim().length >= 12 ? "CLEAR" : "REVIEW",
      detail: input.addressLine.trim().length >= 12 ? "Address complete" : "Address looks incomplete",
    });

    checks.push({
      name: "Investor category",
      result: input.requestedTier === 3 ? "REVIEW" : "CLEAR",
      detail:
        input.requestedTier === 3
          ? "Institutional status needs entity documents"
          : input.requestedTier === 2
            ? "Professional investor self-certification received"
            : "Retail investor",
    });

    const fails = checks.filter((c) => c.result === "FAIL").length;
    const reviews = checks.filter((c) => c.result === "REVIEW").length;
    const riskScore = Math.min(100, 5 + reviews * 20 + fails * 60);
    return {
      provider: ScreeningService.PROVIDER,
      checkedAt: now.toISOString(),
      riskScore,
      riskLevel: riskScore >= 60 ? "HIGH" : riskScore >= 25 ? "MEDIUM" : "LOW",
      recommendation: fails > 0 ? "REJECT" : reviews > 0 ? "REVIEW" : "APPROVE",
      checks,
    };
  }

  /** Age in whole years on today's date in Dhaka. */
  private age(dateOfBirth: string, now: Date): number {
    const dob = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateOfBirth);
    if (!dob || Number.isNaN(new Date(`${dateOfBirth}T00:00:00Z`).getTime())) return Number.NaN;
    const [year, month, day] = dhakaDay(now).split("-").map(Number) as [number, number, number];
    let age = year - Number(dob[1]);
    const beforeBirthday = month < Number(dob[2]) || (month === Number(dob[2]) && day < Number(dob[3]));
    if (beforeBirthday) age -= 1;
    return age;
  }
}
