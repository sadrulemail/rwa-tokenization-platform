import { Body, Controller, Get, Post, Query } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { IsIn, IsInt, IsNumberString, IsOptional, IsString, Length, Matches, Max, Min } from "class-validator";

import { CurrentUser, Roles, type SessionUser } from "../common/auth.decorators";
import { DAY_PATTERN, window } from "../common/dates";
import { AuditService } from "./audit.service";

/** On-chain actions the web app reports after the user's wallet confirms them. */
export const ONCHAIN_ACTIONS = [
  "ASSET_CREATED",
  "ALLOCATION_PROPOSED",
  "REQUEST_APPROVED",
  "REQUEST_REJECTED",
  "REQUEST_CANCELLED",
  "SUBSCRIPTION_REQUESTED",
  "REDEMPTION_REQUESTED",
  "VALUATION_UPDATED",
  "INCOME_DEPOSITED",
  "INCOME_CLAIMED",
  "WALLET_FROZEN",
  "WALLET_UNFROZEN",
  "FORCED_TRANSFER",
  "WALLET_RECOVERED",
  "ASSET_PAUSED",
  "ASSET_UNPAUSED",
  "COMPLIANCE_RULES_UPDATED",
  "COUNTRY_RESTRICTION_UPDATED",
  "ASSET_STATUS_CHANGED",
  "SHARES_TRANSFERRED",
  "WITHHOLDING_RATES_UPDATED",
  "TAX_COLLECTOR_UPDATED",
  "TAX_DEFAULTS_UPDATED",
] as const;

class RecordOnchainDto {
  @IsIn(ONCHAIN_ACTIONS)
  action: string;

  @Matches(/^0x[0-9a-fA-F]{64}$/)
  txHash: string;

  @IsString()
  @Length(1, 32)
  entityType: string;

  @IsOptional()
  @IsString()
  @Length(1, 128)
  entityId?: string;

  @IsString()
  @Length(1, 500)
  summary: string;
}

class ListAuditQuery {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit = 50;

  @IsOptional()
  @IsNumberString()
  before?: string;

  @IsOptional()
  @IsString()
  entityType?: string;

  @IsOptional()
  @Matches(/^0x[0-9a-fA-F]{40}$/)
  actor?: string;

  @IsOptional()
  @Matches(/^[A-Z_]{2,64}$/)
  action?: string;

  /** First day (Dhaka), "YYYY-MM-DD". */
  @IsOptional()
  @Matches(DAY_PATTERN)
  from?: string;

  /** Last day (Dhaka), inclusive. */
  @IsOptional()
  @Matches(DAY_PATTERN)
  to?: string;
}

@ApiTags("Audit trail")
@Controller("audit")
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Post("onchain")
  record(@CurrentUser() user: SessionUser, @Body() body: RecordOnchainDto) {
    return this.audit.recordOnchain(user, body);
  }

  @Get()
  @Roles("ADMIN", "COMPLIANCE_OFFICER")
  list(@Query() query: ListAuditQuery) {
    const { from, to, ...rest } = query;
    return this.audit.list({ ...rest, ...window(from, to) });
  }

  /** Action names in the log, for filter menus. */
  @Get("actions")
  @Roles("ADMIN", "COMPLIANCE_OFFICER")
  actions() {
    return this.audit.actions();
  }

  @Get("verify")
  @Roles("ADMIN", "COMPLIANCE_OFFICER")
  verify() {
    return this.audit.verify();
  }
}
