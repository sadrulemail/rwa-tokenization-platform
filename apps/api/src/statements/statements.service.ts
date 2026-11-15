import { Injectable } from "@nestjs/common";
import { SETTLEMENT_DECIMALS, SHARE_DECIMALS } from "@rwa/contracts";

import { isoTime, toCsv, units } from "../common/csv";
import { MarketService } from "../market/market.service";
import { buildStatement, type Statement } from "./statement";

const LINE_LABEL: Record<string, string> = {
  SUBSCRIPTION: "Subscription",
  ALLOCATION: "Allocation",
  ISSUANCE: "Issuance",
  REDEMPTION: "Redemption",
  TRANSFER_IN: "Transfer in",
  TRANSFER_OUT: "Transfer out",
  INCOME_EARNED: "Income earned",
  INCOME_RECEIVED: "Income received",
};

/** Loads a wallet's indexed records and turns them into an account statement. */
@Injectable()
export class StatementsService {
  constructor(private readonly market: MarketService) {}

  async build(wallet: string, from: number, to: number): Promise<Statement> {
    const [transfers, claims, settlements] = await Promise.all([
      this.market.walletTransfers(wallet),
      this.market.walletClaims(wallet),
      this.market.walletSettlements(wallet),
    ]);
    const tokens = [...new Set([...transfers.map((t) => t.token), ...claims.map((c) => c.token)])];
    const [assets, distributions, valuations] = tokens.length
      ? await Promise.all([
          this.market.assetsByToken(tokens),
          this.market.distributionsFor(tokens, to),
          this.market.valuationsFor(tokens, to),
        ])
      : [[], [], []];

    return buildStatement({
      wallet,
      from,
      to,
      assets,
      transfers: transfers.map((t) => ({
        token: t.token,
        from: t.fromAccount,
        to: t.toAccount,
        amount: BigInt(t.amount),
        timestamp: Number(t.timestamp),
        blockNumber: BigInt(t.blockNumber),
        logIndex: t.logIndex,
        txHash: t.txHash,
      })),
      distributions: distributions.map((d) => ({
        token: d.token,
        distributionId: BigInt(d.distributionId),
        amount: BigInt(d.amount),
        totalSupply: BigInt(d.totalSupply),
        timestamp: Number(d.timestamp),
        blockNumber: BigInt(d.blockNumber),
        logIndex: d.logIndex,
        txHash: d.txHash,
      })),
      claims: claims.map((c) => ({ token: c.token, amount: BigInt(c.amount), timestamp: Number(c.timestamp), txHash: c.txHash })),
      valuations: valuations.map((v) => ({
        token: v.token,
        navPerShare: BigInt(v.navPerShare),
        timestamp: Number(v.timestamp),
        blockNumber: BigInt(v.blockNumber),
      })),
      settlements: settlements.map((s) => ({
        txHash: s.decidedTx,
        kind: s.kind as 0 | 1 | 2,
        cash: s.kind === 0 ? BigInt(s.amount) : s.kind === 1 ? BigInt(s.settled ?? 0) : 0n,
      })),
    });
  }

  /** Transactions in the period, one row each. Stablecoin amounts in USDC, shares in units. */
  transactionsCsv(s: Statement): string {
    return toCsv(
      ["Date (UTC)", "Asset", "Type", "Shares", "Cash (USDC)", "Income earned (USDC)", "Counterparty", "Transaction"],
      s.lines.map((l) => [
        isoTime(l.timestamp),
        l.symbol,
        LINE_LABEL[l.type] ?? l.type,
        l.shares === 0n ? "" : units(l.shares, SHARE_DECIMALS),
        l.cash === 0n ? "" : units(l.cash, SETTLEMENT_DECIMALS),
        l.income === 0n ? "" : units(l.income, SETTLEMENT_DECIMALS),
        l.counterparty,
        l.txHash,
      ]),
    );
  }

  /** One row per asset: opening and closing position, flows and income for the period. */
  positionsCsv(s: Statement): string {
    return toCsv(
      [
        "Asset",
        "Symbol",
        "Opening shares",
        "Opening NAV",
        "Opening value",
        "Subscribed",
        "Redeemed",
        "Transferred in",
        "Transferred out",
        "Closing shares",
        "Closing NAV",
        "Closing value",
        "Cash invested",
        "Cash returned",
        "Income earned",
        "Income received",
      ],
      s.positions.map((p) => [
        p.name,
        p.symbol,
        units(p.openingShares, SHARE_DECIMALS),
        units(p.openingNav, SETTLEMENT_DECIMALS),
        units(p.openingValue, SETTLEMENT_DECIMALS),
        units(p.subscribed, SHARE_DECIMALS),
        units(p.redeemed, SHARE_DECIMALS),
        units(p.transferredIn, SHARE_DECIMALS),
        units(p.transferredOut, SHARE_DECIMALS),
        units(p.closingShares, SHARE_DECIMALS),
        units(p.closingNav, SETTLEMENT_DECIMALS),
        units(p.closingValue, SETTLEMENT_DECIMALS),
        units(p.cashInvested, SETTLEMENT_DECIMALS),
        units(p.cashReturned, SETTLEMENT_DECIMALS),
        units(p.incomeEarned, SETTLEMENT_DECIMALS),
        units(p.incomeReceived, SETTLEMENT_DECIMALS),
      ]),
    );
  }
}
