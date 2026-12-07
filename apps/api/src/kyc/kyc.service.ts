import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import {
  countryByAlpha2,
  countryByNumeric,
  divisionByName,
  formatBdMobile,
  INVESTOR_TIERS,
  isDistrictOf,
  isNid,
  maskId,
  normaliseBdMobile,
  type Residency,
  taxCategoryFor,
  taxCategoryLabel,
} from "@rwa/contracts";
import { getAddress } from "viem";
import { In, Not, type Repository } from "typeorm";

import { AuditService } from "../audit/audit.service";
import { ChainService } from "../chain/chain.service";
import type { SessionUser } from "../common/auth.decorators";
import { PiiCipher } from "../common/pii-cipher";
import { APP_CONFIG, type AppConfig } from "../config";
import { KycApplication, type Nominee } from "../database/entities";
import type { MarketService } from "../market/market.service";
import type { ApproveKycDto, RenewKycDto, SubmitKycDto, TaxCategoryDto } from "./kyc.dto";
import { ScreeningService } from "./screening.service";

const DAY_MS = 86_400_000;
const INSTITUTIONAL = 3;

export type RegisterEntry = {
  wallet: string;
  fullName: string | null;
  email: string | null;
  country: { numeric: number; alpha2: string | null; name: string | null };
  residency: Residency | null;
  district: string | null;
  mobile: string | null;
  hasTin: boolean;
  taxCategory: number;
  tier: number;
  kycStatus: "ACTIVE" | "EXPIRING" | "EXPIRED" | "REVOKED";
  expiresAt: string;
  daysToExpiry: number;
  registeredAt: string;
  positions: number;
  value: string;
  incomeClaimed: string;
  taxWithheld: string;
  applicationId: string | null;
  approvedBy: string | null;
};

@Injectable()
export class KycService {
  private readonly cipher: PiiCipher;

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @InjectRepository(KycApplication) private readonly applications: Repository<KycApplication>,
    private readonly screening: ScreeningService,
    private readonly chain: ChainService,
    private readonly audit: AuditService,
  ) {
    this.cipher = new PiiCipher(config.piiKey);
  }

  private latest(wallet: string) {
    return this.applications.findOne({ where: { wallet: wallet.toLowerCase() }, order: { submittedAt: "DESC" } });
  }

  async statusFor(wallet: string) {
    const app = await this.latest(wallet);
    if (!app) return null;
    const expired = app.status === "APPROVED" && !!app.kycExpiresAt && app.kycExpiresAt < new Date();
    return {
      applicationId: app.id,
      status: expired ? "EXPIRED" : app.status,
      submittedAt: app.submittedAt,
      requestedTier: app.requestedTier,
      approvedTier: app.approvedTier,
      expiresAt: app.kycExpiresAt,
      decisionReason: app.status === "REJECTED" ? app.decisionReason : null,
      txHash: app.txHash,
    };
  }

  async submit(user: SessionUser, dto: SubmitKycDto) {
    if (user.role !== "INVESTOR") throw new BadRequestException("Staff wallets do not go through investor KYC");
    const current = await this.latest(user.wallet);
    if (current?.status === "SUBMITTED") throw new ConflictException("Your application is already under review");
    if (current?.status === "APPROVED" && current.kycExpiresAt && current.kycExpiresAt > new Date()) {
      throw new ConflictException("Your wallet is already verified");
    }

    const country = countryByAlpha2(dto.country)!;
    const documentNumber = dto.documentNumber.replace(/[\s-]/g, "").toUpperCase();
    const mobile = KycService.checkProfile(dto, documentNumber);
    const fingerprint = this.cipher.fingerprint(`${dto.documentType}:${documentNumber}`);
    const tinFingerprint = dto.tin ? this.cipher.fingerprint(`TIN:${dto.tin}`) : null;
    const open = In(["SUBMITTED", "APPROVED"] as const);
    const [duplicate, tinOfOtherWallet] = await Promise.all([
      this.applications.exist({ where: { documentFingerprint: fingerprint, wallet: Not(user.wallet), status: open } }),
      tinFingerprint
        ? this.applications.exist({ where: { tinFingerprint, wallet: Not(user.wallet), status: open } })
        : Promise.resolve(false),
    ]);
    const screening = this.screening.screen({
      fullName: dto.fullName,
      email: dto.email,
      dateOfBirth: dto.dateOfBirth,
      addressLine: dto.addressLine,
      countryAlpha2: country.alpha2,
      documentType: dto.documentType,
      documentNumber,
      requestedTier: dto.requestedTier,
      duplicateOfOtherWallet: duplicate,
      residency: dto.residency,
      mobile,
      hasTin: !!dto.tin,
      returnFiled: !!dto.returnFiled,
      tinOfOtherWallet,
      pepDeclared: !!dto.pepDeclared,
    });
    const optional = (value: string | undefined) => (value?.trim() ? this.cipher.encrypt(value.trim()) : null);

    const saved = await this.applications.save(
      this.applications.create({
        wallet: user.wallet,
        status: "SUBMITTED",
        fullNameEnc: this.cipher.encrypt(dto.fullName.trim()),
        emailEnc: this.cipher.encrypt(dto.email.trim().toLowerCase()),
        dateOfBirthEnc: this.cipher.encrypt(dto.dateOfBirth),
        addressEnc: this.cipher.encrypt(dto.addressLine.trim()),
        documentType: dto.documentType,
        documentNumberEnc: this.cipher.encrypt(documentNumber),
        documentFingerprint: fingerprint,
        countryAlpha2: country.alpha2,
        countryNumeric: country.numeric,
        requestedTier: dto.requestedTier,
        approvedTier: null,
        sourceOfFunds: dto.sourceOfFunds,
        screening,
        riskLevel: screening.riskLevel,
        submittedAt: new Date(),
        residency: dto.residency,
        fatherNameEnc: optional(dto.fatherName),
        motherNameEnc: optional(dto.motherName),
        mobileEnc: mobile ? this.cipher.encrypt(mobile) : null,
        occupation: dto.occupation ?? null,
        permanentAddressEnc: optional(dto.permanentAddress),
        division: dto.division ?? null,
        district: dto.district ?? null,
        tinEnc: dto.tin ? this.cipher.encrypt(dto.tin) : null,
        tinFingerprint,
        returnFiled: !!dto.tin && !!dto.returnFiled,
        boAccountEnc: dto.boAccount ? this.cipher.encrypt(dto.boAccount) : null,
        nomineesEnc: dto.nominees?.length
          ? this.cipher.encrypt(
              JSON.stringify(
                dto.nominees.map((n) => ({ name: n.name.trim(), relationship: n.relationship, sharePct: n.sharePct })),
              ),
            )
          : null,
        pepDeclared: !!dto.pepDeclared,
        taxCategory: null,
      }),
    );
    await this.audit.append({
      actorWallet: user.wallet,
      actorRole: user.role,
      action: "KYC_SUBMITTED",
      entityType: "KYC_APPLICATION",
      entityId: saved.id,
      summary: `KYC application submitted (${country.name}, ${KycService.RESIDENCY_LABEL[dto.residency]}, ${INVESTOR_TIERS[dto.requestedTier]}); screening ${screening.recommendation.toLowerCase()}`,
      details: { riskScore: screening.riskScore, riskLevel: screening.riskLevel, residency: dto.residency },
    });
    return this.view(saved, true);
  }

  static readonly RESIDENCY_LABEL: Record<Residency, string> = {
    RESIDENT: "resident",
    NRB: "non-resident Bangladeshi",
    FOREIGN: "foreign national",
  };

  /**
   * Rules that span several fields, checked on top of the DTO validation. Returns the mobile number
   * in E.164 form (null when none was given).
   */
  static checkProfile(dto: SubmitKycDto, documentNumber: string): string | null {
    const problems: string[] = [];
    const individual = dto.requestedTier !== INSTITUTIONAL;
    const inBangladesh = dto.country === "BD";

    if (dto.residency === "RESIDENT" && !inBangladesh) {
      problems.push("A resident of Bangladesh must give Bangladesh as the country of residence");
    }
    if (dto.residency !== "RESIDENT" && inBangladesh) {
      problems.push("Non-resident Bangladeshis and foreign nationals give the country they live in");
    }
    if (dto.residency === "FOREIGN" && dto.documentType !== "PASSPORT") {
      problems.push("A foreign national is identified by passport");
    }
    if (dto.residency !== "FOREIGN" && dto.documentType === "NATIONAL_ID" && !isNid(documentNumber)) {
      problems.push("A Bangladesh NID number has 10, 13 or 17 digits");
    }
    if (dto.residency === "RESIDENT" && individual && dto.documentType === "DRIVING_LICENCE") {
      problems.push("Give your NID or passport; a driving licence is not accepted as the main document");
    }

    if (dto.residency !== "FOREIGN" && individual && (!dto.fatherName?.trim() || !dto.motherName?.trim())) {
      problems.push("Give your father's and mother's names as on your NID or passport");
    }

    let mobile: string | null = null;
    if (dto.mobile?.trim()) {
      mobile = normaliseBdMobile(dto.mobile);
      if (!mobile) {
        const international = dto.mobile.replace(/[\s()-]/g, "");
        if (dto.residency === "RESIDENT" || !/^\+[1-9]\d{7,14}$/.test(international)) {
          problems.push(
            dto.residency === "RESIDENT"
              ? "Give a Bangladesh mobile number such as 01711-234567"
              : "Give the mobile number with the country code, such as +971 50 123 4567",
          );
        } else {
          mobile = international;
        }
      }
    } else if (dto.residency === "RESIDENT") {
      problems.push("A mobile number is required");
    }

    if (dto.residency === "RESIDENT") {
      if (!dto.division || !dto.district) problems.push("Give the division and district of your present address");
      else if (!isDistrictOf(dto.division, dto.district)) {
        problems.push(`${dto.district} is not a district of ${dto.division} division`);
      }
    } else if (dto.division || dto.district) {
      if (!dto.division || !dto.district || !isDistrictOf(dto.division, dto.district)) {
        problems.push("The district does not match the division");
      }
    }

    if (dto.returnFiled && !dto.tin) problems.push("Give your e-TIN together with the proof of submission of return");

    if (dto.nominees?.length) {
      const total = dto.nominees.reduce((sum, n) => sum + n.sharePct, 0);
      if (total !== 100) problems.push(`Nominee shares add up to ${total}%; they must add up to 100%`);
      if (!individual) problems.push("Nominees are for individual investors only");
    }

    if (problems.length) throw new BadRequestException(problems);
    return mobile;
  }

  /** Category suggested from the application: residency, investor type and e-TIN with proof of return. */
  static suggestedTaxCategory(app: Pick<KycApplication, "residency" | "requestedTier" | "approvedTier" | "tinEnc" | "returnFiled">) {
    return taxCategoryFor({
      residency: app.residency,
      entity: (app.approvedTier ?? app.requestedTier) === INSTITUTIONAL,
      hasTin: !!app.tinEnc,
      returnFiled: app.returnFiled,
    });
  }

  /**
   * The investor's tax details for a tax deduction certificate: name, e-TIN, residency and the
   * category on the identity registry.
   */
  async taxProfile(wallet: string) {
    const [app, category] = await Promise.all([
      this.latestApproved(wallet),
      this.chain.taxCategoryOf(getAddress(wallet)).catch(() => 0),
    ]);
    return {
      name: app ? this.cipher.decrypt(app.fullNameEnc) : null,
      tin: app?.tinEnc ? this.cipher.decrypt(app.tinEnc) : null,
      residency: app?.residency ?? null,
      country: app ? (countryByAlpha2(app.countryAlpha2)?.name ?? app.countryAlpha2) : null,
      countryCode: app?.countryAlpha2 ?? null,
      address: app ? this.cipher.decrypt(app.addressEnc) : null,
      taxCategory: category,
      taxCategoryLabel: taxCategoryLabel(category),
    };
  }

  /** Name and e-TIN per wallet, from the latest approved application, for the withholding register. */
  async taxIds(): Promise<Map<string, { name: string; tin: string | null }>> {
    const approved = await this.applications
      .createQueryBuilder("a")
      .distinctOn(["a.wallet"])
      .where("a.status IN (:...statuses)", { statuses: ["APPROVED", "REVOKED"] })
      .orderBy("a.wallet")
      .addOrderBy("a.submittedAt", "DESC")
      .getMany();
    return new Map(
      approved.map((a) => [
        a.wallet,
        { name: this.cipher.decrypt(a.fullNameEnc), tin: a.tinEnc ? this.cipher.decrypt(a.tinEnc) : null },
      ]),
    );
  }

  /**
   * Changes the withholding-tax category on the identity registry, for example when an investor
   * shows the proof of submission of return or files a tax exemption certificate.
   */
  async setTaxCategory(officer: SessionUser, wallet: string, dto: TaxCategoryDto) {
    const app = await this.latest(wallet);
    if (!app || app.status !== "APPROVED") throw new NotFoundException("No approved KYC for this wallet");
    const address = getAddress(app.wallet);
    const previous = await this.chain.taxCategoryOf(address);
    if (previous === dto.taxCategory) {
      throw new ConflictException(`The wallet is already in category ${dto.taxCategory} (${taxCategoryLabel(previous)})`);
    }
    const txHash = await this.chain.setTaxCategory(address, dto.taxCategory);
    app.taxCategory = dto.taxCategory;
    await this.applications.save(app);
    await this.audit.append({
      actorWallet: officer.wallet,
      actorRole: officer.role,
      action: "TAX_CATEGORY_CHANGED",
      entityType: "KYC_APPLICATION",
      entityId: app.id,
      summary: `Tax category of ${app.wallet}: ${taxCategoryLabel(previous)} to ${taxCategoryLabel(dto.taxCategory)}. ${dto.reason}`,
      details: { wallet: app.wallet, from: previous, to: dto.taxCategory },
      txHash,
    });
    return this.view(app, true);
  }

  async own(wallet: string) {
    const app = await this.latest(wallet);
    return app ? this.view(app, true) : null;
  }

  async list(status?: string) {
    const apps = await this.applications.find({
      where: status ? { status: status as KycApplication["status"] } : {},
      order: { submittedAt: "DESC" },
      take: 200,
    });
    return apps.map((a) => this.view(a, false));
  }

  async get(id: string) {
    return this.view(await this.find(id), true);
  }

  async approve(officer: SessionUser, id: string, dto: ApproveKycDto) {
    const app = await this.find(id);
    if (app.status !== "SUBMITTED") throw new ConflictException(`Application is ${app.status.toLowerCase()}`);
    if (app.screening.recommendation === "REJECT" && !dto.overrideReason) {
      throw new BadRequestException("Screening recommends rejection; give an override reason to approve");
    }
    // Base the expiry on whichever is later, the wall clock or the chain clock.
    const chainNow = await this.chain.chainTime();
    const base = Math.max(Date.now(), chainNow.getTime());
    const expiresAt = new Date(base + (dto.validityDays ?? this.config.kycValidityDays) * DAY_MS);
    const address = getAddress(app.wallet);
    const txHash = await this.chain.registerInvestor(address, app.countryNumeric, dto.tier, expiresAt);
    const taxCategory =
      dto.taxCategory ?? KycService.suggestedTaxCategory({ ...app, approvedTier: dto.tier });
    // A wallet that was registered before keeps its category on chain; write only a change.
    const onChain = await this.chain.taxCategoryOf(address);
    const taxTxHash = onChain === taxCategory ? null : await this.chain.setTaxCategory(address, taxCategory);

    app.status = "APPROVED";
    app.approvedTier = dto.tier;
    app.taxCategory = taxCategory;
    app.reviewedBy = officer.wallet;
    app.reviewedAt = new Date();
    app.decisionReason = dto.overrideReason ?? null;
    app.txHash = txHash;
    app.kycExpiresAt = expiresAt;
    await this.applications.save(app);
    await this.audit.append({
      actorWallet: officer.wallet,
      actorRole: officer.role,
      action: "KYC_APPROVED",
      entityType: "KYC_APPLICATION",
      entityId: app.id,
      summary: `Approved ${app.wallet} as ${INVESTOR_TIERS[dto.tier]} investor until ${expiresAt.toISOString().slice(0, 10)}; tax category: ${taxCategoryLabel(taxCategory)}`,
      details: {
        wallet: app.wallet,
        tier: dto.tier,
        country: app.countryNumeric,
        override: !!dto.overrideReason,
        taxCategory,
        taxTxHash,
      },
      txHash,
    });
    return this.view(app, true);
  }

  async reject(officer: SessionUser, id: string, reason: string) {
    const app = await this.find(id);
    if (app.status !== "SUBMITTED") throw new ConflictException(`Application is ${app.status.toLowerCase()}`);
    app.status = "REJECTED";
    app.reviewedBy = officer.wallet;
    app.reviewedAt = new Date();
    app.decisionReason = reason;
    await this.applications.save(app);
    await this.audit.append({
      actorWallet: officer.wallet,
      actorRole: officer.role,
      action: "KYC_REJECTED",
      entityType: "KYC_APPLICATION",
      entityId: app.id,
      summary: `Rejected KYC for ${app.wallet}: ${reason}`,
      details: { wallet: app.wallet },
    });
    return this.view(app, true);
  }

  async revoke(officer: SessionUser, wallet: string, reason: string) {
    const app = await this.latest(wallet);
    if (!app || app.status !== "APPROVED") throw new NotFoundException("No approved KYC for this wallet");
    const txHash = await this.chain.revokeInvestor(getAddress(app.wallet));
    app.status = "REVOKED";
    app.taxCategory = null;
    app.decisionReason = reason;
    app.reviewedBy = officer.wallet;
    app.reviewedAt = new Date();
    await this.applications.save(app);
    await this.audit.append({
      actorWallet: officer.wallet,
      actorRole: officer.role,
      action: "KYC_REVOKED",
      entityType: "KYC_APPLICATION",
      entityId: app.id,
      summary: `Revoked verification of ${app.wallet}: ${reason}`,
      details: { wallet: app.wallet },
      txHash,
    });
    return this.view(app, true);
  }

  /**
   * Periodic KYC refresh: the officer confirms the investor's file is still current and extends the
   * expiry in the identity registry. Category and country stay as approved.
   */
  async renew(officer: SessionUser, wallet: string, dto: RenewKycDto) {
    const app = await this.latest(wallet);
    if (!app || app.status !== "APPROVED") {
      throw new NotFoundException("Only an approved investor can be renewed. A revoked investor must apply again.");
    }
    const tier = app.approvedTier ?? app.requestedTier;
    const now = await this.chain.now();
    const expiresAt = new Date(now.getTime() + dto.validityDays * DAY_MS);
    const previous = app.kycExpiresAt;
    const txHash = await this.chain.registerInvestor(getAddress(app.wallet), app.countryNumeric, tier, expiresAt);
    app.kycExpiresAt = expiresAt;
    await this.applications.save(app);
    await this.audit.append({
      actorWallet: officer.wallet,
      actorRole: officer.role,
      action: "KYC_RENEWED",
      entityType: "KYC_APPLICATION",
      entityId: app.id,
      summary: `Renewed KYC of ${app.wallet} until ${expiresAt.toISOString().slice(0, 10)}: ${dto.note}`,
      details: { wallet: app.wallet, tier, previousExpiry: previous?.toISOString() ?? null },
      txHash,
    });
    return this.view(app, true);
  }

  /**
   * Investor register: every wallet in the identity registry, with the investor's name and contact
   * from their latest application, holdings, and where their KYC stands.
   */
  async register(
    positions: Awaited<ReturnType<MarketService["investorPositions"]>>,
    options: { maskContact: boolean },
  ): Promise<RegisterEntry[]> {
    const latest = await this.applications
      .createQueryBuilder("a")
      .distinctOn(["a.wallet"])
      .orderBy("a.wallet")
      .addOrderBy("a.submittedAt", "DESC")
      .getMany();
    const byWallet = new Map(latest.map((a) => [a.wallet, a]));
    const now = Math.floor((await this.chain.now()).getTime() / 1000);
    const notice = this.config.kycNoticeDays * 86_400;

    return positions.map((p) => {
      const app = byWallet.get(p.wallet);
      const expiresAt = Number(p.expiresAt);
      const kycStatus: RegisterEntry["kycStatus"] = !p.registered
        ? "REVOKED"
        : expiresAt <= now
          ? "EXPIRED"
          : expiresAt - now <= notice
            ? "EXPIRING"
            : "ACTIVE";
      const email = app ? this.cipher.decrypt(app.emailEnc) : null;
      const mobile = app?.mobileEnc ? this.cipher.decrypt(app.mobileEnc) : null;
      return {
        wallet: p.wallet,
        fullName: app ? this.cipher.decrypt(app.fullNameEnc) : null,
        email: email && options.maskContact ? email.replace(/^(.).*(@.*)$/, "$1•••$2") : email,
        country: { numeric: p.country, alpha2: countryByNumeric(p.country)?.alpha2 ?? null, name: countryByNumeric(p.country)?.name ?? null },
        residency: app?.residency ?? null,
        district: app?.district ?? null,
        mobile: mobile ? (options.maskContact ? maskId(mobile, 3) : formatBdMobile(mobile)) : null,
        hasTin: !!app?.tinEnc,
        taxCategory: p.taxCategory,
        tier: p.tier,
        kycStatus,
        expiresAt: p.expiresAt,
        daysToExpiry: Math.floor((expiresAt - now) / 86_400),
        registeredAt: p.registeredAt,
        positions: p.positions,
        value: p.value,
        incomeClaimed: p.incomeClaimed,
        taxWithheld: p.taxWithheld,
        applicationId: app?.id ?? null,
        approvedBy: app?.reviewedBy ?? null,
      };
    });
  }

  /** Latest application that was approved, including one revoked later (for past income years). */
  private latestApproved(wallet: string) {
    return this.applications.findOne({
      where: { wallet: wallet.toLowerCase(), status: In(["APPROVED", "REVOKED"] as const) },
      order: { submittedAt: "DESC" },
    });
  }

  private async find(id: string) {
    const app = await this.applications.findOneBy({ id });
    if (!app) throw new NotFoundException("Application not found");
    return app;
  }

  /** Decrypts for the owner and reviewers. List views mask the e-mail and document number. */
  private view(app: KycApplication, full: boolean) {
    const email = this.cipher.decrypt(app.emailEnc);
    const documentNumber = this.cipher.decrypt(app.documentNumberEnc);
    const decrypt = (value: string | null) => (value ? this.cipher.decrypt(value) : null);
    const mobile = decrypt(app.mobileEnc);
    const tin = decrypt(app.tinEnc);
    const boAccount = decrypt(app.boAccountEnc);
    const nominees = app.nomineesEnc ? (JSON.parse(this.cipher.decrypt(app.nomineesEnc)) as Nominee[]) : [];
    return {
      id: app.id,
      wallet: app.wallet,
      status: app.status,
      fullName: this.cipher.decrypt(app.fullNameEnc),
      email: full ? email : email.replace(/^(.).*(@.*)$/, "$1•••$2"),
      dateOfBirth: full ? this.cipher.decrypt(app.dateOfBirthEnc) : null,
      addressLine: full ? this.cipher.decrypt(app.addressEnc) : null,
      documentType: app.documentType,
      documentNumber: full ? documentNumber : maskId(documentNumber, 3),
      country: { alpha2: app.countryAlpha2, numeric: app.countryNumeric, name: countryByAlpha2(app.countryAlpha2)?.name },
      residency: app.residency,
      fatherName: full ? decrypt(app.fatherNameEnc) : null,
      motherName: full ? decrypt(app.motherNameEnc) : null,
      mobile: mobile ? (full ? formatBdMobile(mobile) : maskId(mobile, 3)) : null,
      occupation: app.occupation,
      permanentAddress: full ? decrypt(app.permanentAddressEnc) : null,
      division: app.division,
      divisionBn: app.division ? (divisionByName(app.division)?.nameBn ?? null) : null,
      district: app.district,
      tin: tin ? (full ? tin : maskId(tin, 3)) : null,
      returnFiled: app.returnFiled,
      boAccount: boAccount ? (full ? boAccount : maskId(boAccount, 4)) : null,
      nominees: full ? nominees : nominees.map((n) => ({ ...n, name: n.name.replace(/^(\S)\S*/, "$1.") })),
      pepDeclared: app.pepDeclared,
      taxCategory: app.taxCategory,
      suggestedTaxCategory: KycService.suggestedTaxCategory(app),
      requestedTier: app.requestedTier,
      approvedTier: app.approvedTier,
      sourceOfFunds: app.sourceOfFunds,
      screening: app.screening,
      riskLevel: app.riskLevel,
      submittedAt: app.submittedAt,
      reviewedBy: app.reviewedBy,
      reviewedAt: app.reviewedAt,
      decisionReason: app.decisionReason,
      txHash: app.txHash,
      expiresAt: app.kycExpiresAt,
    };
  }
}
