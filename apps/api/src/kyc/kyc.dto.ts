import {
  BD_DIVISIONS,
  COUNTRIES,
  NOMINEE_RELATIONSHIPS,
  normaliseId,
  OCCUPATIONS,
  RESIDENCY,
  TAX_CATEGORIES,
  toAsciiDigits,
} from "@rwa/contracts";
import { Transform, Type } from "class-transformer";
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  Min,
  ValidateNested,
} from "class-validator";

/** Bengali digits typed on a Bangla keyboard become ASCII digits before validation. */
const asciiDigits = ({ value }: { value: unknown }) => (typeof value === "string" ? toAsciiDigits(value).trim() : value);
/** Identifiers: Bengali digits converted, spaces and hyphens removed. */
const identifier = ({ value }: { value: unknown }) => (typeof value === "string" ? normaliseId(value) : value);

export const DOCUMENT_TYPES = ["PASSPORT", "NATIONAL_ID", "DRIVING_LICENCE"] as const;
export const SOURCES_OF_FUNDS = [
  "EMPLOYMENT_INCOME",
  "BUSINESS_PROFITS",
  "INVESTMENTS",
  "SAVINGS",
  "INHERITANCE",
  "INSTITUTIONAL_CAPITAL",
  "REMITTANCE",
] as const;

export class NomineeDto {
  @IsString()
  @Length(2, 120)
  name: string;

  @IsIn(NOMINEE_RELATIONSHIPS)
  relationship: string;

  /** Share of the holdings that passes to this nominee; all nominees together make 100. */
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  sharePct: number;
}

export class SubmitKycDto {
  /** Resident in Bangladesh, non-resident Bangladeshi (NRB) or a foreign national living abroad. */
  @IsIn(RESIDENCY)
  residency: (typeof RESIDENCY)[number];

  /** Name as on the NID or passport; the registered name for an institution. */
  @IsString()
  @Length(2, 120)
  fullName: string;

  /** Required for Bangladeshi individuals, as on the NID. */
  @IsOptional()
  @IsString()
  @Length(2, 120)
  fatherName?: string;

  @IsOptional()
  @IsString()
  @Length(2, 120)
  motherName?: string;

  /** Required for residents: a Bangladesh mobile number (013 to 019). Others may give an international number. */
  @IsOptional()
  @Transform(asciiDigits)
  @Matches(/^\+?[0-9 ()-]{8,20}$/, { message: "mobile must be a phone number" })
  mobile?: string;

  @IsOptional()
  @IsIn(OCCUPATIONS)
  occupation?: string;

  @IsEmail()
  @Length(3, 160)
  email: string;

  @IsISO8601({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  dateOfBirth: string;

  /** Present address. */
  @IsString()
  @Length(5, 200)
  addressLine: string;

  @IsOptional()
  @IsString()
  @Length(5, 200)
  permanentAddress?: string;

  /** Division and district of the present address; required for residents. */
  @IsOptional()
  @IsIn(BD_DIVISIONS.map((d) => d.name))
  division?: string;

  @IsOptional()
  @IsString()
  @Length(2, 24)
  district?: string;

  /** Country of residence. */
  @IsIn(COUNTRIES.map((c) => c.alpha2))
  country: string;

  @IsIn(DOCUMENT_TYPES)
  documentType: string;

  @Transform(asciiDigits)
  @IsString()
  @Length(4, 24)
  @Matches(/^[A-Za-z0-9 -]+$/)
  documentNumber: string;

  /** Electronic Taxpayer's Identification Number: 12 digits. Without it the higher withholding rate applies. */
  @IsOptional()
  @Transform(identifier)
  @Matches(/^\d{12}$/, { message: "e-TIN must have 12 digits" })
  tin?: string;

  /** The investor submitted their latest income tax return and can show the proof (PSR). */
  @IsOptional()
  @IsBoolean()
  returnFiled?: boolean;

  /** Beneficiary owner account at the Central Depository Bangladesh: 16 digits. */
  @IsOptional()
  @Transform(identifier)
  @Matches(/^\d{16}$/, { message: "BO account must have 16 digits" })
  boAccount?: string;

  /** Up to two nominees whose shares add up to 100. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(2)
  @ValidateNested({ each: true })
  @Type(() => NomineeDto)
  nominees?: NomineeDto[];

  /** The investor is, or is closely related to, a politically exposed or influential person. */
  @IsOptional()
  @IsBoolean()
  pepDeclared?: boolean;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(3)
  requestedTier: number;

  @IsIn(SOURCES_OF_FUNDS)
  sourceOfFunds: string;
}

export class ApproveKycDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(3)
  tier: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(30)
  @Max(1095)
  validityDays?: number;

  /** Needed to approve against a REJECT screening recommendation. */
  @IsOptional()
  @IsString()
  @Length(10, 500)
  overrideReason?: string;

  /** Withholding-tax category; defaults to the one suggested from the investor's tax profile. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @IsIn(TAX_CATEGORIES.map((c) => c.id))
  taxCategory?: number;
}

export class TaxCategoryDto {
  @Type(() => Number)
  @IsInt()
  @IsIn(TAX_CATEGORIES.map((c) => c.id))
  taxCategory: number;

  /** What changed, for example "Proof of submission of return for FY 2025-26 received". */
  @IsString()
  @Length(5, 500)
  reason: string;
}

export class RenewKycDto {
  @Type(() => Number)
  @IsInt()
  @Min(30)
  @Max(1095)
  validityDays: number;

  /** What the officer checked, for example "Annual refresh: address and sanctions re-screened". */
  @IsString()
  @Length(5, 500)
  note: string;
}

export class DecisionReasonDto {
  @IsString()
  @Length(5, 500)
  reason: string;
}

export class ListApplicationsQuery {
  @IsOptional()
  @IsIn(["SUBMITTED", "APPROVED", "REJECTED", "REVOKED"])
  status?: string;

  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  latestOnly?: boolean;
}
