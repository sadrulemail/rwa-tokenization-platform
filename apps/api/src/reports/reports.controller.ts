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
const ZERO = "0x0000000000000000000000000000000000000000";

class WindowQuery {
  @IsOptional()
  @Matches(ADDRESS)
  token?: string;

  /** First day (UTC), "YYYY-MM-DD". */
  @IsOptional()
  @Matches(DAY_PATTERN)
  from?: string;

  /** Last day (UTC), inclusive. */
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
 * CSV exports for fund administration, compliance and auditors. Amounts are decimal (USDC with
 * 6 places, shares with up to 18), times are ISO 8601 UTC. Every export is written to the audit trail.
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
      "Value at NAV (USDC)",
      "Income claimed (USDC)",
      "Country",
      "Investor category",
      "KYC expires (UTC)",
      "Status",
      "First acquired (UTC)",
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
      ["Date (UTC)", "Asset", "Type", "From", "To", "Shares", "Block", "Transaction"],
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
      ["Date (UTC)", "Asset", "Distribution", "Amount (USDC)", "Shares in issue", "Per share (USDC)", "Statement hash", "Transaction"],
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
        "Reason",
        "Decided by",
        "Created (UTC)",
        "Decided (UTC)",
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
          subscription ? "USDC" : "shares",
          subscription ? units(r.minimumOut, SHARE_DECIMALS) : units(r.minimumOut, SETTLEMENT_DECIMALS),
          r.settled === null ? "" : redemption ? units(r.settled, SETTLEMENT_DECIMALS) : units(r.settled, SHARE_DECIMALS),
          r.settled === null ? "" : redemption ? "USDC" : "shares",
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
        "Country",
        "Category",
        "KYC status",
        "KYC expires (UTC)",
        "Days to expiry",
        "Registered (UTC)",
        "Positions",
        "Holdings at NAV (USDC)",
        "Income claimed (USDC)",
        "Approved by",
      ],
      register.map((r) => [
        r.wallet,
        r.fullName,
        r.email,
        r.country.name ?? r.country.numeric,
        INVESTOR_TIERS[r.tier] ?? r.tier,
        r.kycStatus,
        isoTime(r.expiresAt),
        r.daysToExpiry,
        isoTime(r.registeredAt),
        r.positions,
        units(r.value, SETTLEMENT_DECIMALS),
        units(r.incomeClaimed, SETTLEMENT_DECIMALS),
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
      ["Entry", "Time (UTC)", "Actor", "Role", "Action", "Entity", "Entity id", "Summary", "Transaction", "Previous hash", "Hash"],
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
