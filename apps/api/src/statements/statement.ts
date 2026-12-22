/**
 * Investor account statement for a period, built from indexed on-chain records.
 *
 * Balances are replayed from the share register (every Transfer event), so the statement is correct
 * for any past date. Income is shown two ways: earned (each distribution in the period, at the
 * balance held when it was paid, the same rounding as AssetToken) and received (claims paid out).
 * Income received is gross; tax withheld at source on each claim is shown beside it, and the cash
 * line carries the net amount the investor got. Secondary-market trades and repayment at maturity
 * carry the cash they settled, like issuance-desk subscriptions and redemptions.
 */

const SHARE_UNIT = 10n ** 18n;
const INCOME_PRECISION = 10n ** 36n;

/** Position of an event in the chain: block, then log index. */
type ChainOrder = { blockNumber: bigint; logIndex: number };

export type StatementAsset = { token: string; name: string; symbol: string; assetClass: number };

export type StatementTransfer = ChainOrder & {
  token: string;
  from: string;
  to: string;
  amount: bigint;
  timestamp: number;
  txHash: string;
};

export type StatementDistribution = ChainOrder & {
  token: string;
  distributionId: bigint;
  amount: bigint;
  totalSupply: bigint;
  timestamp: number;
  txHash: string;
};

/** A claim: `amount` is the gross income paid out, `tax` the part withheld at source. */
export type StatementClaim = { token: string; amount: bigint; tax: bigint; timestamp: number; txHash: string };

export type StatementValuation = { token: string; navPerShare: bigint; timestamp: number; blockNumber: bigint };

/** An approved issuance-desk request for this wallet, keyed by the transaction that settled it. */
export type StatementSettlement = { txHash: string; kind: 0 | 1 | 2; cash: bigint };

/** A secondary-market trade of this wallet: the cash the buyer paid, or the seller received after fees. */
export type StatementTrade = { txHash: string; side: "BUY" | "SELL"; cash: bigint };

/** Principal repaid at par when a bond or note matured. */
export type StatementRepayment = { txHash: string; token: string; cash: bigint };

export type StatementInput = {
  wallet: string;
  from: number; // unix seconds, inclusive
  to: number; // unix seconds, inclusive
  assets: StatementAsset[];
  transfers: StatementTransfer[]; // every transfer to or from the wallet, any date
  distributions: StatementDistribution[]; // every distribution of the wallet's assets up to `to`
  claims: StatementClaim[]; // the wallet's claims, any date
  valuations: StatementValuation[]; // valuations of the wallet's assets up to `to`
  settlements: StatementSettlement[];
  trades?: StatementTrade[];
  repayments?: StatementRepayment[];
};

export type LineType =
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

export type StatementLine = {
  timestamp: number;
  token: string;
  symbol: string;
  type: LineType;
  shares: bigint; // signed: positive in, negative out
  cash: bigint; // signed settlement cash to the investor: negative paid, positive received
  income: bigint; // income earned from a distribution (accrued, not yet a cash movement)
  tax: bigint; // tax withheld at source from income received
  counterparty: string | null;
  txHash: string;
};

export type StatementPosition = {
  token: string;
  name: string;
  symbol: string;
  assetClass: number;
  openingShares: bigint;
  subscribed: bigint;
  redeemed: bigint;
  transferredIn: bigint;
  transferredOut: bigint;
  closingShares: bigint;
  openingNav: bigint;
  closingNav: bigint;
  openingValue: bigint;
  closingValue: bigint;
  incomeEarned: bigint;
  incomeReceived: bigint; // gross
  taxWithheld: bigint;
  cashInvested: bigint;
  cashReturned: bigint;
};

export type Statement = {
  wallet: string;
  from: number;
  to: number;
  positions: StatementPosition[];
  totals: {
    openingValue: bigint;
    closingValue: bigint;
    incomeEarned: bigint;
    incomeReceived: bigint;
    taxWithheld: bigint;
    cashInvested: bigint;
    cashReturned: bigint;
  };
  lines: StatementLine[];
};

const before = (a: ChainOrder, b: ChainOrder) =>
  a.blockNumber < b.blockNumber || (a.blockNumber === b.blockNumber && a.logIndex < b.logIndex);

/** NAV in force at `time`: the latest valuation published at or before it, or 0 before the first. */
export function navAt(valuations: StatementValuation[], token: string, time: number): bigint {
  let nav = 0n;
  let best: StatementValuation | null = null;
  for (const v of valuations) {
    if (v.token !== token || v.timestamp > time) continue;
    if (!best || v.timestamp > best.timestamp || (v.timestamp === best.timestamp && v.blockNumber >= best.blockNumber)) {
      best = v;
      nav = v.navPerShare;
    }
  }
  return nav;
}

/** Income the holder earned from one distribution, rounded down like the token contract. */
export function incomeFor(balance: bigint, distribution: Pick<StatementDistribution, "amount" | "totalSupply">): bigint {
  if (balance === 0n || distribution.totalSupply === 0n) return 0n;
  return (balance * ((distribution.amount * INCOME_PRECISION) / distribution.totalSupply)) / INCOME_PRECISION;
}

export function buildStatement(input: StatementInput): Statement {
  const wallet = input.wallet.toLowerCase();
  const settlementByTx = new Map(input.settlements.map((s) => [`${s.txHash}:${s.kind === 1 ? "out" : "in"}`, s]));
  const tradeByTx = new Map((input.trades ?? []).map((t) => [`${t.txHash}:${t.side === "BUY" ? "in" : "out"}`, t]));
  const repaymentByTx = new Map((input.repayments ?? []).map((r) => [`${r.txHash}:${r.token}`, r]));
  const inPeriod = (t: number) => t >= input.from && t <= input.to;
  const lines: StatementLine[] = [];
  const positions: StatementPosition[] = [];

  for (const asset of input.assets) {
    const transfers = input.transfers
      .filter((t) => t.token === asset.token && (t.from === wallet || t.to === wallet) && t.from !== t.to)
      .sort((a, b) => (before(a, b) ? -1 : before(b, a) ? 1 : 0));
    const delta = (t: StatementTransfer) => (t.to === wallet ? t.amount : -t.amount);

    const p: StatementPosition = {
      ...asset,
      openingShares: 0n,
      subscribed: 0n,
      redeemed: 0n,
      transferredIn: 0n,
      transferredOut: 0n,
      closingShares: 0n,
      openingNav: navAt(input.valuations, asset.token, input.from - 1),
      closingNav: navAt(input.valuations, asset.token, input.to),
      openingValue: 0n,
      closingValue: 0n,
      incomeEarned: 0n,
      incomeReceived: 0n,
      taxWithheld: 0n,
      cashInvested: 0n,
      cashReturned: 0n,
    };

    for (const t of transfers) {
      if (t.timestamp < input.from) {
        p.openingShares += delta(t);
        continue;
      }
      if (t.timestamp > input.to) continue;
      const incoming = t.to === wallet;
      const minted = t.from === ZERO;
      const burned = t.to === ZERO;
      const settlement = settlementByTx.get(`${t.txHash}:${incoming ? "in" : "out"}`);
      let type: LineType;
      let cash = 0n;
      if (minted) {
        type = settlement?.kind === 0 ? "SUBSCRIPTION" : settlement?.kind === 2 ? "ALLOCATION" : "ISSUANCE";
        if (settlement?.kind === 0) cash = -settlement.cash;
        p.subscribed += t.amount;
      } else if (burned) {
        const repayment = repaymentByTx.get(`${t.txHash}:${asset.token}`);
        type = repayment ? "MATURITY" : "REDEMPTION";
        if (repayment) cash = repayment.cash;
        else if (settlement?.kind === 1) cash = settlement.cash;
        p.redeemed += t.amount;
      } else {
        const trade = tradeByTx.get(`${t.txHash}:${incoming ? "in" : "out"}`);
        if (incoming) {
          type = trade ? "MARKET_BUY" : "TRANSFER_IN";
          if (trade) cash = -trade.cash;
          p.transferredIn += t.amount;
        } else {
          type = trade ? "MARKET_SELL" : "TRANSFER_OUT";
          if (trade) cash = trade.cash;
          p.transferredOut += t.amount;
        }
      }
      if (cash < 0n) p.cashInvested += -cash;
      if (cash > 0n) p.cashReturned += cash;
      lines.push({
        timestamp: t.timestamp,
        token: asset.token,
        symbol: asset.symbol,
        type,
        shares: delta(t),
        cash,
        income: 0n,
        tax: 0n,
        counterparty: minted || burned ? null : incoming ? t.from : t.to,
        txHash: t.txHash,
      });
    }
    p.closingShares = p.openingShares + p.subscribed - p.redeemed + p.transferredIn - p.transferredOut;

    for (const d of input.distributions) {
      if (d.token !== asset.token || !inPeriod(d.timestamp)) continue;
      const balance = transfers.filter((t) => before(t, d)).reduce((sum, t) => sum + delta(t), 0n);
      const earned = incomeFor(balance, d);
      if (earned === 0n) continue;
      p.incomeEarned += earned;
      lines.push({
        timestamp: d.timestamp,
        token: asset.token,
        symbol: asset.symbol,
        type: "INCOME_EARNED",
        shares: 0n,
        cash: 0n,
        income: earned,
        tax: 0n,
        counterparty: null,
        txHash: d.txHash,
      });
    }

    for (const c of input.claims) {
      if (c.token !== asset.token || !inPeriod(c.timestamp)) continue;
      p.incomeReceived += c.amount;
      p.taxWithheld += c.tax;
      lines.push({
        timestamp: c.timestamp,
        token: asset.token,
        symbol: asset.symbol,
        type: "INCOME_RECEIVED",
        shares: 0n,
        cash: c.amount - c.tax,
        income: 0n,
        tax: c.tax,
        counterparty: null,
        txHash: c.txHash,
      });
    }

    p.openingValue = (p.openingShares * p.openingNav) / SHARE_UNIT;
    p.closingValue = (p.closingShares * p.closingNav) / SHARE_UNIT;
    const active = p.openingShares > 0n || p.closingShares > 0n || lines.some((l) => l.token === asset.token);
    if (active) positions.push(p);
  }

  const sum = (pick: (p: StatementPosition) => bigint) => positions.reduce((s, p) => s + pick(p), 0n);
  lines.sort((a, b) => a.timestamp - b.timestamp || LINE_ORDER.indexOf(a.type) - LINE_ORDER.indexOf(b.type));

  return {
    wallet,
    from: input.from,
    to: input.to,
    positions,
    totals: {
      openingValue: sum((p) => p.openingValue),
      closingValue: sum((p) => p.closingValue),
      incomeEarned: sum((p) => p.incomeEarned),
      incomeReceived: sum((p) => p.incomeReceived),
      taxWithheld: sum((p) => p.taxWithheld),
      cashInvested: sum((p) => p.cashInvested),
      cashReturned: sum((p) => p.cashReturned),
    },
    lines,
  };
}

const ZERO = "0x0000000000000000000000000000000000000000";
const LINE_ORDER: LineType[] = [
  "SUBSCRIPTION",
  "ALLOCATION",
  "ISSUANCE",
  "TRANSFER_IN",
  "MARKET_BUY",
  "INCOME_EARNED",
  "INCOME_RECEIVED",
  "TRANSFER_OUT",
  "MARKET_SELL",
  "REDEMPTION",
  "MATURITY",
];

/** JSON-safe copy: bigints become decimal strings. */
export function serialise<T>(value: T): unknown {
  return JSON.parse(JSON.stringify(value, (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v)));
}
