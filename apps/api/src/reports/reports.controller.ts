import { Controller, Get, Query, Res } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import {
  ASSET_STATUSES,
  INVESTOR_TIERS,
  REQUEST_KINDS,
  REQUEST_STATUSES,
  SETTLEMENT_DECIMALS,
  SHARE_DECIMALS,
  type AppRole,
  countryByNumeric,
  taxCategoryLabel,
} from "@rwa/contracts";
import { Type } from "class-transformer";
import { IsIn, IsOptional, Matches } from "class-validator";
import type { Response } from "express";

import { AuditService } from "../audit/audit.service";
import { CurrentUser, Roles, type SessionUser } from "../common/auth.decorators";
import { type CsvCell, isoTime, reportFileName, toCsv, units } from "../common/csv";
import { csvResponse } from "../common/csv-response";
import { DAY_PATTERN, window } from "../common/dates";
import { KycService } from "../kyc/kyc.service";
import { MarketService } from "../market/market.service";

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const REGISTER_STAFF: AppRole[] = ["ADMIN", "COMPLIANCE_OFFICER", "ASSET_MANAGER", "TREASURY"];
const COMPLIANCE_STAFF: AppRole[] = ["ADMIN", "COMPLIANCE_OFFICER"];
const TAX_STAFF: AppRole[] = ["ADMIN", "COMPLIANCE_OFFICER", "TREASURY"];
const ZERO = "0x0000000000000000000000000000000000000000";

class WindowQuery {
  @IsOptional()
  @Matches(ADDRESS)
  token?: string;

  /** First day (Dhaka), "YYYY-MM-DD". */
  @IsOptional()
  @Matches(DAY_PATTERN)
  from?: string;

  /** Last day (Dhaka), inclusive. */
  @IsOptional()
  @Matches(DAY_PATTERN)
  to?: string;
}

class CapTableQuery {
  @Matches(ADDRESS)
  token: string;
}

class RequestReportQuery extends WindowQuery {
  @IsOptional()
  @Type(() => Number)
  @IsIn([0, 1, 2, 3])
  status?: number;
}

class AuditReportQuery {
  @IsOptional()
  @Matches(/^[A-Z_]{2,64}$/)
  action?: string;

  @IsOptional()
  @Matches(DAY_PATTERN)
  from?: string;

  @IsOptional()
  @Matches(DAY_PATTERN)
  to?: string;
}

/**
 * CSV exports for fund administration, compliance and auditors. Amounts are decimal (taka with
 * 6 places, shares with up to 18), times are ISO 8601 in Dhaka time (+06:00). Every export is written to the audit trail.
 */
@ApiTags("Reports")
@Controller("reports")
export class ReportsController {
  constructor(
    private readonly market: MarketService,
    private readonly kyc: KycService,
    private readonly audit: AuditService,
  ) {}

  /** Holders of one asset now: shares, ownership, value at NAV, eligibility. */
  @Get("cap-table")
  @Roles(...REGISTER_STAFF)
  async capTable(@CurrentUser() user: SessionUser, @Query() q: CapTableQuery, @Res({ passthrough: true }) res: Response) {
    const [asset, holders, names] = await Promise.all([
      this.market.asset(q.token) as Promise<Record<string, string>>,
      this.market.holders(q.token) as Promise<Record<string, string | number | boolean | null>[]>,
      this.investorNames(user),
    ]);
    const supply = BigInt(asset.totalSupply ?? "0");
    const nav = BigInt(asset.navPerShare ?? "0");
    const rows: CsvCell[][] = holders.map((h) => {
      const balance = BigInt(String(h.balance));
      return [
        h.account as string,
        ...(names ? [names.get(String(h.account)) ?? ""] : []),
        units(balance, SHARE_DECIMALS),
        supply ? (Number((balance * 1_000_000n) / supply) / 10_000).toFixed(4) : "0",
        units(String(h.locked), SHARE_DECIMALS),
        units((balance * nav) / 10n ** 18n, SETTLEMENT_DECIMALS),
        units(String(h.incomeClaimed), SETTLEMENT_DECIMALS),
        h.country ? (countryByNumeric(Number(h.country))?.name ?? String(h.country)) : "",
        h.tier ? (INVESTOR_TIERS[Number(h.tier)] ?? "") : "",
        isoTime(h.expiresAt as string | null),
        h.frozen ? "Frozen" : "Active",
        isoTime(h.firstAcquiredAt as string | null),
      ];
    });
    const headers = [
      "Wallet",
      ...(names ? ["Investor"] : []),
      "Shares",
      "Ownership %",
      "Locked shares",
      "Value at NAV (BDT)",
      "Income claimed (BDT)",
      "Country",
      "Investor category",
      "KYC expires (Dhaka)",
      "Status",
      "First acquired (Dhaka)",
    ];
    return this.send(res, user, "cap-table", `cap table of ${asset.symbol} (NAV ${units(nav, SETTLEMENT_DECIMALS)}, ${ASSET_STATUSES[Number(asset.status)]})`, headers, rows, { token: q.token }, asset.symbol);
  }

  /** Share register movements: issuance, transfers, redemptions, forced transfers. */
  @Get("register")
  @Roles(...REGISTER_STAFF)
  async register(@CurrentUser() user: SessionUser, @Query() q: WindowQuery, @Res({ passthrough: true }) res: Response) {
    const rows = await this.market.registerMovements({ token: q.token, ...window(q.from, q.to) });
    const kind = { MINT: "Issued", BURN: "Redeemed", TRANSFER: "Transfer" } as Record<string, string>;
    return this.send(
      res,
      user,
      "share-register",
      "share register movements",
      ["Date (Dhaka)", "Asset", "Type", "From", "To", "Shares", "Block", "Transaction"],
      rows.map((r) => [
        isoTime(r.timestamp),
        r.symbol,
        kind[r.kind] ?? r.kind,
        r.fromAccount === ZERO ? "" : r.fromAccount,
        r.toAccount === ZERO ? "" : r.toAccount,
        units(r.amount, SHARE_DECIMALS),
        r.blockNumber,
        r.txHash,
      ]),
      q,
    );
  }

  /** Income distributions with the amount per share. */
  @Get("distributions")
  @Roles(...REGISTER_STAFF)
  async distributions(@CurrentUser() user: SessionUser, @Query() q: WindowQuery, @Res({ passthrough: true }) res: Response) {
    const rows = await this.market.distributionReport({ token: q.token, ...window(q.from, q.to) });
    return this.send(
      res,
      user,
      "distributions",
      "income distributions",
      ["Date (Dhaka)", "Asset", "Distribution", "Amount (BDT)", "Shares in issue", "Per share (BDT)", "Statement hash", "Transaction"],
      rows.map((r) => [
        isoTime(r.timestamp),
        r.symbol,
        r.distributionId,
        units(r.amount, SETTLEMENT_DECIMALS),
        units(r.totalSupply, SHARE_DECIMALS),
        BigInt(r.totalSupply) ? units((BigInt(r.amount) * 10n ** 18n) / BigInt(r.totalSupply), SETTLEMENT_DECIMALS) : "",
        r.statementHash,
        r.txHash,
      ]),
      q,
    );
  }

  /** Issuance-desk requests and their outcome. */
  @Get("requests")
  @Roles(...REGISTER_STAFF)
  async requests(@CurrentUser() user: SessionUser, @Query() q: RequestReportQuery, @Res({ passthrough: true }) res: Response) {
    const rows = await this.market.requestReport({ token: q.token, ...window(q.from, q.to) });
    const filtered = q.status === undefined ? rows : rows.filter((r) => r.status === q.status);
    return this.send(
      res,
      user,
      "desk-requests",
      "issuance desk requests",
      [
        "Request",
        "Type",
        "Status",
        "Asset",
        "Investor",
        "Requested by",
        "Amount",
        "Amount unit",
        "Limit",
        "Settled",
        "Settled unit",
        "Exit fee (BDT)",
        "Reason",
        "Decided by",
        "Created (Dhaka)",
        "Decided (Dhaka)",
        "Request transaction",
        "Decision transaction",
      ],
      filtered.map((r) => {
        const subscription = r.kind === 0;
        const redemption = r.kind === 1;
        return [
          r.id,
          REQUEST_KINDS[r.kind] ?? r.kind,
          REQUEST_STATUSES[r.status] ?? r.status,
          r.symbol,
          r.account,
          r.requestedBy,
          subscription ? units(r.amount, SETTLEMENT_DECIMALS) : units(r.amount, SHARE_DECIMALS),
          subscription ? "BDT" : "shares",
          subscription ? units(r.minimumOut, SHARE_DECIMALS) : units(r.minimumOut, SETTLEMENT_DECIMALS),
          r.settled === null ? "" : redemption ? units(r.settled, SETTLEMENT_DECIMALS) : units(r.settled, SHARE_DECIMALS),
          r.settled === null ? "" : redemption ? "BDT" : "shares",
          r.fee === null ? "" : units(r.fee, SETTLEMENT_DECIMALS),
          r.reason,
          r.decidedBy,
          isoTime(r.createdAt),
          isoTime(r.decidedAt),
          r.createdTx,
          r.decidedTx,
        ];
      }),
      q,
    );
  }

  /** Secondary-market trades with the price against the NAV in force at the time. */
  @Get("trades")
  @Roles(...REGISTER_STAFF)
  async trades(@CurrentUser() user: SessionUser, @Query() q: WindowQuery, @Res({ passthrough: true }) res: Response) {
    const rows = await this.market.tradeReport({ token: q.token, ...window(q.from, q.to) });
    return this.send(
      res,
      user,
      "secondary-trades",
      "secondary market trades",
      [
        "Date (Dhaka)",
        "Asset",
        "Order",
        "Seller",
        "Buyer",
        "Shares",
        "Price (BDT)",
        "NAV (BDT)",
        "Premium to NAV (%)",
        "Value (BDT)",
        "Fee (BDT)",
        "Transaction",
      ],
      rows.map((r) => {
        const price = BigInt(r.price);
        const nav = r.navPerShare === null ? null : BigInt(r.navPerShare);
        return [
          isoTime(r.timestamp),
          r.symbol,
          r.orderId,
          r.seller,
          r.buyer,
          units(r.shares, SHARE_DECIMALS),
          units(r.price, SETTLEMENT_DECIMALS),
          nav === null ? "" : units(nav, SETTLEMENT_DECIMALS),
          nav ? (Number(((price - nav) * 1_000_000n) / nav) / 10_000).toFixed(2) : "",
          units(r.value, SETTLEMENT_DECIMALS),
          units(r.fee, SETTLEMENT_DECIMALS),
          r.txHash,
        ];
      }),
      q,
    );
  }

  /**
   * Withholding register: every income payment with the gross amount, the tax deducted at source,
   * the rate and the investor's tax category at the time. The basis for paying the tax over to the
   * government and for the withholding return. Names and e-TINs only for compliance staff.
   */
  @Get("withholding")
  @Roles(...TAX_STAFF)
  async withholding(@CurrentUser() user: SessionUser, @Query() q: WindowQuery, @Res({ passthrough: true }) res: Response) {
    const [rows, names] = await Promise.all([
      this.market.withholdingReport({ token: q.token, ...window(q.from, q.to) }),
      this.investorTaxIds(user),
    ]);
    return this.send(
      res,
      user,
      "withholding-register",
      "withholding tax register",
      [
        "Date (Dhaka)",
        "Asset",
        "Investor wallet",
        "Investor",
        "e-TIN",
        "Tax category",
        "Gross income (BDT)",
        "Tax withheld (BDT)",
        "Rate (%)",
        "Net paid (BDT)",
        "Paid by",
        "Transaction",
      ],
      rows.map((r) => {
        const gross = BigInt(r.amount);
        const tax = BigInt(r.tax);
        const person = names?.get(r.account);
        return [
          isoTime(r.timestamp),
          r.symbol,
          r.account,
          person?.name ?? "",
          person?.tin ?? "",
          taxCategoryLabel(r.taxCategory),
          units(r.amount, SETTLEMENT_DECIMALS),
          units(r.tax, SETTLEMENT_DECIMALS),
          gross ? (Number((tax * 1_000_000n) / gross) / 10_000).toFixed(2) : "0.00",
          units((gross - tax).toString(), SETTLEMENT_DECIMALS),
          r.automatic ? "Automatic payout" : "Investor claim",
          r.txHash,
        ];
      }),
      q,
    );
  }

  /** Investor register with contact details. Personal data: compliance staff only. */
  @Get("investors")
  @Roles(...COMPLIANCE_STAFF)
  async investors(@CurrentUser() user: SessionUser, @Res({ passthrough: true }) res: Response) {
    const register = await this.kyc.register(await this.market.investorPositions(), { maskContact: false });
    return this.send(
      res,
      user,
      "investor-register",
      "investor register",
      [
        "Wallet",
        "Investor",
        "E-mail",
        "Mobile",
        "Country",
        "Residency",
        "District",
        "Category",
        "e-TIN on file",
        "Tax category",
        "KYC status",
        "KYC expires (Dhaka)",
        "Days to expiry",
        "Registered (Dhaka)",
        "Positions",
        "Holdings at NAV (BDT)",
        "Income claimed (BDT)",
        "Tax withheld (BDT)",
        "Approved by",
      ],
      register.map((r) => [
        r.wallet,
        r.fullName,
        r.email,
        r.mobile,
        r.country.name ?? r.country.numeric,
        r.residency,
        r.district,
        INVESTOR_TIERS[r.tier] ?? r.tier,
        r.hasTin ? "Yes" : "No",
        taxCategoryLabel(r.taxCategory),
        r.kycStatus,
        isoTime(r.expiresAt),
        r.daysToExpiry,
        isoTime(r.registeredAt),
        r.positions,
        units(r.value, SETTLEMENT_DECIMALS),
        units(r.incomeClaimed, SETTLEMENT_DECIMALS),
        units(r.taxWithheld, SETTLEMENT_DECIMALS),
        r.approvedBy,
      ]),
      {},
    );
  }

  /** The platform decision log with each entry's hash, so an auditor can recompute the chain. */
  @Get("audit")
  @Roles(...COMPLIANCE_STAFF)
  async auditTrail(@CurrentUser() user: SessionUser, @Query() q: AuditReportQuery, @Res({ passthrough: true }) res: Response) {
    const entries = await this.audit.export({ action: q.action, ...window(q.from, q.to) });
    return this.send(
      res,
      user,
      "audit-trail",
      "audit trail",
      ["Entry", "Time (Dhaka)", "Actor", "Role", "Action", "Entity", "Entity id", "Summary", "Transaction", "Previous hash", "Hash"],
      entries.map((e) => [
        e.id,
        e.occurredAt.toISOString(),
        e.actorWallet,
        e.actorRole,
        e.action,
        e.entityType,
        e.entityId,
        e.summary,
        e.txHash,
        e.prevHash,
        e.hash,
      ]),
      q,
    );
  }

  /** Names from KYC files, for staff allowed to see personal data; null for everyone else. */
  private async investorNames(user: SessionUser): Promise<Map<string, string> | null> {
    if (!COMPLIANCE_STAFF.includes(user.role)) return null;
    const register = await this.kyc.register(await this.market.investorPositions(), { maskContact: true });
    return new Map(register.filter((r) => r.fullName).map((r) => [r.wallet, r.fullName!]));
  }

  /** Names and e-TINs from KYC files for compliance staff; null for treasury, who see wallets only. */
  private async investorTaxIds(user: SessionUser) {
    if (!COMPLIANCE_STAFF.includes(user.role)) return null;
    return this.kyc.taxIds();
  }

  /** Records the export in the audit trail, then returns the CSV as a download. */
  private async send(
    res: Response,
    user: SessionUser,
    report: string,
    title: string,
    headers: string[],
    rows: CsvCell[][],
    filters: object,
    fileTag?: string,
  ) {
    const applied: Record<string, unknown> = Object.fromEntries(
      Object.entries(filters).filter(([, v]) => v !== undefined && v !== ""),
    );
    await this.audit.append({
      actorWallet: user.wallet,
      actorRole: user.role,
      action: "REPORT_EXPORTED",
      entityType: "REPORT",
      entityId: report,
      summary: `Exported ${title}: ${rows.length} rows${Object.keys(applied).length ? ` (${describe(applied)})` : ""}`,
      details: { report, rows: rows.length, filters: applied },
    });
    const from = typeof applied.from === "string" ? applied.from : undefined;
    const to = typeof applied.to === "string" ? applied.to : undefined;
    return csvResponse(res, reportFileName(report, fileTag, from && to ? `${from}-to-${to}` : from ?? to), toCsv(headers, rows));
  }
}

const describe = (filters: Record<string, unknown>) =>
  Object.entries(filters)
    .map(([k, v]) => `${k} ${String(v)}`)
    .join(", ");
