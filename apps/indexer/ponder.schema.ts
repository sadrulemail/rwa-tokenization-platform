import { index, onchainTable, primaryKey } from "ponder";

/**
 * One row per tokenized asset: deed data, live supply, valuation and income totals, plus the terms
 * and policies that govern it (bond terms, valuation, redemption, reserves and market settings).
 */
export const asset = onchainTable(
  "asset",
  (t) => ({
    token: t.hex().primaryKey(),
    assetId: t.bigint().notNull(),
    compliance: t.hex().notNull(),
    name: t.text().notNull(),
    symbol: t.text().notNull(),
    assetClass: t.integer().notNull(),
    jurisdiction: t.text().notNull(),
    metadataUri: t.text().notNull(),
    documentHash: t.hex().notNull(),
    custodian: t.hex().notNull(),
    status: t.integer().notNull(),
    maxSupply: t.bigint().notNull(),
    totalSupply: t.bigint().notNull(),
    holderCount: t.integer().notNull(),
    navPerShare: t.bigint().notNull(),
    assetValue: t.bigint().notNull(),
    valuationAt: t.bigint().notNull(),
    valuationReportHash: t.hex().notNull(),
    incomeDeposited: t.bigint().notNull(),
    incomeClaimed: t.bigint().notNull(), // gross, including tax withheld
    taxWithheld: t.bigint().notNull(),
    distributionCount: t.integer().notNull(),
    paused: t.boolean().notNull(),
    // Bond or note terms; all zero for perpetual assets.
    maturityDate: t.bigint().notNull(),
    couponBps: t.integer().notNull(),
    couponMonths: t.integer().notNull(),
    parValue: t.bigint().notNull(),
    principalRepaid: t.bigint().notNull(),
    // Chainlink-compatible NAV feed and the valuation policy (0 = not enforced).
    navFeed: t.hex(),
    maxValuationAge: t.bigint().notNull(),
    maxNavChangeBps: t.integer().notNull(),
    // Redemption terms on the issuance desk.
    redemptionClosed: t.boolean().notNull(),
    redemptionFeeBps: t.integer().notNull(),
    redemptionNotice: t.bigint().notNull(),
    redemptionFees: t.bigint().notNull(),
    // Proof of reserves: latest attestation and the minting policy (maxAge 0 = not gated).
    reserves: t.bigint(),
    reservesAsOf: t.bigint(),
    reserveAttestations: t.integer().notNull(),
    reserveMaxAge: t.bigint().notNull(),
    reserveMinCoverageBps: t.integer().notNull(),
    // Secondary market.
    marketHalted: t.boolean().notNull(),
    marketBandBps: t.integer().notNull(),
    lastTradePrice: t.bigint(),
    lastTradeAt: t.bigint(),
    tradeCount: t.integer().notNull(),
    tradeVolume: t.bigint().notNull(),
    createdAt: t.bigint().notNull(),
    createdTx: t.hex().notNull(),
  }),
  (table) => ({ assetIdIdx: index().on(table.assetId) }),
);

export const valuation = onchainTable(
  "valuation",
  (t) => ({
    id: t.text().primaryKey(),
    token: t.hex().notNull(),
    navPerShare: t.bigint().notNull(),
    assetValue: t.bigint().notNull(),
    reportHash: t.hex().notNull(),
    timestamp: t.bigint().notNull(),
    blockNumber: t.bigint().notNull(),
    txHash: t.hex().notNull(),
  }),
  (table) => ({ tokenIdx: index().on(table.token, table.timestamp) }),
);

export const holding = onchainTable(
  "holding",
  (t) => ({
    token: t.hex().notNull(),
    account: t.hex().notNull(),
    balance: t.bigint().notNull(),
    locked: t.bigint().notNull(),
    frozen: t.boolean().notNull(),
    frozenTokens: t.bigint().notNull(), // partial freeze by the transfer agent (lien, court order)
    incomeClaimed: t.bigint().notNull(), // gross, including tax withheld
    taxWithheld: t.bigint().notNull(),
    firstAcquiredAt: t.bigint(),
    updatedAt: t.bigint().notNull(),
  }),
  (table) => ({
    pk: primaryKey({ columns: [table.token, table.account] }),
    accountIdx: index().on(table.account),
  }),
);

export const shareTransfer = onchainTable(
  "share_transfer",
  (t) => ({
    id: t.text().primaryKey(),
    token: t.hex().notNull(),
    fromAccount: t.hex().notNull(),
    toAccount: t.hex().notNull(),
    amount: t.bigint().notNull(),
    kind: t.text().notNull(), // MINT | BURN | TRANSFER
    timestamp: t.bigint().notNull(),
    blockNumber: t.bigint().notNull(),
    txHash: t.hex().notNull(),
  }),
  (table) => ({
    tokenIdx: index().on(table.token, table.timestamp),
    fromIdx: index().on(table.fromAccount),
    toIdx: index().on(table.toAccount),
  }),
);

export const distribution = onchainTable(
  "distribution",
  (t) => ({
    id: t.text().primaryKey(),
    token: t.hex().notNull(),
    distributionId: t.bigint().notNull(),
    amount: t.bigint().notNull(),
    totalSupply: t.bigint().notNull(),
    statementHash: t.hex().notNull(),
    timestamp: t.bigint().notNull(),
    txHash: t.hex().notNull(),
  }),
  (table) => ({ tokenIdx: index().on(table.token, table.timestamp) }),
);

export const incomeClaim = onchainTable(
  "income_claim",
  (t) => ({
    id: t.text().primaryKey(),
    token: t.hex().notNull(),
    account: t.hex().notNull(),
    amount: t.bigint().notNull(), // gross income paid out
    tax: t.bigint().notNull(), // withheld at source and sent to the tax collector
    taxCategory: t.integer().notNull(), // the claimant's category in the identity registry at the time
    paidBy: t.hex().notNull(), // the holder for a claim; the paying agent for an automatic payout
    automatic: t.boolean().notNull(),
    timestamp: t.bigint().notNull(),
    txHash: t.hex().notNull(),
  }),
  (table) => ({ accountIdx: index().on(table.account), tokenIdx: index().on(table.token, table.timestamp) }),
);

/** One row per automatic payout run by the paying agent. */
export const incomePayout = onchainTable(
  "income_payout",
  (t) => ({
    id: t.text().primaryKey(),
    token: t.hex().notNull(),
    payingAgent: t.hex().notNull(),
    accounts: t.integer().notNull(),
    gross: t.bigint().notNull(),
    tax: t.bigint().notNull(),
    timestamp: t.bigint().notNull(),
    txHash: t.hex().notNull(),
  }),
  (table) => ({ tokenIdx: index().on(table.token, table.timestamp) }),
);

/** Trustee or auditor attestations of the reserves behind each asset. */
export const reserveAttestation = onchainTable(
  "reserve_attestation",
  (t) => ({
    id: t.text().primaryKey(),
    token: t.hex().notNull(),
    round: t.bigint().notNull(),
    reserves: t.bigint().notNull(),
    asOf: t.bigint().notNull(),
    reportHash: t.hex().notNull(),
    attestor: t.hex().notNull(),
    liabilities: t.bigint().notNull(), // shares outstanding at NAV when the attestation was recorded
    coverageBps: t.integer(), // null while nothing is outstanding
    timestamp: t.bigint().notNull(),
    txHash: t.hex().notNull(),
  }),
  (table) => ({ tokenIdx: index().on(table.token, table.timestamp) }),
);

/** Secondary-market orders. Sell orders escrow nothing; buy orders escrow the stablecoin. */
export const marketOrder = onchainTable(
  "market_order",
  (t) => ({
    id: t.bigint().primaryKey(),
    side: t.integer().notNull(), // 0 sell, 1 buy
    status: t.integer().notNull(), // 0 open, 1 filled, 2 cancelled
    token: t.hex().notNull(),
    maker: t.hex().notNull(),
    shares: t.bigint().notNull(),
    filled: t.bigint().notNull(),
    price: t.bigint().notNull(),
    expiresAt: t.bigint().notNull(),
    createdAt: t.bigint().notNull(),
    createdTx: t.hex().notNull(),
    closedBy: t.hex(),
    closedAt: t.bigint(),
    updatedAt: t.bigint().notNull(),
  }),
  (table) => ({
    tokenIdx: index().on(table.token, table.status),
    makerIdx: index().on(table.maker),
  }),
);

export const trade = onchainTable(
  "trade",
  (t) => ({
    id: t.text().primaryKey(),
    orderId: t.bigint().notNull(),
    token: t.hex().notNull(),
    seller: t.hex().notNull(),
    buyer: t.hex().notNull(),
    shares: t.bigint().notNull(),
    price: t.bigint().notNull(),
    value: t.bigint().notNull(), // paid by the buyer
    fee: t.bigint().notNull(), // kept from the seller's proceeds
    timestamp: t.bigint().notNull(),
    txHash: t.hex().notNull(),
  }),
  (table) => ({
    tokenIdx: index().on(table.token, table.timestamp),
    sellerIdx: index().on(table.seller),
    buyerIdx: index().on(table.buyer),
  }),
);

export const deskRequest = onchainTable(
  "desk_request",
  (t) => ({
    id: t.bigint().primaryKey(),
    kind: t.integer().notNull(), // 0 subscription, 1 redemption, 2 allocation
    status: t.integer().notNull(), // 0 pending, 1 approved, 2 rejected, 3 cancelled
    token: t.hex().notNull(),
    account: t.hex().notNull(),
    requestedBy: t.hex().notNull(),
    amount: t.bigint().notNull(),
    minimumOut: t.bigint().notNull(), // min shares (subscription) or min payout (redemption)
    settled: t.bigint(),
    fee: t.bigint(), // exit fee withheld from a redemption payout
    reason: t.text(),
    decidedBy: t.hex(),
    createdAt: t.bigint().notNull(),
    decidedAt: t.bigint(),
    createdTx: t.hex().notNull(),
    decidedTx: t.hex(),
  }),
  (table) => ({
    statusIdx: index().on(table.status),
    accountIdx: index().on(table.account),
    tokenIdx: index().on(table.token),
  }),
);

export const investor = onchainTable("investor", (t) => ({
  wallet: t.hex().primaryKey(),
  registered: t.boolean().notNull(),
  country: t.integer().notNull(),
  tier: t.integer().notNull(),
  expiresAt: t.bigint().notNull(),
  taxCategory: t.integer().notNull(), // withholding-tax category, 0 = not assessed
  registeredAt: t.bigint().notNull(),
  updatedAt: t.bigint().notNull(),
}));

export const complianceRules = onchainTable("compliance_rules", (t) => ({
  compliance: t.hex().primaryKey(),
  minTier: t.integer().notNull(),
  maxHolders: t.bigint().notNull(),
  lockupUntil: t.bigint().notNull(),
  maxBalance: t.bigint().notNull(),
  blockedCountries: t.json().$type<number[]>().notNull(),
  updatedAt: t.bigint().notNull(),
}));

/** Every platform event in order: the on-chain half of the audit trail. */
export const activity = onchainTable(
  "activity",
  (t) => ({
    id: t.text().primaryKey(),
    timestamp: t.bigint().notNull(),
    blockNumber: t.bigint().notNull(),
    logIndex: t.integer().notNull(),
    txHash: t.hex().notNull(),
    sender: t.hex().notNull(),
    contract: t.text().notNull(),
    event: t.text().notNull(),
    token: t.hex(),
    account: t.hex(),
    data: t.json().$type<Record<string, unknown>>().notNull(),
  }),
  (table) => ({
    timeIdx: index().on(table.timestamp),
    tokenIdx: index().on(table.token),
    accountIdx: index().on(table.account),
  }),
);
