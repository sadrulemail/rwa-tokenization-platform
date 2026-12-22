import {
  buildStatement,
  incomeFor,
  navAt,
  serialise,
  type StatementDistribution,
  type StatementInput,
  type StatementTransfer,
} from "./statement";

const ZERO = "0x0000000000000000000000000000000000000000";
const ME = "0x00000000000000000000000000000000000000aa";
const OTHER = "0x00000000000000000000000000000000000000bb";
const TOKEN = "0x00000000000000000000000000000000000000c1";
const sh = (n: number) => BigInt(n) * 10n ** 18n; // shares, 18 decimals
const usd = (n: number) => BigInt(Math.round(n * 1e6)); // settlement token (taka), 6 decimals

const DAY = 86_400;
const T0 = 1_750_000_000;

// Block numbers follow time, as on a real chain: one block per day in these fixtures.
const transfer = (from: string, to: string, shares: number, day: number, tx: string): StatementTransfer => ({
  token: TOKEN,
  from,
  to,
  amount: sh(shares),
  timestamp: T0 + day * DAY,
  blockNumber: BigInt(day),
  logIndex: 0,
  txHash: tx,
});
const distribution = (amount: number, supply: number, day: number, tx: string): StatementDistribution => ({
  token: TOKEN,
  distributionId: BigInt(day),
  amount: usd(amount),
  totalSupply: sh(supply),
  timestamp: T0 + day * DAY,
  blockNumber: BigInt(day),
  logIndex: 0,
  txHash: tx,
});

function scenario(): StatementInput {
  return {
    wallet: ME,
    from: T0 + 10 * DAY,
    to: T0 + 40 * DAY,
    assets: [{ token: TOKEN, name: "Gulshan Lakeview Office Tower", symbol: "GLOT", assetClass: 0 }],
    transfers: [
      transfer(ZERO, ME, 1_000, 1, "0xsub1"), // subscription before the period
      transfer(ZERO, ME, 500, 12, "0xsub2"), // subscription in the period
      transfer(ME, OTHER, 300, 20, "0xxfer"), // transfer out
      transfer(ME, ZERO, 200, 30, "0xred"), // redemption
      transfer(ZERO, ME, 50, 50, "0xlater"), // after the period: ignored
    ],
    distributions: [
      distribution(9_000, 9_000, 5, "0xd0"), // before the period: not in this statement
      distribution(10_000, 10_000, 15, "0xd1"), // holds 1,500 of 10,000 → 1,500
      distribution(9_000, 9_000, 25, "0xd2"), // holds 1,200 of 9,000 → 1,200
    ],
    claims: [
      { token: TOKEN, amount: usd(1_500), tax: usd(225), timestamp: T0 + 16 * DAY, txHash: "0xc1" }, // 15% withheld
      { token: TOKEN, amount: usd(99), tax: 0n, timestamp: T0 + 2 * DAY, txHash: "0xc0" }, // before the period
    ],
    valuations: [
      { token: TOKEN, navPerShare: usd(10), timestamp: T0, blockNumber: 0n },
      { token: TOKEN, navPerShare: usd(10.5), timestamp: T0 + 28 * DAY, blockNumber: 99n },
    ],
    settlements: [
      { txHash: "0xsub2", kind: 0, cash: usd(5_000) },
      { txHash: "0xred", kind: 1, cash: usd(2_100) },
    ],
  };
}

describe("investor statement", () => {
  it("rolls the position forward from the share register", () => {
    const s = buildStatement(scenario());
    const p = s.positions[0]!;
    expect(p.openingShares).toBe(sh(1_000));
    expect(p.subscribed).toBe(sh(500));
    expect(p.transferredOut).toBe(sh(300));
    expect(p.redeemed).toBe(sh(200));
    expect(p.closingShares).toBe(sh(1_000));
  });

  it("values opening and closing positions at the NAV in force", () => {
    const p = buildStatement(scenario()).positions[0]!;
    expect(p.openingNav).toBe(usd(10));
    expect(p.closingNav).toBe(usd(10.5));
    expect(p.openingValue).toBe(usd(10_000));
    expect(p.closingValue).toBe(usd(10_500));
  });

  it("earns income at the balance held when each distribution was paid", () => {
    const s = buildStatement(scenario());
    expect(s.positions[0]!.incomeEarned).toBe(usd(1_500) + usd(1_200));
    expect(s.positions[0]!.incomeReceived).toBe(usd(1_500));
    expect(s.lines.filter((l) => l.type === "INCOME_EARNED").map((l) => l.income)).toEqual([usd(1_500), usd(1_200)]);
  });

  it("shows income received gross, with tax withheld and the net cash", () => {
    const s = buildStatement(scenario());
    const received = s.lines.find((l) => l.type === "INCOME_RECEIVED")!;
    expect(received.cash).toBe(usd(1_275));
    expect(received.tax).toBe(usd(225));
    expect(s.positions[0]!.taxWithheld).toBe(usd(225));
    expect(s.totals.incomeReceived).toBe(usd(1_500));
    expect(s.totals.taxWithheld).toBe(usd(225));
  });

  it("links share movements to the cash settled by the issuance desk", () => {
    const s = buildStatement(scenario());
    const sub = s.lines.find((l) => l.txHash === "0xsub2")!;
    const red = s.lines.find((l) => l.txHash === "0xred")!;
    const out = s.lines.find((l) => l.txHash === "0xxfer")!;
    expect(sub.type).toBe("SUBSCRIPTION");
    expect(sub.cash).toBe(-usd(5_000));
    expect(red.type).toBe("REDEMPTION");
    expect(red.cash).toBe(usd(2_100));
    expect(red.shares).toBe(-sh(200));
    expect(out.type).toBe("TRANSFER_OUT");
    expect(out.counterparty).toBe(OTHER);
    expect(s.totals.cashInvested).toBe(usd(5_000));
    expect(s.totals.cashReturned).toBe(usd(2_100));
  });

  it("shows secondary-market trades with the cash they settled", () => {
    const input = scenario();
    input.transfers.push(transfer(OTHER, ME, 100, 22, "0xbuy"), transfer(ME, OTHER, 40, 24, "0xsell"));
    input.trades = [
      { txHash: "0xbuy", side: "BUY", cash: usd(1_020) },
      { txHash: "0xsell", side: "SELL", cash: usd(406.98) },
    ];
    const s = buildStatement(input);
    const buy = s.lines.find((l) => l.txHash === "0xbuy")!;
    const sell = s.lines.find((l) => l.txHash === "0xsell")!;
    expect(buy.type).toBe("MARKET_BUY");
    expect(buy.cash).toBe(-usd(1_020));
    expect(buy.shares).toBe(sh(100));
    expect(sell.type).toBe("MARKET_SELL");
    expect(sell.cash).toBe(usd(406.98));
    expect(s.totals.cashInvested).toBe(usd(5_000) + usd(1_020));
    expect(s.totals.cashReturned).toBe(usd(2_100) + usd(406.98));
    // A plain transfer in the same period stays a transfer.
    expect(s.lines.find((l) => l.txHash === "0xxfer")!.type).toBe("TRANSFER_OUT");
  });

  it("shows principal repaid at maturity", () => {
    const input = scenario();
    input.transfers = input.transfers.filter((t) => t.txHash !== "0xred");
    input.transfers.push(transfer(ME, ZERO, 1_200, 35, "0xmature"));
    input.repayments = [{ txHash: "0xmature", token: TOKEN, cash: usd(12_000) }];
    const s = buildStatement(input);
    const line = s.lines.find((l) => l.txHash === "0xmature")!;
    expect(line.type).toBe("MATURITY");
    expect(line.cash).toBe(usd(12_000));
    expect(s.positions[0]!.redeemed).toBe(sh(1_200));
    expect(s.positions[0]!.closingShares).toBe(0n);
  });

  it("lists only lines inside the period, oldest first", () => {
    const s = buildStatement(scenario());
    expect(s.lines.map((l) => l.txHash)).toEqual(["0xsub2", "0xd1", "0xc1", "0xxfer", "0xd2", "0xred"]);
  });

  it("leaves out assets with no position and no activity", () => {
    const input = scenario();
    input.assets.push({ token: "0x00000000000000000000000000000000000000c2", name: "Other", symbol: "OTH", assetClass: 1 });
    expect(buildStatement(input).positions).toHaveLength(1);
  });

  it("rounds income down like the token contract", () => {
    expect(incomeFor(sh(1), { amount: usd(1), totalSupply: sh(3) })).toBe(333_333n);
    expect(incomeFor(0n, { amount: usd(1), totalSupply: sh(3) })).toBe(0n);
  });

  it("finds the NAV in force at a time", () => {
    const { valuations } = scenario();
    expect(navAt(valuations, TOKEN, T0 - 1)).toBe(0n);
    expect(navAt(valuations, TOKEN, T0 + 27 * DAY)).toBe(usd(10));
    expect(navAt(valuations, TOKEN, T0 + 28 * DAY)).toBe(usd(10.5));
  });

  it("serialises bigints as strings", () => {
    expect(serialise({ a: 5n, b: [1n] })).toEqual({ a: "5", b: ["1"] });
  });
});
