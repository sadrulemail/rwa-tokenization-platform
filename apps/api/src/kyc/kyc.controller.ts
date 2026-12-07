import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { IsIn, IsOptional, Matches } from "class-validator";

import { CurrentUser, Roles, type SessionUser } from "../common/auth.decorators";
import { MarketService } from "../market/market.service";
import {
  ApproveKycDto,
  DecisionReasonDto,
  ListApplicationsQuery,
  RenewKycDto,
  SubmitKycDto,
  TaxCategoryDto,
} from "./kyc.dto";
import { KycService } from "./kyc.service";

class WalletParam {
  @Matches(/^0x[0-9a-fA-F]{40}$/)
  wallet: string;
}

class RegisterQuery {
  @IsOptional()
  @IsIn(["ACTIVE", "EXPIRING", "EXPIRED", "REVOKED"])
  kycStatus?: "ACTIVE" | "EXPIRING" | "EXPIRED" | "REVOKED";
}

/** Investor side of onboarding. */
@ApiTags("Investor onboarding")
@Controller("kyc")
export class KycController {
  constructor(private readonly kyc: KycService) {}

  @Get("me")
  me(@CurrentUser() user: SessionUser) {
    return this.kyc.own(user.wallet);
  }

  @Post("applications")
  @Roles("INVESTOR")
  submit(@CurrentUser() user: SessionUser, @Body() body: SubmitKycDto) {
    return this.kyc.submit(user, body);
  }
}

/** Compliance officer review queue and investor register. */
@ApiTags("Compliance")
@Controller("compliance")
@Roles("COMPLIANCE_OFFICER", "ADMIN")
export class ComplianceController {
  constructor(
    private readonly kyc: KycService,
    private readonly market: MarketService,
  ) {}

  @Get("applications")
  list(@Query() query: ListApplicationsQuery) {
    return this.kyc.list(query.status);
  }

  @Get("applications/:id")
  get(@Param("id", ParseUUIDPipe) id: string) {
    return this.kyc.get(id);
  }

  @Post("applications/:id/approve")
  @Roles("COMPLIANCE_OFFICER")
  approve(@CurrentUser() user: SessionUser, @Param("id", ParseUUIDPipe) id: string, @Body() body: ApproveKycDto) {
    return this.kyc.approve(user, id, body);
  }

  @Post("applications/:id/reject")
  @Roles("COMPLIANCE_OFFICER")
  reject(
    @CurrentUser() user: SessionUser,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: DecisionReasonDto,
  ) {
    return this.kyc.reject(user, id, body.reason);
  }

  /** Every registered investor with KYC status (ACTIVE, EXPIRING, EXPIRED, REVOKED) and holdings. */
  @Get("investors")
  async investors(@Query() query: RegisterQuery) {
    const register = await this.kyc.register(await this.market.investorPositions(), { maskContact: false });
    return query.kycStatus ? register.filter((r) => r.kycStatus === query.kycStatus) : register;
  }

  /** Extends an approved investor's KYC in the identity registry after a periodic review. */
  @Post("investors/:wallet/renew")
  @Roles("COMPLIANCE_OFFICER")
  renew(@CurrentUser() user: SessionUser, @Param() params: WalletParam, @Body() body: RenewKycDto) {
    return this.kyc.renew(user, params.wallet, body);
  }

  /**
   * Changes the investor's withholding-tax category on the identity registry, for example after
   * the investor shows the proof of submission of return or a tax exemption certificate.
   */
  @Post("investors/:wallet/tax-category")
  @Roles("COMPLIANCE_OFFICER")
  setTaxCategory(@CurrentUser() user: SessionUser, @Param() params: WalletParam, @Body() body: TaxCategoryDto) {
    return this.kyc.setTaxCategory(user, params.wallet, body);
  }

  @Post("investors/:wallet/revoke")
  @Roles("COMPLIANCE_OFFICER")
  revoke(@CurrentUser() user: SessionUser, @Param() params: WalletParam, @Body() body: DecisionReasonDto) {
    return this.kyc.revoke(user, params.wallet, body.reason);
  }
}
