import { Controller, Get, HttpCode, Post } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";

import { AuditService } from "../audit/audit.service";
import { CurrentUser, Roles, type SessionUser } from "../common/auth.decorators";
import { PayoutsService } from "./payouts.service";

@ApiTags("Income payouts")
@Controller("payouts")
export class PayoutsController {
  constructor(
    private readonly payouts: PayoutsService,
    private readonly audit: AuditService,
  ) {}

  /** Assets with automatic payouts, the income waiting on each and the last run. */
  @Get()
  @Roles("ADMIN", "TREASURY", "COMPLIANCE_OFFICER", "ASSET_MANAGER")
  status() {
    return this.payouts.status();
  }

  /** Pays all waiting income now instead of at the next scheduled run. */
  @Post("run")
  @HttpCode(200)
  @Roles("ADMIN", "TREASURY")
  async run(@CurrentUser() user: SessionUser) {
    const run = await this.payouts.run();
    const paid = run.assets.reduce((n, a) => n + a.accounts, 0);
    await this.audit.append({
      actorWallet: user.wallet,
      actorRole: user.role,
      action: "PAYOUT_RUN_REQUESTED",
      entityType: "PAYOUTS",
      entityId: null,
      summary: run.error ? `Payout run failed: ${run.error}` : `Payout run paid ${paid} holder(s)`,
      details: { assets: run.assets.map((a) => ({ symbol: a.symbol, accounts: a.accounts, gross: a.gross })) },
    });
    return run;
  }
}
