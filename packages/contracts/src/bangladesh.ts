/**
 * Market settings for Bangladesh: currency, time zone and fiscal year, identity numbers, divisions and
 * districts, land measures, Shariah structures and withholding-tax categories. Shared by the API, the
 * web app and the seed script so every layer formats, validates and reports the same way.
 */

export const MARKET = {
  country: "BD",
  countryNumeric: 50,
  currency: { code: "BDT", symbol: "৳", name: "Bangladeshi taka", nameBn: "বাংলাদেশি টাকা" },
  /** Bangladesh Standard Time. No daylight saving since 2010, so the offset is fixed. */
  timeZone: "Asia/Dhaka",
  utcOffset: "+06:00",
  utcOffsetSeconds: 6 * 3600,
  /** The income year runs 1 July to 30 June. */
  fiscalYearStartMonth: 7,
} as const;

// ---- Digits -------------------------------------------------------------------------------------

const BN_DIGITS = "০১২৩৪৫৬৭৮৯";

/** Replaces Bengali digits (০-৯) with ASCII digits, so "০১৭১১" reads as "01711". */
export function toAsciiDigits(value: string): string {
  return value.replace(/[০-৯]/g, (digit) => String(BN_DIGITS.indexOf(digit)));
}

/** Replaces ASCII digits with Bengali digits, for text shown in Bangla. */
export function toBanglaDigits(value: string): string {
  return value.replace(/[0-9]/g, (digit) => BN_DIGITS[Number(digit)]!);
}

// ---- Identity numbers ---------------------------------------------------------------------------

/** Strips spaces and hyphens, converts Bengali digits and upper-cases letters. */
export function normaliseId(value: string): string {
  return toAsciiDigits(value).replace(/[\s-]/g, "").toUpperCase();
}

/** National ID: 10 digits on the smart card, 13 or 17 digits on older cards. */
export const isNid = (value: string) => /^(\d{10}|\d{13}|\d{17})$/.test(normaliseId(value));

/** Electronic Taxpayer's Identification Number issued by the National Board of Revenue: 12 digits. */
export const isEtin = (value: string) => /^\d{12}$/.test(normaliseId(value));

/** Beneficiary owner (BO) account at the Central Depository Bangladesh: 16 digits. */
export const isBoAccount = (value: string) => /^\d{16}$/.test(normaliseId(value));

/**
 * Bangladesh mobile number in E.164 form ("+8801711234567"), or null when it is not one. Accepts
 * "01711-234567", "+880 1711 234567", "+88 01711234567" and Bengali digits. Operator codes 013 to 019.
 */
export function normaliseBdMobile(value: string): string | null {
  let digits = toAsciiDigits(value).replace(/[\s().-]/g, "");
  if (digits.startsWith("+")) digits = digits.slice(1);
  else if (digits.startsWith("00")) digits = digits.slice(2);
  // "8801711234567" is both "+880 1711234567" and "+88 01711234567".
  const national = /^8801\d{9}$/.test(digits) ? `0${digits.slice(3)}` : digits;
  return /^01[3-9]\d{8}$/.test(national) ? `+880${national.slice(1)}` : null;
}

/** "+880 1711-234567" for display. */
export function formatBdMobile(e164: string): string {
  const m = /^\+880(\d{4})(\d{6})$/.exec(e164);
  return m ? `+880 ${m[1]}-${m[2]}` : e164;
}

/** "•••••••4567": only the last `keep` characters of an identifier. */
export function maskId(value: string, keep = 4): string {
  return `${"•".repeat(Math.max(0, value.length - keep))}${value.slice(-keep)}`;
}

// ---- Dates: Dhaka days and the July-June fiscal year ---------------------------------------------

/** "YYYY-MM-DD" of the given instant in Dhaka. */
export function dhakaDay(date: Date): string {
  return new Date(date.getTime() + MARKET.utcOffsetSeconds * 1000).toISOString().slice(0, 10);
}

/** Unix seconds at 00:00:00 Dhaka time of a "YYYY-MM-DD" day, or NaN when the day is invalid. */
export function dhakaDayStart(day: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return Number.NaN;
  const ms = Date.parse(`${day}T00:00:00${MARKET.utcOffset}`);
  // Reject days that do not exist, such as 2026-02-30.
  if (Number.isNaN(ms) || dhakaDay(new Date(ms)) !== day) return Number.NaN;
  return Math.floor(ms / 1000);
}

export const FISCAL_YEAR_PATTERN = /^(\d{4})-(\d{2})$/;

/** Fiscal year containing the date, as "2026-27". */
export function fiscalYearOf(date: Date): string {
  const [year, month] = dhakaDay(date).split("-").map(Number) as [number, number];
  const start = month >= MARKET.fiscalYearStartMonth ? year : year - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

/** First and last day of a fiscal year such as "2026-27", or null when the label is malformed. */
export function fiscalYearRange(label: string): { from: string; to: string } | null {
  const m = FISCAL_YEAR_PATTERN.exec(label);
  if (!m) return null;
  const start = Number(m[1]);
  if (Number(m[2]) !== (start + 1) % 100) return null;
  return { from: `${start}-07-01`, to: `${start + 1}-06-30` };
}

// ---- Places -------------------------------------------------------------------------------------

export type District = { name: string; nameBn: string };
export type Division = { name: string; nameBn: string; districts: District[] };

const district = (name: string, nameBn: string): District => ({ name, nameBn });

/** The 8 divisions and 64 districts, with their Bangla names. */
export const BD_DIVISIONS: Division[] = [
  {
    name: "Barishal",
    nameBn: "বরিশাল",
    districts: [
      district("Barguna", "বরগুনা"),
      district("Barishal", "বরিশাল"),
      district("Bhola", "ভোলা"),
      district("Jhalokati", "ঝালকাঠি"),
      district("Patuakhali", "পটুয়াখালী"),
      district("Pirojpur", "পিরোজপুর"),
    ],
  },
  {
    name: "Chattogram",
    nameBn: "চট্টগ্রাম",
    districts: [
      district("Bandarban", "বান্দরবান"),
      district("Brahmanbaria", "ব্রাহ্মণবাড়িয়া"),
      district("Chandpur", "চাঁদপুর"),
      district("Chattogram", "চট্টগ্রাম"),
      district("Cox's Bazar", "কক্সবাজার"),
      district("Cumilla", "কুমিল্লা"),
      district("Feni", "ফেনী"),
      district("Khagrachhari", "খাগড়াছড়ি"),
      district("Lakshmipur", "লক্ষ্মীপুর"),
      district("Noakhali", "নোয়াখালী"),
      district("Rangamati", "রাঙ্গামাটি"),
    ],
  },
  {
    name: "Dhaka",
    nameBn: "ঢাকা",
    districts: [
      district("Dhaka", "ঢাকা"),
      district("Faridpur", "ফরিদপুর"),
      district("Gazipur", "গাজীপুর"),
      district("Gopalganj", "গোপালগঞ্জ"),
      district("Kishoreganj", "কিশোরগঞ্জ"),
      district("Madaripur", "মাদারীপুর"),
      district("Manikganj", "মানিকগঞ্জ"),
      district("Munshiganj", "মুন্সীগঞ্জ"),
      district("Narayanganj", "নারায়ণগঞ্জ"),
      district("Narsingdi", "নরসিংদী"),
      district("Rajbari", "রাজবাড়ী"),
      district("Shariatpur", "শরীয়তপুর"),
      district("Tangail", "টাঙ্গাইল"),
    ],
  },
  {
    name: "Khulna",
    nameBn: "খুলনা",
    districts: [
      district("Bagerhat", "বাগেরহাট"),
      district("Chuadanga", "চুয়াডাঙ্গা"),
      district("Jashore", "যশোর"),
      district("Jhenaidah", "ঝিনাইদহ"),
      district("Khulna", "খুলনা"),
      district("Kushtia", "কুষ্টিয়া"),
      district("Magura", "মাগুরা"),
      district("Meherpur", "মেহেরপুর"),
      district("Narail", "নড়াইল"),
      district("Satkhira", "সাতক্ষীরা"),
    ],
  },
  {
    name: "Mymensingh",
    nameBn: "ময়মনসিংহ",
    districts: [
      district("Jamalpur", "জামালপুর"),
      district("Mymensingh", "ময়মনসিংহ"),
      district("Netrokona", "নেত্রকোণা"),
      district("Sherpur", "শেরপুর"),
    ],
  },
  {
    name: "Rajshahi",
    nameBn: "রাজশাহী",
    districts: [
      district("Bogura", "বগুড়া"),
      district("Chapainawabganj", "চাঁপাইনবাবগঞ্জ"),
      district("Joypurhat", "জয়পুরহাট"),
      district("Naogaon", "নওগাঁ"),
      district("Natore", "নাটোর"),
      district("Pabna", "পাবনা"),
      district("Rajshahi", "রাজশাহী"),
      district("Sirajganj", "সিরাজগঞ্জ"),
    ],
  },
  {
    name: "Rangpur",
    nameBn: "রংপুর",
    districts: [
      district("Dinajpur", "দিনাজপুর"),
      district("Gaibandha", "গাইবান্ধা"),
      district("Kurigram", "কুড়িগ্রাম"),
      district("Lalmonirhat", "লালমনিরহাট"),
      district("Nilphamari", "নীলফামারী"),
      district("Panchagarh", "পঞ্চগড়"),
      district("Rangpur", "রংপুর"),
      district("Thakurgaon", "ঠাকুরগাঁও"),
    ],
  },
  {
    name: "Sylhet",
    nameBn: "সিলেট",
    districts: [
      district("Habiganj", "হবিগঞ্জ"),
      district("Moulvibazar", "মৌলভীবাজার"),
      district("Sunamganj", "সুনামগঞ্জ"),
      district("Sylhet", "সিলেট"),
    ],
  },
];

export const divisionByName = (name: string) => BD_DIVISIONS.find((v) => v.name === name);

/** True when the district belongs to the division. */
export const isDistrictOf = (division: string, districtName: string) =>
  !!divisionByName(division)?.districts.some((x) => x.name === districtName);

/** Bangla name of a division or district, or the English name when unknown. */
export function placeNameBn(name: string): string {
  for (const division of BD_DIVISIONS) {
    if (division.name === name) return division.nameBn;
    const found = division.districts.find((x) => x.name === name);
    if (found) return found.nameBn;
  }
  return name;
}

// ---- Investors ----------------------------------------------------------------------------------

/** Resident Bangladeshi, non-resident Bangladeshi (NRB) or foreign national. */
export const RESIDENCY = ["RESIDENT", "NRB", "FOREIGN"] as const;
export type Residency = (typeof RESIDENCY)[number];

export const NOMINEE_RELATIONSHIPS = ["Spouse", "Son", "Daughter", "Father", "Mother", "Brother", "Sister", "Other"] as const;

export const OCCUPATIONS = [
  "Service (private)",
  "Service (government)",
  "Business",
  "Professional",
  "Homemaker",
  "Student",
  "Retired",
  "Expatriate worker",
  "Other",
] as const;

// ---- Withholding tax ----------------------------------------------------------------------------

/**
 * Withholding-tax categories. The identity registry stores the category per wallet and each asset
 * token keeps one rate per category. "PSR" is the proof of submission of the income tax return.
 */
export const TAX_CATEGORIES = [
  { id: 0, code: "NOT_ASSESSED", label: "Not assessed", labelBn: "নির্ধারণ হয়নি" },
  { id: 1, code: "RESIDENT_INDIVIDUAL", label: "Resident individual with PSR", labelBn: "নিবাসী ব্যক্তি (রিটার্ন জমার প্রমাণসহ)" },
  {
    id: 2,
    code: "RESIDENT_INDIVIDUAL_NO_PSR",
    label: "Resident individual without PSR",
    labelBn: "নিবাসী ব্যক্তি (রিটার্ন জমার প্রমাণ নেই)",
  },
  {
    id: 3,
    code: "RESIDENT_ENTITY",
    label: "Resident company or other non-individual with PSR",
    labelBn: "নিবাসী কোম্পানি বা প্রতিষ্ঠান (রিটার্ন জমার প্রমাণসহ)",
  },
  {
    id: 4,
    code: "RESIDENT_ENTITY_NO_PSR",
    label: "Resident company or other non-individual without PSR",
    labelBn: "নিবাসী কোম্পানি বা প্রতিষ্ঠান (রিটার্ন জমার প্রমাণ নেই)",
  },
  { id: 5, code: "NON_RESIDENT_INDIVIDUAL", label: "Non-resident individual", labelBn: "অনিবাসী ব্যক্তি" },
  { id: 6, code: "NON_RESIDENT_ENTITY", label: "Non-resident company, fund or trust", labelBn: "অনিবাসী কোম্পানি, ফান্ড বা ট্রাস্ট" },
  { id: 7, code: "EXEMPT", label: "Exempt (certificate on file)", labelBn: "করমুক্ত (অব্যাহতি সনদ জমা আছে)" },
] as const;

export const taxCategoryLabel = (id: number) => TAX_CATEGORIES[id]?.label ?? `Category ${id}`;

/**
 * Category for an investor's tax profile. Residents with an e-TIN who showed the proof of submission
 * of return pay the normal rate; residents without it pay the higher rate. NRBs and foreign nationals
 * are treated as non-residents. The compliance officer can override the result.
 */
export function taxCategoryFor(profile: {
  residency: Residency;
  entity: boolean;
  hasTin: boolean;
  returnFiled: boolean;
  exempt?: boolean;
}): number {
  if (profile.exempt) return 7;
  if (profile.residency !== "RESIDENT") return profile.entity ? 6 : 5;
  const psr = profile.hasTin && profile.returnFiled;
  if (profile.entity) return psr ? 3 : 4;
  return psr ? 1 : 2;
}

export type WithholdingPreset = { id: string; label: string; rates: number[]; source: string };

/**
 * Starting points for an asset's withholding table, in basis points per category (0..7). Taken from
 * the FY 2026-27 rate charts published for the Income Tax Act 2023 as amended by the Finance Act 2026.
 * The published charts do not all agree, so confirm the rates with a tax adviser before use.
 * Residents without proof of return pay 50% more (s.142). Category 0 takes the higher individual rate.
 */
export const WITHHOLDING_PRESETS: WithholdingPreset[] = [
  {
    id: "dividend",
    label: "Dividend (s.117 residents, s.119 non-residents)",
    rates: [2250, 1500, 2250, 2000, 3000, 2500, 2000, 0],
    source: "Residents 15% individual, 20% other; non-residents 25% individual, 20% company, fund or trust.",
  },
  {
    id: "profit",
    label: "Interest or profit (s.102 residents, s.119 non-residents)",
    rates: [1500, 1000, 1500, 2000, 3000, 1000, 1000, 0],
    source: "Residents 10% individual, 20% company or trust; non-residents 10%.",
  },
  {
    id: "none",
    label: "No withholding",
    rates: [0, 0, 0, 0, 0, 0, 0, 0],
    source: "For income that is not taxed at source.",
  },
];

// ---- Assets -------------------------------------------------------------------------------------

/** Islamic finance structures an asset can follow; the Shariah board certifies the structure. */
export const SHARIAH_STRUCTURES = [
  { id: "IJARAH", label: "Ijarah (lease)", labelBn: "ইজারা (ভাড়াভিত্তিক)" },
  { id: "MUSHARAKAH", label: "Musharakah (partnership)", labelBn: "মুশারাকা (অংশীদারি)" },
  { id: "MUDARABAH", label: "Mudarabah (profit sharing)", labelBn: "মুদারাবা (মুনাফা ভাগাভাগি)" },
  { id: "MURABAHAH", label: "Murabahah (cost-plus sale)", labelBn: "মুরাবাহা (লাভসহ বিক্রয়)" },
  { id: "ISTISNA", label: "Istisna (build to order)", labelBn: "ইস্তিসনা (নির্মাণ চুক্তি)" },
  { id: "WAKALAH", label: "Wakalah (agency)", labelBn: "ওয়াকালা (প্রতিনিধিত্ব)" },
] as const;

/** Authorities that approve building plans. */
export const PLAN_AUTHORITIES = ["RAJUK", "CDA", "KDA", "RDA", "GDA", "City corporation", "Pourashava", "Other"] as const;

/**
 * Land measures. One decimal (শতাংশ) is a hundredth of an acre, 435.6 sq ft. The katha is
 * standardised at 720 sq ft and the bigha at 20 katha; local measures differ in some districts.
 */
export const LAND = { decimalSqft: 435.6, kathaSqft: 720, bighaSqft: 14_400, sqmPerSqft: 0.09290304 } as const;

export function landAreaFromDecimals(decimals: number) {
  const sqft = decimals * LAND.decimalSqft;
  return {
    decimals,
    acres: decimals / 100,
    sqft,
    sqm: sqft * LAND.sqmPerSqft,
    katha: sqft / LAND.kathaSqft,
    bigha: sqft / LAND.bighaSqft,
  };
}
