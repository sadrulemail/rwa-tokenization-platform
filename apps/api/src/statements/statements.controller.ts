import { BadRequestException, Controller, ForbiddenException, Get, Inject, Query, Res } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { type AppRole, dhakaDay, FISCAL_YEAR_PATTERN, fiscalYearOf, fiscalYearRange } from "@rwa/contracts";
import type { Response } from "express";
import { IsIn, IsOptional, Matches } from "class-validator";

import { AuditService } from "../audit/audit.service";
import { CurrentUser, Roles, type SessionUser } from "../common/auth.decorators";
import { reportFileName } from "../common/csv";
import { csvResponse } from "../common/csv-response";
import { DAY_PATTERN, dayEnd, dayStart } from "../common/dates";
import { APP_CONFIG, type AppConfig } from "../config";
import { KycService } from "../kyc/kyc.service";
import { serialise } from "./statement";
import { StatementsService } from "./statements.service";

/** Staff who may look up any investor's statement (investor servicing, fund accounting). */
const STATEMENT_STAFF: AppRole[] = ["ADMIN", "COMPLIANCE_OFFICER", "TREASURY"];

class StatementQuery {
  /** First day of the period (Dhaka). Defaults to 1 July, the start of the current fiscal year. */
  @IsOptional()
  @Matches(DAY_PATTERN)
  from?: string;

  /** Last day of the period (Dhaka), inclusive. Defaults to today. */
  @IsOptional()
  @Matches(DAY_PATTERN)
  to?: string;

  /** Staff only: the investor's wallet. Investors always get their own statement. */
  @IsOptional()
  @Matches(/^0x[0-9a-fA-F]{40}$/)
  wallet?: string;
}

class CertificateQuery {
  /** Income year, July to June, such as "2026-27". Defaults to the current fiscal year. */
  @IsOptional()
  @Matches(FISCAL_YEAR_PATTERN)
  fy?: string;

  /** Staff only: the investor's wallet. */
  @IsOptional()
  @Matches(/^0x[0-9a-fA-F]{40}$/)
  wallet?: string;
}

class StatementCsvQuery extends StatementQuery {
  @IsOptional()
  @IsIn(["transactions", "positions"])
  part?: "transactions" | "positions";
}

/** Account statements: position roll-forward, cash flows and income for a period. */
@ApiTags("Statements")
@Controller("statements")
@Roles("INVESTOR", ...STATEMENT_STAFF)
export class StatementsController {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly statements: StatementsService,
    private readonly kyc: KycService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  async get(@CurrentUser() user: SessionUser, @Query() q: StatementQuery) {
    const { wallet, from, to } = this.resolve(user, q);
    return serialise(await this.statements.build(wallet, from, to));
  }

  /**
   * Certificate of tax deducted at source for an income year: every income payment with the gross
   * amount, tax withheld and net paid, with the payer's and the investor's tax details.
   */
  @Get("tax-certificate")
  async taxCertificate(@CurrentUser() user: SessionUser, @Query() q: CertificateQuery) {
    const wallet = this.walletFor(user, q.wallet);
    const fiscalYear = q.fy ?? fiscalYearOf(new Date());
    const range = fiscalYearRange(fiscalYear);
    if (!range) throw new BadRequestException(`Invalid fiscal year ${fiscalYear}; use the form 2026-27`);
    const from = dayStart(range.from);
    const to = dayEnd(range.to);
    const [certificate, investor] = await Promise.all([
      this.statements.taxCertificate(wallet, fiscalYear, from, to),
      this.kyc.taxProfile(wallet),
    ]);
    if (user.wallet !== wallet) {
      await this.audit.append({
        actorWallet: user.wallet,
        actorRole: user.role,
        action: "REPORT_EXPORTED",
        entityType: "REPORT",
        entityId: "tax-certificate",
        summary: `Opened the tax deduction certificate of ${wallet} for FY ${fiscalYear}`,
        details: { wallet, fiscalYear },
      });
    }
    return serialise({
      ...certificate,
      issuedOn: dhakaDay(new Date()),
      payer: { name: this.config.operatorName, tin: this.config.operatorTin || null },
      investor: { wallet, ...investor },
    });
  }

  @Get("csv")
  async csv(
    @CurrentUser() user: SessionUser,
    @Query() q: StatementCsvQuery,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { wallet, from, to } = this.resolve(user, q);
    const statement = await this.statements.build(wallet, from, to);
    const part = q.part ?? "transactions";
    const csv = part === "positions" ? this.statements.positionsCsv(statement) : this.statements.transactionsCsv(statement);
    if (user.wallet !== wallet) {
      await this.audit.append({
        actorWallet: user.wallet,
        actorRole: user.role,
        action: "REPORT_EXPORTED",
        entityType: "REPORT",
        entityId: "statement",
        summary: `Exported the account statement of ${wallet} (${part}, ${day(from)} to ${day(to)})`,
        details: { wallet, from: day(from), to: day(to), part },
      });
    }
    return csvResponse(res, reportFileName(`statement-${part}`, wallet.slice(0, 10), `${day(from)}-to-${day(to)}`), csv);
  }

  private walletFor(user: SessionUser, requested?: string): string {
    if (user.role === "INVESTOR") {
      if (requested && requested.toLowerCase() !== user.wallet) throw new ForbiddenException("You can only see your own statement");
      return user.wallet;
    }
    if (!requested) throw new BadRequestException("Choose the investor's wallet");
    return requested.toLowerCase();
  }

  private resolve(user: SessionUser, q: StatementQuery) {
    const wallet = this.walletFor(user, q.wallet);
    const now = new Date();
    const from = dayStart(q.from ?? fiscalYearRange(fiscalYearOf(now))!.from);
    const to = dayEnd(q.to ?? dhakaDay(now));
    if (to < from) throw new BadRequestException("The end date is before the start date");
    return { wallet, from, to };
  }
}

const day = (unix: number) => dhakaDay(new Date(unix * 1000));
