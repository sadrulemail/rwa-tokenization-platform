import { BadRequestException, Controller, ForbiddenException, Get, Query, Res } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import type { AppRole } from "@rwa/contracts";
import type { Response } from "express";
import { IsIn, IsOptional, Matches } from "class-validator";

import { AuditService } from "../audit/audit.service";
import { CurrentUser, Roles, type SessionUser } from "../common/auth.decorators";
import { reportFileName } from "../common/csv";
import { csvResponse } from "../common/csv-response";
import { DAY_PATTERN, dayEnd, dayStart } from "../common/dates";
import { serialise } from "./statement";
import { StatementsService } from "./statements.service";

/** Staff who may look up any investor's statement (investor servicing, fund accounting). */
const STATEMENT_STAFF: AppRole[] = ["ADMIN", "COMPLIANCE_OFFICER", "TREASURY"];

class StatementQuery {
  /** First day of the period (UTC). Defaults to 1 January of the current year. */
  @IsOptional()
  @Matches(DAY_PATTERN)
  from?: string;

  /** Last day of the period (UTC), inclusive. Defaults to today. */
  @IsOptional()
  @Matches(DAY_PATTERN)
  to?: string;

  /** Staff only: the investor's wallet. Investors always get their own statement. */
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
    private readonly statements: StatementsService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  async get(@CurrentUser() user: SessionUser, @Query() q: StatementQuery) {
    const { wallet, from, to } = this.resolve(user, q);
    return serialise(await this.statements.build(wallet, from, to));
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

  private resolve(user: SessionUser, q: StatementQuery) {
    let wallet: string = user.wallet;
    if (user.role === "INVESTOR") {
      if (q.wallet && q.wallet.toLowerCase() !== user.wallet) throw new ForbiddenException("You can only see your own statement");
    } else {
      if (!q.wallet) throw new BadRequestException("Choose the investor's wallet");
      wallet = q.wallet.toLowerCase();
    }
    const today = new Date().toISOString().slice(0, 10);
    const from = dayStart(q.from ?? `${today.slice(0, 4)}-01-01`);
    const to = dayEnd(q.to ?? today);
    if (to < from) throw new BadRequestException("The end date is before the start date");
    return { wallet, from, to };
  }
}

const day = (unix: number) => new Date(unix * 1000).toISOString().slice(0, 10);
