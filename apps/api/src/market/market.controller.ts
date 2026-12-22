import { Controller, Get, Inject, Param, Query } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { IsIn, IsInt, IsNumberString, IsOptional, Matches, Max, Min } from "class-validator";

import { AuditService } from "../audit/audit.service";
import { ChainService } from "../chain/chain.service";
import { CurrentUser, Public, Roles, type SessionUser } from "../common/auth.decorators";
import { APP_CONFIG, type AppConfig } from "../config";
import { MarketService } from "./market.service";

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

class TokenParam {
  @Matches(ADDRESS)
  token: string;
}

class LimitQuery {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  limit = 50;
}

class ActivityQuery extends LimitQuery {
  @IsOptional()
  @Matches(ADDRESS)
  token?: string;

  @IsOptional()
  @Matches(ADDRESS)
  account?: string;

  @IsOptional()
  @IsNumberString()
  before?: string;
}

class RequestsQuery {
  @IsOptional()
  @Type(() => Number)
  @IsIn([0, 1, 2, 3])
  status?: number;

  @IsOptional()
  @Matches(ADDRESS)
  token?: string;
}

@ApiTags("Market and portfolio")
@Controller()
export class MarketController {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly market: MarketService,
    private readonly audit: AuditService,
    private readonly chain: ChainService,
  ) {}

  @Public()
  @Get("market/summary")
  summary() {
    return this.market.summary();
  }

  @Public()
  @Get("market/assets")
  assets() {
    return this.market.listAssets();
  }

  @Public()
  @Get("market/assets/:token")
  asset(@Param() p: TokenParam) {
    return this.market.asset(p.token);
  }

  @Public()
  @Get("market/assets/:token/valuations")
  valuations(@Param() p: TokenParam) {
    return this.market.valuations(p.token);
  }

  @Public()
  @Get("market/assets/:token/distributions")
  distributions(@Param() p: TokenParam) {
    return this.market.distributions(p.token);
  }

  /** Proof of reserves: every trustee attestation with the coverage it showed. */
  @Public()
  @Get("market/assets/:token/reserves")
  reserves(@Param() p: TokenParam) {
    return this.market.reserves(p.token);
  }

  /** Open, unexpired secondary-market orders: the order book is public, like the chain it reads. */
  @Public()
  @Get("market/assets/:token/orders")
  async orders(@Param() p: TokenParam) {
    const now = Math.floor((await this.chain.chainTime()).getTime() / 1000);
    return this.market.orderBook(p.token, now);
  }

  @Public()
  @Get("market/assets/:token/trades")
  trades(@Param() p: TokenParam, @Query() q: LimitQuery) {
    return this.market.trades(p.token, q.limit);
  }

  /** Automatic income payout runs made by the paying agent. */
  @Public()
  @Get("market/assets/:token/payouts")
  payouts(@Param() p: TokenParam) {
    return this.market.payouts(p.token);
  }

  @Public()
  @Get("market/assets/:token/transfers")
  transfers(@Param() p: TokenParam, @Query() q: LimitQuery) {
    return this.market.transfers(p.token, q.limit);
  }

  /** Cap table: restricted to staff. */
  @Get("market/assets/:token/holders")
  @Roles("ADMIN", "COMPLIANCE_OFFICER", "ASSET_MANAGER", "TREASURY")
  holders(@Param() p: TokenParam) {
    return this.market.holders(p.token);
  }

  /** On-chain events are public data; the feed is open like a block explorer. */
  @Public()
  @Get("market/activity")
  activity(@Query() q: ActivityQuery) {
    return this.market.activity(q);
  }

  /** Staff see every desk request; investors only their own. */
  @Get("market/requests")
  requests(@CurrentUser() user: SessionUser, @Query() q: RequestsQuery) {
    const account = user.role === "INVESTOR" ? user.wallet : undefined;
    return this.market.requests({ ...q, account });
  }

  @Get("portfolio")
  portfolio(@CurrentUser() user: SessionUser) {
    return this.market.portfolio(user.wallet);
  }

  /** Operations overview: totals, work queues, KYC renewals, monthly flows and audit-chain status (counts only). */
  @Get("dashboard")
  @Roles("ADMIN", "COMPLIANCE_OFFICER", "ASSET_MANAGER", "VALUATOR", "TREASURY", "TRUSTEE")
  async dashboard() {
    const now = await this.chain.now();
    const nowSeconds = Math.floor(now.getTime() / 1000);
    const [summary, pendingKyc, auditCheck, recent, flows, queues, kyc] = await Promise.all([
      this.market.summary(),
      this.market.pendingKyc(),
      this.audit.verify(),
      this.market.activity({ limit: 12 }),
      this.market.monthlyFlows(12, now),
      this.market.queueAges(),
      this.market.kycExpiry(nowSeconds, this.config.kycNoticeDays * 86_400),
    ]);
    return {
      asOf: nowSeconds,
      summary,
      pendingKyc,
      audit: auditCheck,
      recent,
      flows,
      queues,
      kyc: { ...kyc, noticeDays: this.config.kycNoticeDays },
    };
  }
}
