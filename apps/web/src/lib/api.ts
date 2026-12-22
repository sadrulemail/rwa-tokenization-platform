import type { AppRole, Residency } from "@rwa/contracts";

import { API_URL } from "./env";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export async function apiFetch<T>(
  path: string,
  options: { token?: string | null; method?: string; body?: unknown } = {},
): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers["content-type"] = "application/json";
  if (options.token) headers.authorization = `Bearer ${options.token}`;
  const res = await fetch(`${API_URL}${path}`, {
    method: options.method ?? "GET",
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    cache: "no-store",
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : undefined;
  if (!res.ok) {
    const message = Array.isArray(data?.message) ? data.message.join("; ") : (data?.message ?? res.statusText);
    throw new ApiError(message, res.status);
  }
  return data as T;
}

// ---- API response types (amounts are decimal strings) ------------------------------------

export type SessionUser = { wallet: string; role: AppRole };

export type KycStatus = {
  applicationId: string;
  status: "SUBMITTED" | "APPROVED" | "REJECTED" | "REVOKED" | "EXPIRED";
  submittedAt: string;
  requestedTier: number;
  approvedTier: number | null;
  expiresAt: string | null;
  decisionReason: string | null;
  txHash: string | null;
};

export type Me = SessionUser & { kyc: KycStatus | null };

export type Asset = {
  token: `0x${string}`;
  assetId: string;
  compliance: `0x${string}`;
  name: string;
  symbol: string;
  assetClass: number;
  jurisdiction: string;
  metadataUri: string;
  documentHash: string;
  custodian: string;
  status: number;
  paused: boolean;
  maxSupply: string;
  totalSupply: string;
  holderCount: number;
  navPerShare: string;
  assetValue: string;
  valuationAt: string;
  valuationReportHash: string;
  incomeDeposited: string;
  incomeClaimed: string;
  distributionCount: number;
  createdAt: string;
  createdTx: string;
  marketValue: string;
  profileId: string | null;
  location: string | null;
  description: string | null;
  highlights: string[] | null;
  documents: { name: string; sha256: string }[] | null;
  targetYieldBps: number | null;
  distributionFrequency: string | null;
  minTier: number | null;
  maxHolders: string | null;
  lockupUntil: string | null;
  maxBalance: string | null;
  blockedCountries: number[] | null;
  initialNavPerShare: string | null;
  taxWithheld: string;
  nameBn: string | null;
  locationBn: string | null;
  descriptionBn: string | null;
  highlightsBn: string[] | null;
  shariah: ShariahDetails | null;
  property: PropertyRecord | null;
  /** Bond or note terms; "0" maturity for perpetual assets. */
  maturityDate: string;
  couponBps: number;
  couponMonths: number;
  parValue: string;
  principalRepaid: string;
  /** Chainlink-compatible NAV feed; the valuation policy ("0" = not enforced). */
  navFeed: string | null;
  maxValuationAge: string;
  maxNavChangeBps: number;
  redemptionClosed: boolean;
  redemptionFeeBps: number;
  redemptionNotice: string;
  redemptionFees: string;
  /** Latest attested reserves; null until the trustee attests. */
  reserves: string | null;
  reservesAsOf: string | null;
  reserveAttestations: number;
  reserveMaxAge: string;
  reserveMinCoverageBps: number;
  coverageBps: number | null;
  marketHalted: boolean;
  marketBandBps: number;
  lastTradePrice: string | null;
  lastTradeAt: string | null;
  tradeCount: number;
  tradeVolume: string;
};

export type ReserveAttestation = {
  round: string;
  reserves: string;
  asOf: string;
  reportHash: string;
  attestor: string;
  liabilities: string;
  coverageBps: number | null;
  timestamp: string;
  txHash: string;
};

export type BookOrder = {
  id: string;
  side: 0 | 1;
  maker: string;
  shares: string;
  filled: string;
  remaining: string;
  price: string;
  expiresAt: string;
  createdAt: string;
};

export type Trade = {
  orderId: string;
  seller: string;
  buyer: string;
  shares: string;
  price: string;
  value: string;
  fee: string;
  timestamp: string;
  txHash: string;
};

export type PayoutStatus = {
  payingAgent: string;
  intervalSeconds: number;
  lastRun: {
    startedAt: string;
    finishedAt: string;
    error: string | null;
    assets: { token: string; symbol: string; accounts: number; gross: string; txHashes: string[] }[];
  } | null;
  assets: { token: `0x${string}`; symbol: string; enabled: boolean; accountsDue: number; due: string }[];
};

export type ShariahDetails = { structure: string; board: string; certificateRef: string | null };

/** Land and building record of a property in Bangladesh. */
export type PropertyRecord = {
  division: string;
  district: string;
  upazila: string;
  mouza: string | null;
  khatian: string | null;
  dag: string | null;
  landDecimals: number | null;
  floorAreaSqft: number | null;
  planAuthority: string | null;
  planApprovalRef: string | null;
  mutationRef: string | null;
  landTaxPaidTo: string | null;
};

export type Summary = {
  assets: number;
  marketValue: string;
  assetValue: string;
  incomeDistributed: string;
  holderPositions: number;
  investors: number;
  pendingRequests: number;
  transfers: number;
  openOrders: number;
  trades: number;
};

export type Valuation = {
  navPerShare: string;
  assetValue: string;
  reportHash: string;
  timestamp: string;
  txHash: string;
};

export type Distribution = {
  distributionId: string;
  amount: string;
  totalSupply: string;
  statementHash: string;
  timestamp: string;
  txHash: string;
};

export type ShareTransfer = {
  id: string;
  fromAccount: string;
  toAccount: string;
  amount: string;
  kind: "MINT" | "BURN" | "TRANSFER";
  timestamp: string;
  txHash: string;
};

export type Holder = {
  account: string;
  balance: string;
  locked: string;
  frozen: boolean;
  /** Shares held back by the transfer agent (lien, court order); they still earn income. */
  frozenTokens: string;
  incomeClaimed: string;
  taxWithheld: string;
  firstAcquiredAt: string | null;
  country: number | null;
  tier: number | null;
  expiresAt: string | null;
  registered: boolean | null;
};

export type Activity = {
  id: string;
  timestamp: string;
  blockNumber: string;
  txHash: string;
  sender: string;
  contract: string;
  event: string;
  token: string | null;
  account: string | null;
  data: Record<string, string | number | boolean | Record<string, string>>;
  symbol: string | null;
  assetName: string | null;
};

export type DeskRequest = {
  id: string;
  kind: 0 | 1 | 2;
  status: 0 | 1 | 2 | 3;
  token: `0x${string}`;
  account: string;
  requestedBy: string;
  amount: string;
  minimumOut: string;
  settled: string | null;
  /** Exit fee withheld from a redemption payout. */
  fee: string | null;
  reason: string | null;
  decidedBy: string | null;
  createdAt: string;
  decidedAt: string | null;
  createdTx: string;
  decidedTx: string | null;
  assetName: string;
  symbol: string;
  navPerShare: string;
};

export type Portfolio = {
  holdings: {
    token: `0x${string}`;
    name: string;
    symbol: string;
    assetClass: number;
    balance: string;
    locked: string;
    frozen: boolean;
    frozenTokens: string;
    incomeClaimed: string;
    taxWithheld: string;
    navPerShare: string;
    valuationAt: string;
    maturityDate: string;
    parValue: string;
    value: string;
    firstAcquiredAt: string | null;
  }[];
  identity: { registered: boolean; country: number; tier: number; taxCategory: number; expiresAt: string } | null;
  /** `amount` is the gross income; `tax` the part deducted at source. */
  claims: {
    token: string;
    symbol: string;
    amount: string;
    tax: string;
    /** Paid to the wallet by the paying agent rather than claimed by the investor. */
    automatic: boolean;
    timestamp: string;
    txHash: string;
  }[];
  orders: {
    id: string;
    side: 0 | 1;
    status: number;
    token: `0x${string}`;
    symbol: string;
    shares: string;
    filled: string;
    price: string;
    expiresAt: string;
    createdAt: string;
  }[];
  trades: (Trade & { token: `0x${string}`; symbol: string; direction: "BUY" | "SELL" })[];
};

export type ScreeningCheck = { name: string; result: "CLEAR" | "REVIEW" | "FAIL"; detail: string };

export type KycApplication = {
  id: string;
  wallet: string;
  status: "SUBMITTED" | "APPROVED" | "REJECTED" | "REVOKED";
  fullName: string;
  email: string;
  dateOfBirth: string | null;
  addressLine: string | null;
  documentType: string;
  documentNumber: string;
  country: { alpha2: string; numeric: number; name?: string };
  residency: Residency;
  fatherName: string | null;
  motherName: string | null;
  mobile: string | null;
  occupation: string | null;
  permanentAddress: string | null;
  division: string | null;
  divisionBn: string | null;
  district: string | null;
  tin: string | null;
  returnFiled: boolean;
  boAccount: string | null;
  nominees: { name: string; relationship: string; sharePct: number }[];
  pepDeclared: boolean;
  taxCategory: number | null;
  suggestedTaxCategory: number;
  requestedTier: number;
  approvedTier: number | null;
  sourceOfFunds: string;
  screening: {
    provider: string;
    checkedAt: string;
    riskScore: number;
    riskLevel: "LOW" | "MEDIUM" | "HIGH";
    recommendation: "APPROVE" | "REVIEW" | "REJECT";
    checks: ScreeningCheck[];
  };
  riskLevel: "LOW" | "MEDIUM" | "HIGH";
  submittedAt: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  decisionReason: string | null;
  txHash: string | null;
  expiresAt: string | null;
};

export type AuditEntry = {
  id: string;
  occurredAt: string;
  actorWallet: string | null;
  actorRole: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  summary: string;
  details: Record<string, unknown>;
  txHash: string | null;
  prevHash: string;
  hash: string;
};

export type AuditVerification = { valid: boolean; checked: number; brokenAt: string | null; head: string };

export type MonthlyFlow = { month: string; subscriptions: string; redemptions: string; income: string };

export type Dashboard = {
  asOf: number;
  summary: Summary;
  pendingKyc: number;
  audit: AuditVerification;
  recent: Activity[];
  flows: MonthlyFlow[];
  queues: { oldestRequestAt: string | null; oldestKycAt: string | null };
  kyc: { expiringSoon: number; expired: number; noticeDays: number };
};

export type KycStanding = "ACTIVE" | "EXPIRING" | "EXPIRED" | "REVOKED";

export type RegisterEntry = {
  wallet: string;
  fullName: string | null;
  email: string | null;
  country: { numeric: number; alpha2: string | null; name: string | null };
  residency: Residency | null;
  district: string | null;
  mobile: string | null;
  hasTin: boolean;
  taxCategory: number;
  tier: number;
  kycStatus: KycStanding;
  expiresAt: string;
  daysToExpiry: number;
  registeredAt: string;
  positions: number;
  value: string;
  incomeClaimed: string;
  taxWithheld: string;
  applicationId: string | null;
  approvedBy: string | null;
};

export type StatementLineType =
  | "SUBSCRIPTION"
  | "ALLOCATION"
  | "ISSUANCE"
  | "REDEMPTION"
  | "MATURITY"
  | "MARKET_BUY"
  | "MARKET_SELL"
  | "TRANSFER_IN"
  | "TRANSFER_OUT"
  | "INCOME_EARNED"
  | "INCOME_RECEIVED";

export type StatementPosition = {
  token: `0x${string}`;
  name: string;
  symbol: string;
  assetClass: number;
  openingShares: string;
  subscribed: string;
  redeemed: string;
  transferredIn: string;
  transferredOut: string;
  closingShares: string;
  openingNav: string;
  closingNav: string;
  openingValue: string;
  closingValue: string;
  incomeEarned: string;
  incomeReceived: string;
  taxWithheld: string;
  cashInvested: string;
  cashReturned: string;
};

export type Statement = {
  wallet: string;
  from: number;
  to: number;
  positions: StatementPosition[];
  totals: Record<
    "openingValue" | "closingValue" | "incomeEarned" | "incomeReceived" | "taxWithheld" | "cashInvested" | "cashReturned",
    string
  >;
  lines: {
    timestamp: number;
    token: string;
    symbol: string;
    type: StatementLineType;
    shares: string;
    cash: string;
    income: string;
    /** Tax deducted at source from income received; `cash` is net of it. */
    tax: string;
    counterparty: string | null;
    txHash: string;
  }[];
};

/** Certificate of tax deducted at source for one income year (July to June). */
export type TaxCertificate = {
  fiscalYear: string;
  from: number;
  to: number;
  issuedOn: string;
  payer: { name: string; tin: string | null };
  investor: {
    wallet: string;
    name: string | null;
    tin: string | null;
    residency: Residency | null;
    /** English country name; `countryCode` is its ISO alpha-2 code. */
    country: string | null;
    countryCode: string | null;
    address: string | null;
    taxCategory: number;
    taxCategoryLabel: string;
  };
  assets: {
    token: string;
    name: string;
    symbol: string;
    assetClass: number;
    gross: string;
    tax: string;
    net: string;
    payments: { timestamp: number; gross: string; tax: string; net: string; rateBps: number; txHash: string }[];
  }[];
  totals: { gross: string; tax: string; net: string; payments: number };
};

/** One row of the withholding register (staff). */
export type WithholdingRow = {
  timestamp: string;
  symbol: string;
  account: string;
  amount: string;
  tax: string;
  taxCategory: number;
  txHash: string;
};

/**
 * Downloads a file from an authenticated API route (CSV reports, statements). Bearer tokens cannot
 * ride on a plain link, so the file is fetched and handed to the browser as a blob.
 */
export async function apiDownload(path: string, token: string | null, fallbackName: string): Promise<void> {
  const res = await fetch(`${API_URL}${path}`, {
    headers: token ? { authorization: `Bearer ${token}` } : {},
    cache: "no-store",
  });
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    const message = Array.isArray(data?.message) ? data.message.join("; ") : (data?.message ?? res.statusText);
    throw new ApiError(message, res.status);
  }
  const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? fallbackName;
  const url = URL.createObjectURL(await res.blob());
  const link = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}
