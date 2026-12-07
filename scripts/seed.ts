/**
 * Replays about eleven months of platform activity on the local chain, through the same paths the
 * web app uses, as a Bangladeshi platform would see it: investors sign in with their wallets and
 * submit KYC (NID or passport, e-TIN, mobile, nominees) to the API, the compliance officer reviews
 * it and sets each investor's withholding-tax category, the asset manager lists three taka assets,
 * investors subscribe, and the valuer, treasury and officer run valuations, income distributions
 * with tax deducted at source, transfers and redemptions.
 *
 * Needs: `pnpm chain`, `pnpm deploy:local`, the API (port 4000) and the indexer running.
 * Usage:  pnpm seed
 */
import {
  ANVIL_MNEMONIC,
  assetFactoryAbi,
  assetTokenAbi,
  fiscalYearOf,
  getDeployment,
  issuanceDeskAbi,
  mockStablecoinAbi,
  WITHHOLDING_PRESETS,
} from "@rwa/contracts";
import {
  type Abi,
  type Address,
  createPublicClient,
  createTestClient,
  createWalletClient,
  decodeEventLog,
  type Hex,
  http,
  keccak256,
  maxUint256,
  parseUnits,
  toHex,
} from "viem";
import { type HDAccount, mnemonicToAccount } from "viem/accounts";
import { foundry } from "viem/chains";
import { createSiweMessage } from "viem/siwe";

const API = process.env.API_URL ?? "http://localhost:4000";
const WEB_ORIGIN = process.env.WEB_ORIGIN ?? "http://localhost:3000";
const RPC = process.env.RPC_URL ?? "http://127.0.0.1:8545";
const INDEXER = process.env.INDEXER_URL ?? "http://localhost:42069";
const DAY = 86_400;

const d = getDeployment(31337);
const transport = http(RPC);
const pub = createPublicClient({ chain: foundry, transport });
const testClient = createTestClient({ chain: foundry, mode: "anvil", transport });
const acct = (i: number) => mnemonicToAccount(ANVIL_MNEMONIC, { addressIndex: i });

const people = {
  admin: acct(0),
  officer: acct(1),
  manager: acct(2),
  valuer: acct(3),
  treasury: acct(4),
  farhana: acct(6),
  tanvir: acct(7),
  lalbagh: acct(8),
  nusrat: acct(9),
  sadia: acct(10),
  rahim: acct(11),
};
type Person = keyof typeof people;

// ------------------------------------------------------------------------------------------
// Clock: the local chain starts in the past (pnpm chain), and every step moves it forward.
// ------------------------------------------------------------------------------------------

const now = Math.floor(Date.now() / 1000);
const start = now - 330 * DAY;
let clock = 0;
/** "2026-11-16" on the Dhaka calendar (UTC+06:00). */
const dhakaDate = (unix: number) => new Date((unix + 6 * 3_600) * 1000).toISOString().slice(0, 10);

async function at(dayOffset: number, label: string) {
  const latest = Number((await pub.getBlock()).timestamp);
  const target = Math.max(start + dayOffset * DAY, latest + 1);
  await testClient.setNextBlockTimestamp({ timestamp: BigInt(target) });
  clock = target;
  console.log(`\n[${dhakaDate(target)}] ${label}`);
}

// ------------------------------------------------------------------------------------------
// API helpers (Sign-In with Ethereum, then bearer token)
// ------------------------------------------------------------------------------------------

const tokens = new Map<Person, string>();

async function api<T = unknown>(method: string, path: string, who?: Person, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (who) headers.authorization = `Bearer ${await session(who)}`;
  const res = await fetch(`${API}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status}: ${text}`);
  return (text ? JSON.parse(text) : undefined) as T;
}

/** A CSV report as rows of cells (enough for counting rows; quoted commas are not split correctly). */
async function csv(path: string, who: Person): Promise<string[][]> {
  const res = await fetch(`${API}${path}`, { headers: { authorization: `Bearer ${await session(who)}` } });
  if (!res.ok) throw new Error(`GET ${path} -> ${res.status}: ${await res.text()}`);
  const text = (await res.text()).replace(/^﻿/, "").trim();
  return text.split("\r\n").map((line) => line.split(","));
}

async function session(who: Person): Promise<string> {
  const cached = tokens.get(who);
  if (cached) return cached;
  const account = people[who];
  const { nonce } = await api<{ nonce: string }>("GET", "/auth/nonce");
  const message = createSiweMessage({
    domain: new URL(WEB_ORIGIN).host,
    address: account.address,
    statement: "Sign in to the RWA tokenization platform.",
    uri: WEB_ORIGIN,
    version: "1",
    chainId: foundry.id,
    nonce,
  });
  const signature = await account.signMessage({ message });
  const { token } = await api<{ token: string }>("POST", "/auth/verify", undefined, { message, signature });
  tokens.set(who, token);
  return token;
}

// ------------------------------------------------------------------------------------------
// Chain helpers
// ------------------------------------------------------------------------------------------

async function send(
  who: Person,
  address: Address,
  abi: Abi,
  functionName: string,
  args: readonly unknown[],
  audit?: { action: string; entityType: string; entityId?: string; summary: string },
) {
  const account: HDAccount = people[who];
  const wallet = createWalletClient({ chain: foundry, transport, account });
  const { request } = await pub.simulateContract({ address, abi, functionName, args, account } as never);
  const hash: Hex = await wallet.writeContract(request as never);
  const receipt = await pub.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error(`${functionName} reverted`);
  if (audit) await api("POST", "/audit/onchain", who, { ...audit, txHash: hash });
  return receipt;
}

/** Taka in settlement-token units (6 decimals). */
const taka = (n: number) => parseUnits(n.toFixed(2), 6);
const shares = (n: number) => parseUnits(String(n), 18);
/** "12,34,567.89": South Asian digit grouping. */
const grouped = (n: number, minFraction = 0, maxFraction = minFraction) =>
  n.toLocaleString("en-IN", { minimumFractionDigits: minFraction, maximumFractionDigits: maxFraction });
const tk = (units: bigint | string) => `BDT ${grouped(Number(BigInt(units)) / 1e6, 2)}`;
const sharesText = (v: bigint | string) => grouped(Number(BigInt(v) / 10n ** 14n) / 10_000, 0, 4);

// ------------------------------------------------------------------------------------------
// Scenario data
// ------------------------------------------------------------------------------------------

const kyc: Record<string, Record<string, unknown>> = {
  farhana: {
    residency: "RESIDENT",
    fullName: "Farhana Rahman",
    fatherName: "Abdur Rahman",
    motherName: "Rokeya Begum",
    mobile: "01711-234567",
    occupation: "Professional",
    email: "farhana.rahman@example.com",
    dateOfBirth: "1986-03-14",
    addressLine: "House 12, Road 5, Dhanmondi, Dhaka 1205",
    permanentAddress: "Mia Bari, Charfasson, Bhola",
    division: "Dhaka",
    district: "Dhaka",
    country: "BD",
    documentType: "NATIONAL_ID",
    documentNumber: "1986261234567",
    tin: "1234-5678-9012",
    returnFiled: true,
    boAccount: "1201 9500 1234 5678",
    nominees: [{ name: "Ayaan Rahman", relationship: "Son", sharePct: 100 }],
    requestedTier: 2,
    sourceOfFunds: "EMPLOYMENT_INCOME",
  },
  tanvir: {
    residency: "RESIDENT",
    fullName: "Tanvir Hossain",
    fatherName: "Mozammel Hossain",
    motherName: "Shahnaz Parvin",
    mobile: "01819-456789",
    occupation: "Business",
    email: "tanvir.hossain@example.com",
    dateOfBirth: "1979-11-02",
    addressLine: "Flat 6B, 14 Agrabad C/A, Chattogram 4100",
    division: "Chattogram",
    district: "Chattogram",
    country: "BD",
    documentType: "NATIONAL_ID",
    documentNumber: "4612345678",
    tin: "234567890123",
    // No proof of submission of return yet: the higher rate applies until he shows it.
    returnFiled: false,
    nominees: [
      { name: "Shirin Akter", relationship: "Spouse", sharePct: 60 },
      { name: "Arif Hossain", relationship: "Son", sharePct: 40 },
    ],
    requestedTier: 1,
    sourceOfFunds: "BUSINESS_PROFITS",
  },
  lalbagh: {
    residency: "RESIDENT",
    fullName: "Lalbagh Staff Provident Fund",
    mobile: "01911-678901",
    email: "trustees@lalbagh-spf.example.com",
    dateOfBirth: "1998-07-01",
    addressLine: "Trust office, 22 Lalbagh Road, Dhaka 1211",
    division: "Dhaka",
    district: "Dhaka",
    country: "BD",
    documentType: "NATIONAL_ID",
    documentNumber: "19752612345678901",
    tin: "345678901234",
    returnFiled: true,
    boAccount: "1203680098765432",
    requestedTier: 3,
    sourceOfFunds: "INSTITUTIONAL_CAPITAL",
  },
  nusrat: {
    residency: "NRB",
    fullName: "Nusrat Jahan",
    fatherName: "Abul Kalam",
    motherName: "Nasima Akter",
    mobile: "+971 50 123 4567",
    occupation: "Expatriate worker",
    email: "nusrat.jahan@example.com",
    dateOfBirth: "1994-01-30",
    addressLine: "Apartment 1204, Al Nahda 2, Dubai",
    permanentAddress: "Village Chhayani, Begumganj, Noakhali",
    country: "AE",
    documentType: "PASSPORT",
    documentNumber: "A01234567",
    nominees: [{ name: "Nasima Akter", relationship: "Mother", sharePct: 100 }],
    requestedTier: 1,
    sourceOfFunds: "EMPLOYMENT_INCOME",
  },
  sadia: {
    residency: "RESIDENT",
    fullName: "Sadia Islam",
    fatherName: "Rafiqul Islam",
    motherName: "Jesmin Akter",
    mobile: "01511-223344",
    occupation: "Student",
    email: "sadia.islam@example.com",
    dateOfBirth: "2001-09-09",
    addressLine: "Mess 3, Shibbari More, Khulna",
    division: "Khulna",
    district: "Khulna",
    country: "BD",
    documentType: "NATIONAL_ID",
    documentNumber: "5512345678",
    requestedTier: 1,
    sourceOfFunds: "SAVINGS",
  },
  rahim: {
    residency: "RESIDENT",
    fullName: "Rahim Chowdhury",
    fatherName: "Abdul Karim Chowdhury",
    motherName: "Hasina Chowdhury",
    mobile: "01611-987654",
    occupation: "Service (government)",
    email: "rahim.chowdhury@example.gov.bd",
    dateOfBirth: "1972-05-17",
    addressLine: "House 27, Road 11, Gulshan 2, Dhaka 1212",
    division: "Dhaka",
    district: "Dhaka",
    country: "BD",
    documentType: "PASSPORT",
    documentNumber: "EB0472251",
    tin: "456789012345",
    returnFiled: true,
    pepDeclared: true,
    requestedTier: 2,
    sourceOfFunds: "EMPLOYMENT_INCOME",
  },
};

const doc = (name: string) => ({ name, sha256: keccak256(toHex(name)).slice(2) });

type Withholding = "dividend" | "profit" | "none";

const assets = [
  {
    key: "GLOT",
    profile: {
      name: "Gulshan Lakeview Office Tower",
      nameBn: "গুলশান লেকভিউ অফিস টাওয়ার",
      assetClass: 0,
      location: "Gulshan 2, Dhaka",
      locationBn: "গুলশান ২, ঢাকা",
      description:
        "A 16-storey Grade A office tower on Gulshan Avenue, let to 11 corporate tenants on 5 to 10 year leases. The SPV holds the land and building under an Ijarah structure; net rent is distributed to holders every month.",
      descriptionBn:
        "গুলশান অ্যাভিনিউয়ে ১৬ তলা গ্রেড-এ অফিস ভবন; ১১টি কর্পোরেট ভাড়াটিয়ার সঙ্গে ৫ থেকে ১০ বছরের ভাড়া চুক্তি আছে। জমি ও ভবন ইজারা কাঠামোয় একটি এসপিভির মালিকানায়; নিট ভাড়া প্রতি মাসে শেয়ারধারীদের মধ্যে বিতরণ করা হয়।",
      highlights: ["1,85,000 sq ft, 96% let", "RAJUK-approved plan, mutation complete", "Monthly rent distributions"],
      highlightsBn: ["১,৮৫,০০০ বর্গফুট, ৯৬% ভাড়া হয়েছে", "রাজউক অনুমোদিত নকশা, নামজারি সম্পন্ন", "প্রতি মাসে ভাড়া বিতরণ"],
      documents: [
        doc("Sale deed (dolil) 4512/2019, Gulshan sub-registry"),
        doc("Mutation khatian and DCR"),
        doc("RAJUK plan approval"),
        doc("SPV memorandum and articles"),
        doc("Valuation report December 2025"),
      ],
      targetYieldBps: 720,
      distributionFrequency: "Monthly",
      shariah: { structure: "IJARAH", board: "Independent Shariah Supervisory Board, Dhaka", certificateRef: "SSB/2025/041" },
      property: {
        division: "Dhaka",
        district: "Dhaka",
        upazila: "Gulshan",
        mouza: "Gulshan",
        khatian: "DP 2731, BS 1123",
        dag: "1182",
        landDecimals: 33,
        floorAreaSqft: 185_000,
        planAuthority: "RAJUK",
        planApprovalRef: "RAJUK/DC/2019/1234",
        mutationRef: "Namjari 2345/2020-21",
        landTaxPaidTo: "2026-27",
      },
    },
    symbol: "GLOT",
    jurisdiction: "BD",
    maxSupply: 12_000_000,
    nav: 100,
    assetValue: 1_200_000_000,
    rules: { minTier: 1, maxHolders: 500, lockupDays: 90, maxBalance: 0 },
    blocked: [] as number[],
    withholding: "dividend" as Withholding,
  },
  {
    key: "CSWC",
    profile: {
      name: "Chattogram SME Working-Capital Note 2027",
      nameBn: "চট্টগ্রাম এসএমই চলতি মূলধন নোট ২০২৭",
      assetClass: 1,
      location: "Agrabad, Chattogram",
      locationBn: "আগ্রাবাদ, চট্টগ্রাম",
      description:
        "Secured working-capital loans to 60 garment, leather and light-engineering exporters around Chattogram, held in a trust. 11% fixed profit, paid quarterly; matures in December 2027. Offered to professional and institutional investors only.",
      descriptionBn:
        "চট্টগ্রামের আশপাশে ৬০টি পোশাক, চামড়া ও হালকা প্রকৌশল রপ্তানিকারকের জামানতযুক্ত চলতি মূলধন ঋণ, একটি ট্রাস্টে রাখা। ১১% নির্দিষ্ট মুনাফা, প্রতি প্রান্তিকে পরিশোধ; মেয়াদ ডিসেম্বর ২০২৭। শুধু পেশাদার ও প্রাতিষ্ঠানিক বিনিয়োগকারীদের জন্য।",
      highlights: ["Secured on receivables and machinery", "11% fixed profit, quarterly", "Professional investors only"],
      highlightsBn: ["প্রাপ্য ও যন্ত্রপাতির জামানত", "১১% নির্দিষ্ট মুনাফা, প্রতি প্রান্তিকে", "শুধু পেশাদার বিনিয়োগকারী"],
      documents: [doc("Information memorandum"), doc("Loan tape December 2025"), doc("Trust deed")],
      targetYieldBps: 1100,
      distributionFrequency: "Quarterly",
    },
    symbol: "CSWC",
    jurisdiction: "BD",
    maxSupply: 500_000,
    nav: 1_000,
    assetValue: 500_000_000,
    rules: { minTier: 2, maxHolders: 150, lockupDays: 0, maxBalance: 0 },
    blocked: [840], // not offered to US persons
    withholding: "profit" as Withholding,
  },
  {
    key: "BGIF",
    profile: {
      name: "Bengal Green Infrastructure Fund",
      nameBn: "বেঙ্গল গ্রিন ইনফ্রাস্ট্রাকচার ফান্ড",
      assetClass: 2,
      location: "Motijheel, Dhaka",
      locationBn: "মতিঝিল, ঢাকা",
      description:
        "An open-ended fund holding stakes in operating solar parks in Mymensingh and Rangpur, a river-port terminal and rural fibre networks, structured as a Musharakah partnership. NAV is struck monthly; dividends are paid twice a year.",
      descriptionBn:
        "ময়মনসিংহ ও রংপুরে চালু সৌরবিদ্যুৎ পার্ক, একটি নদীবন্দর টার্মিনাল ও গ্রামীণ ফাইবার নেটওয়ার্কে অংশীদারিসহ একটি ওপেন-এন্ড ফান্ড, মুশারাকা কাঠামোয়। প্রতি মাসে এনএভি নির্ধারণ; বছরে দুইবার লভ্যাংশ।",
      highlights: ["9 operating assets in 5 districts", "Monthly NAV, semi-annual dividends", "Open to retail investors"],
      highlightsBn: ["৫ জেলায় ৯টি চালু প্রকল্প", "মাসিক এনএভি, ষাণ্মাসিক লভ্যাংশ", "খুচরা বিনিয়োগকারীদের জন্য উন্মুক্ত"],
      documents: [doc("Fund prospectus"), doc("Trust deed and Musharakah agreement"), doc("Annual report 2025")],
      targetYieldBps: 700,
      distributionFrequency: "Semi-annual",
      shariah: { structure: "MUSHARAKAH", board: "Independent Shariah Supervisory Board, Dhaka", certificateRef: "SSB/2025/057" },
    },
    symbol: "BGIF",
    jurisdiction: "BD",
    maxSupply: 25_000_000,
    nav: 10,
    assetValue: 250_000_000,
    rules: { minTier: 1, maxHolders: 0, lockupDays: 0, maxBalance: 0 },
    blocked: [] as number[],
    withholding: "dividend" as Withholding,
  },
];

const tokenOf: Record<string, Address> = {};
const presetRates = (id: Withholding) => WITHHOLDING_PRESETS.find((p) => p.id === id)!.rates;
const percentages = (rates: readonly number[]) => rates.map((r) => `${r / 100}%`).join(" / ");

// ------------------------------------------------------------------------------------------
// Scenario steps
// ------------------------------------------------------------------------------------------

async function onboard() {
  await at(0, "Investors onboard; the compliance officer reviews KYC and sets tax categories");
  for (const name of ["farhana", "tanvir", "lalbagh", "nusrat", "sadia", "rahim"] as Person[]) {
    const app = await api<{ id: string; screening: { recommendation: string } }>(
      "POST",
      "/kyc/applications",
      name,
      kyc[name],
    );
    console.log(`  ${kyc[name]!.fullName}: submitted, screening ${app.screening.recommendation}`);
  }
  const queue = await api<{ id: string; fullName: string; suggestedTaxCategory: number }[]>(
    "GET",
    "/compliance/applications?status=SUBMITTED",
    "officer",
  );
  const byName = new Map(queue.map((a) => [a.fullName, a]));
  // Nusrat Jahan is approved for the 30-day minimum, so her KYC shows as due for renewal today.
  // Each approval takes the suggested tax category: 1 (Farhana), 2 (Tanvir), 3 (the fund), 5 (Nusrat).
  for (const [fullName, tier, validityDays, category] of [
    ["Farhana Rahman", 2, 365, 1],
    ["Tanvir Hossain", 1, 365, 2],
    ["Lalbagh Staff Provident Fund", 3, 730, 3],
    ["Nusrat Jahan", 1, 30, 5],
  ] as const) {
    const app = byName.get(fullName)!;
    if (app.suggestedTaxCategory !== category) {
      throw new Error(`${fullName}: expected suggested tax category ${category}, got ${app.suggestedTaxCategory}`);
    }
    await api("POST", `/compliance/applications/${app.id}/approve`, "officer", { tier, validityDays });
    console.log(`  approved ${fullName} (tier ${tier}, ${validityDays} days, tax category ${category})`);
  }
  await api("POST", `/compliance/applications/${byName.get("Sadia Islam")!.id}/reject`, "officer", {
    reason: "The NID copy is unreadable and the present address (a student mess) could not be verified",
  });
  console.log("  rejected Sadia Islam; Rahim Chowdhury (declared PEP) left in the review queue");
}

async function fundWallets() {
  await at(1, "Taka settlement balances for treasury and investors");
  const mint = (to: Address, amount: number) =>
    send("admin", d.settlementToken, mockStablecoinAbi, "mint", [to, taka(amount)]);
  await mint(people.treasury.address, 5_000_000_000);
  await mint(people.farhana.address, 12_000_000);
  await mint(people.tanvir.address, 6_000_000);
  await mint(people.lalbagh.address, 400_000_000);
  await mint(people.nusrat.address, 2_000_000);
  await send("treasury", d.settlementToken, mockStablecoinAbi, "approve", [d.issuanceDesk, maxUint256]);
}

async function taxDefaults() {
  await at(2, "The admin sets tax deducted at source for new assets");
  const collector = (await pub.readContract({
    address: d.assetFactory,
    abi: assetFactoryAbi,
    functionName: "defaultTaxCollector",
  })) as Address;
  const rates = presetRates("dividend");
  await send("admin", d.assetFactory, assetFactoryAbi, "setTaxDefaults", [collector, rates], {
    action: "TAX_DEFAULTS_UPDATED",
    entityType: "FACTORY",
    summary: `New assets withhold the dividend rates (${rates.join(", ")} bps) and pay the tax to ${collector}`,
  });
  console.log(`  dividend rates ${percentages(rates)}, tax collection account ${collector}`);
}

async function listAssets() {
  await at(2, "The asset manager tokenizes three assets");
  for (const a of assets) {
    const profile = await api<{ metadataURI: string; documentHash: Hex }>(
      "POST",
      "/assets/profiles",
      "manager",
      a.profile,
    );
    const receipt = await send(
      "manager",
      d.assetFactory,
      assetFactoryAbi,
      "createAsset",
      [
        {
          name: a.profile.name,
          symbol: a.symbol,
          assetClass: a.profile.assetClass,
          jurisdiction: a.jurisdiction,
          metadataURI: profile.metadataURI,
          documentHash: profile.documentHash,
          maxSupply: shares(a.maxSupply),
          navPerShare: taka(a.nav),
          assetValue: taka(a.assetValue),
          valuationReportHash: keccak256(toHex(`${a.symbol} initial valuation`)),
          rules: {
            minTier: a.rules.minTier,
            maxHolders: a.rules.maxHolders,
            lockupUntil: BigInt(a.rules.lockupDays ? start + (2 + a.rules.lockupDays) * DAY : 0),
            maxBalance: shares(a.rules.maxBalance),
          },
          blockedCountries: a.blocked,
        },
      ],
      { action: "ASSET_CREATED", entityType: "ASSET", entityId: a.symbol, summary: `Tokenized ${a.profile.name}` },
    );
    for (const log of receipt.logs) {
      try {
        const ev = decodeEventLog({ abi: assetFactoryAbi, data: log.data, topics: log.topics });
        if (ev.eventName === "AssetCreated") tokenOf[a.key] = ev.args.token;
      } catch {
        // not a factory event
      }
    }
    const token = tokenOf[a.key]!;
    // New assets start with the factory's dividend rates; the note pays profit, which has its own rates.
    if (a.withholding !== "dividend") {
      const rates = presetRates(a.withholding);
      await send("admin", token, assetTokenAbi, "setWithholdingRates", [rates], {
        action: "WITHHOLDING_RATES_UPDATED",
        entityType: "ASSET",
        entityId: a.symbol,
        summary: `${a.symbol} withholds the ${a.withholding} rates (${rates.join(", ")} bps)`,
      });
    }
    await send("treasury", d.settlementToken, mockStablecoinAbi, "approve", [token, maxUint256]);
    const notes = [`${a.withholding} withholding`, a.profile.shariah ? `Shariah: ${a.profile.shariah.structure}` : null];
    console.log(`  ${a.symbol} -> ${token} (${notes.filter(Boolean).join(", ")})`);
  }
}

async function subscribe(who: Person, key: string, amount: number) {
  await send(who, d.settlementToken, mockStablecoinAbi, "approve", [d.issuanceDesk, taka(amount)]);
  const receipt = await send(
    who,
    d.issuanceDesk,
    issuanceDeskAbi,
    "requestSubscription",
    [tokenOf[key]!, taka(amount), 0n],
    {
      action: "SUBSCRIPTION_REQUESTED",
      entityType: "ASSET",
      entityId: key,
      summary: `Requested ${key} for BDT ${grouped(amount)}`,
    },
  );
  return requestId(receipt.logs);
}

function requestId(logs: readonly { data: Hex; topics: readonly Hex[] }[]): bigint {
  for (const log of logs) {
    try {
      const ev = decodeEventLog({ abi: issuanceDeskAbi, data: log.data, topics: log.topics as [Hex, ...Hex[]] });
      if (ev.eventName === "RequestCreated") return ev.args.id;
    } catch {
      // other contract
    }
  }
  throw new Error("RequestCreated not found");
}

async function approve(id: bigint, note: string) {
  await send("officer", d.issuanceDesk, issuanceDeskAbi, "approve", [id], {
    action: "REQUEST_APPROVED",
    entityType: "DESK_REQUEST",
    entityId: id.toString(),
    summary: `Approved request #${id}: ${note}`,
  });
}

async function reject(id: bigint, reason: string) {
  await send("officer", d.issuanceDesk, issuanceDeskAbi, "reject", [id, reason], {
    action: "REQUEST_REJECTED",
    entityType: "DESK_REQUEST",
    entityId: id.toString(),
    summary: `Rejected request #${id}: ${reason}`,
  });
}

async function primaryIssuance() {
  await at(3, "Subscription window: investors subscribe, the officer approves");
  const plan: [Person, string, number][] = [
    ["farhana", "GLOT", 3_000_000],
    ["farhana", "BGIF", 1_200_000],
    ["tanvir", "GLOT", 2_500_000],
    ["tanvir", "BGIF", 1_500_000],
    ["lalbagh", "CSWC", 200_000_000],
    ["lalbagh", "GLOT", 120_000_000],
    ["lalbagh", "BGIF", 60_000_000],
    ["nusrat", "GLOT", 500_000],
    ["nusrat", "BGIF", 400_000],
    ["farhana", "CSWC", 1_000_000],
  ];
  for (const [who, key, amount] of plan) {
    const id = await subscribe(who, key, amount);
    await approve(id, `${kyc[who]!.fullName} ${key} BDT ${grouped(amount)}`);
  }
  // A retail investor asks for the professional-only note; the rules would block the issue, so it is rejected.
  const blocked = await subscribe("tanvir", "CSWC", 1_000_000);
  await reject(blocked, "The note is offered to professional and institutional investors only");

  // Placement allocation: proposed by the asset manager, approved by a second person.
  const receipt = await send(
    "manager",
    d.issuanceDesk,
    issuanceDeskAbi,
    "proposeAllocation",
    [tokenOf.CSWC!, people.lalbagh.address, shares(5_000)],
    {
      action: "ALLOCATION_PROPOSED",
      entityType: "ASSET",
      entityId: "CSWC",
      summary: "Proposed 5,000 CSWC placement to Lalbagh Staff Provident Fund",
    },
  );
  await approve(requestId(receipt.logs), "placement allocation 5,000 CSWC");
}

const navPlan: Record<string, Record<number, number>> = {
  GLOT: { 3: 101.2, 6: 102.5, 9: 103.1 },
  CSWC: { 3: 1001.8, 6: 999.4, 9: 1002.6 },
  BGIF: { 1: 10.12, 2: 10.05, 3: 10.23, 4: 10.36, 5: 10.28, 6: 10.46, 7: 10.57, 8: 10.48, 9: 10.7, 10: 10.79 },
};

async function revalue(key: string, nav: number, month: number) {
  const a = assets.find((x) => x.key === key)!;
  const value = Math.round((a.assetValue * nav) / a.nav);
  await send(
    "valuer",
    tokenOf[key]!,
    assetTokenAbi,
    "updateValuation",
    [taka(nav), taka(value), keccak256(toHex(`${key} valuation month ${month}`))],
    { action: "VALUATION_UPDATED", entityType: "ASSET", entityId: key, summary: `${key} NAV set to BDT ${nav.toFixed(2)}` },
  );
}

async function distribute(key: string, yieldBps: number, label: string) {
  const token = tokenOf[key]!;
  const supply = (await pub.readContract({ address: token, abi: assetTokenAbi, functionName: "totalSupply" })) as bigint;
  const nav = (await pub.readContract({ address: token, abi: assetTokenAbi, functionName: "navPerShare" })) as bigint;
  const amount = (supply * nav * BigInt(yieldBps)) / 10n ** 18n / 10_000n;
  await send(
    "treasury",
    token,
    assetTokenAbi,
    "depositIncome",
    [amount, keccak256(toHex(`${key} ${label}`))],
    { action: "INCOME_DEPOSITED", entityType: "ASSET", entityId: key, summary: `${key} ${label}: ${tk(amount)}` },
  );
}

async function claim(who: Person, key: string) {
  const token = tokenOf[key]!;
  const [gross, tax] = (await pub.readContract({
    address: token,
    abi: assetTokenAbi,
    functionName: "previewClaim",
    args: [people[who].address],
  })) as readonly [bigint, bigint, bigint];
  if (gross === 0n) return;
  await send(who, token, assetTokenAbi, "claimIncome", [], {
    action: "INCOME_CLAIMED",
    entityType: "ASSET",
    entityId: key,
    summary: `Claimed ${tk(gross)} from ${key}, ${tk(tax)} tax deducted at source`,
  });
}

async function operateYear() {
  for (let month = 1; month <= 10; month++) {
    await at(3 + month * 30, `Month ${month}`);
    for (const key of ["GLOT", "CSWC", "BGIF"]) {
      const nav = navPlan[key]![month];
      if (nav) await revalue(key, nav, month);
    }
    await distribute("GLOT", 60, `net rent month ${month}`);
    if (month % 3 === 0) await distribute("CSWC", 275, `profit Q${month / 3}`);
    if (month === 6) await distribute("BGIF", 350, "interim dividend");

    await claim("farhana", "GLOT");
    if (month % 3 === 0) {
      await claim("lalbagh", "GLOT");
      await claim("lalbagh", "CSWC");
      await claim("farhana", "CSWC");
    }
    if (month === 7) {
      await claim("tanvir", "GLOT");
      await claim("lalbagh", "BGIF");
      await claim("nusrat", "GLOT");
    }

    if (month === 4) {
      // The GLOT lock-up has ended: secondary transfers between verified investors.
      await send("farhana", tokenOf.GLOT!, assetTokenAbi, "transfer", [people.nusrat.address, shares(1_500)], {
        action: "SHARES_TRANSFERRED",
        entityType: "ASSET",
        entityId: "GLOT",
        summary: "Transferred 1,500 GLOT to Nusrat Jahan",
      });
      await send("lalbagh", tokenOf.CSWC!, assetTokenAbi, "transfer", [people.farhana.address, shares(400)], {
        action: "SHARES_TRANSFERRED",
        entityType: "ASSET",
        entityId: "CSWC",
        summary: "Transferred 400 CSWC to Farhana Rahman",
      });
    }
    if (month === 5) {
      await send("officer", tokenOf.GLOT!, assetTokenAbi, "setFrozen", [people.nusrat.address, true], {
        action: "WALLET_FROZEN",
        entityType: "WALLET",
        entityId: people.nusrat.address,
        summary: "Froze Nusrat Jahan on GLOT pending a source-of-funds query on a remittance",
      });
    }
    if (month === 6) {
      await send("officer", tokenOf.GLOT!, assetTokenAbi, "setFrozen", [people.nusrat.address, false], {
        action: "WALLET_UNFROZEN",
        entityType: "WALLET",
        entityId: people.nusrat.address,
        summary: "Unfroze Nusrat Jahan after the exchange house remittance advice was received",
      });
    }
    if (month === 7) {
      const receipt = await send(
        "tanvir",
        d.issuanceDesk,
        issuanceDeskAbi,
        "requestRedemption",
        [tokenOf.BGIF!, shares(12_000), 0n],
        { action: "REDEMPTION_REQUESTED", entityType: "ASSET", entityId: "BGIF", summary: "Requested redemption of 12,000 BGIF" },
      );
      await approve(requestId(receipt.logs), "Tanvir Hossain redeems 12,000 BGIF at NAV");
    }
    if (month === 9) {
      const receipt = await send(
        "nusrat",
        d.issuanceDesk,
        issuanceDeskAbi,
        "requestRedemption",
        [tokenOf.GLOT!, shares(800), 0n],
        { action: "REDEMPTION_REQUESTED", entityType: "ASSET", entityId: "GLOT", summary: "Requested redemption of 800 GLOT" },
      );
      await reject(requestId(receipt.logs), "Property redemptions are processed in the quarterly window only");
    }
    if (month === 10) {
      // Tanvir files his return and shows the proof of submission (PSR): the lower rate applies from now on.
      await api("POST", `/compliance/investors/${people.tanvir.address}/tax-category`, "officer", {
        taxCategory: 1,
        reason: "Proof of submission of return for income year 2025-26 received",
      });
      console.log("  Tanvir Hossain moved to tax category 1 after showing his PSR");
    }
  }
}

async function openItems() {
  await at(330 - 2, "Open items for the review queues");
  const amount = 300_000;
  await send("nusrat", d.settlementToken, mockStablecoinAbi, "approve", [d.issuanceDesk, taka(amount)]);
  await send("nusrat", d.issuanceDesk, issuanceDeskAbi, "requestSubscription", [tokenOf.BGIF!, taka(amount), 0n], {
    action: "SUBSCRIPTION_REQUESTED",
    entityType: "ASSET",
    entityId: "BGIF",
    summary: `Requested BGIF for BDT ${grouped(amount)}`,
  });
  await send("farhana", d.issuanceDesk, issuanceDeskAbi, "requestRedemption", [tokenOf.BGIF!, shares(5_000), 0n], {
    action: "REDEMPTION_REQUESTED",
    entityType: "ASSET",
    entityId: "BGIF",
    summary: "Requested redemption of 5,000 BGIF",
  });
  await revalue("GLOT", 104.8, 11);
  await revalue("BGIF", 10.88, 11);
  await distribute("GLOT", 60, "net rent month 11");
  // Claimed after his category change, so the tax is deducted at the lower rate.
  await claim("tanvir", "GLOT");
  await claim("farhana", "GLOT");
  // Bring the chain clock back to the present.
  await at(330, "Chain clock caught up with today");
  await testClient.mine({ blocks: 1 });
}

type Certificate = {
  fiscalYear: string;
  investor: { name: string | null; tin: string | null; taxCategory: number };
  assets: { symbol: string; payments: { rateBps: number }[] }[];
  totals: { gross: string; tax: string; net: string; payments: number };
};

/** Reads back the back-office views and checks the tax figures against the withholding rates. */
async function checkBackOffice() {
  console.log("\nBack office: investor register, statements, tax certificates and reports");
  await waitForIndexer();
  const register = await api<{ fullName: string; kycStatus: string; daysToExpiry: number; taxCategory: number }[]>(
    "GET",
    "/compliance/investors",
    "officer",
  );
  for (const r of register) {
    console.log(
      `  ${r.fullName}: KYC ${r.kycStatus.toLowerCase()}, ${r.daysToExpiry} days left, tax category ${r.taxCategory}`,
    );
  }
  if (!register.some((r) => r.kycStatus === "EXPIRING")) throw new Error("Expected one investor due for KYC renewal");
  const category = (name: string) => register.find((r) => r.fullName === name)?.taxCategory;
  const expected: [string, number][] = [
    ["Farhana Rahman", 1],
    ["Tanvir Hossain", 1],
    ["Lalbagh Staff Provident Fund", 3],
    ["Nusrat Jahan", 5],
  ];
  for (const [name, id] of expected) {
    if (category(name) !== id) throw new Error(`${name}: expected tax category ${id}, register shows ${category(name)}`);
  }

  const todayUnix = Math.max(clock, now);
  const today = dhakaDate(todayUnix);
  const fy = fiscalYearOf(new Date(todayUnix * 1000));
  const fyStart = `${fy.slice(0, 4)}-07-01`;
  const statement = await api<{
    positions: { symbol: string; closingShares: string; incomeReceived: string; taxWithheld: string }[];
  }>("GET", `/statements?from=${fyStart}&to=${today}`, "farhana");
  for (const p of statement.positions) {
    console.log(
      `  Farhana Rahman ${p.symbol}: ${sharesText(p.closingShares)} held, received ${tk(p.incomeReceived)}, tax ${tk(p.taxWithheld)}`,
    );
  }

  // Tanvir's GLOT income this year is taxed at 22.5% (category 2) before his PSR and at 15% after it.
  const tanvir = await api<Certificate>("GET", `/statements/tax-certificate?fy=${fy}`, "tanvir");
  const rates = [...new Set(tanvir.assets.flatMap((a) => a.payments.map((p) => p.rateBps)))].sort((x, y) => y - x);
  console.log(
    `  Tanvir Hossain FY ${fy} certificate: gross ${tk(tanvir.totals.gross)}, tax ${tk(tanvir.totals.tax)}, rates ${percentages(rates)}`,
  );
  if (!rates.includes(2250) || !rates.includes(1500)) throw new Error("Expected Tanvir's income taxed at 22.5% and then 15%");

  const fund = await api<Certificate>(
    "GET",
    `/statements/tax-certificate?fy=${fy}&wallet=${people.lalbagh.address}`,
    "officer",
  );
  console.log(
    `  Lalbagh Staff Provident Fund FY ${fy}: tax ${tk(fund.totals.tax)} on ${fund.totals.payments} payments, e-TIN ${fund.investor.tin}`,
  );
  const cswc = fund.assets.find((a) => a.symbol === "CSWC");
  if (!cswc?.payments.length || cswc.payments.some((p) => p.rateBps !== 2000)) {
    throw new Error("Expected CSWC profit taxed at 20% for a resident entity");
  }
  if (BigInt(fund.totals.gross) - BigInt(fund.totals.tax) !== BigInt(fund.totals.net)) {
    throw new Error("Certificate totals do not add up");
  }

  const since = `${Number(fy.slice(0, 4)) - 1}-07-01`;
  const withholding = await csv(`/reports/withholding?from=${since}&to=${today}`, "officer");
  console.log(`  Withholding register since ${since}: ${withholding.length - 1} income payments`);
  const capTable = await csv(`/reports/cap-table?token=${tokenOf.GLOT}`, "officer");
  console.log(`  GLOT cap table export: ${capTable.length - 1} holders`);
}

/** The seed mines blocks faster than the indexer polls: wait until it has reached the chain head. */
async function waitForIndexer(timeoutMs = 120_000) {
  const head = await pub.getBlockNumber();
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const status = (await fetch(`${INDEXER}/status`)
      .then((r) => r.json())
      .catch(() => null)) as Record<string, { block?: { number: number } }> | null;
    const indexed = Math.min(...Object.values(status ?? {}).map((c) => c.block?.number ?? 0));
    if (status && BigInt(indexed) >= head) return;
    if (Date.now() > deadline) throw new Error(`Indexer at ${INDEXER} did not reach block ${head}`);
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

async function main() {
  const count = (await pub.readContract({
    address: d.assetFactory,
    abi: assetFactoryAbi,
    functionName: "assetCount",
  })) as bigint;
  if (count > 0n) {
    console.log("Assets already exist on this chain. Restart `pnpm chain` and redeploy for a clean seed.");
    return;
  }
  const health = await fetch(`${API}/health`).catch(() => null);
  if (!health?.ok) throw new Error(`API is not reachable at ${API}. Start it with pnpm dev.`);

  await onboard();
  await fundWallets();
  await taxDefaults();
  await listAssets();
  await primaryIssuance();
  await operateYear();
  await openItems();

  await checkBackOffice();

  const verify = await api<{ valid: boolean; checked: number }>("GET", "/audit/verify", "officer");
  console.log(`\nDone. Audit chain valid=${verify.valid} entries=${verify.checked}. Chain time ${new Date(clock * 1000).toISOString()}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
