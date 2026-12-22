import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { InjectRepository } from "@nestjs/typeorm";
import {
  ASSET_CLASSES,
  BD_DIVISIONS,
  FISCAL_YEAR_PATTERN,
  isDistrictOf,
  PLAN_AUTHORITIES,
  SHARIAH_STRUCTURES,
} from "@rwa/contracts";
import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  Min,
  ValidateNested,
} from "class-validator";
import type { Repository } from "typeorm";
import { keccak256, toHex } from "viem";

import { canonicalJson } from "../audit/audit-hash";
import { AuditService } from "../audit/audit.service";
import { CurrentUser, Public, Roles, type SessionUser } from "../common/auth.decorators";
import { APP_CONFIG, type AppConfig } from "../config";
import { AssetProfile, type PropertyRecord, type ShariahDetails } from "../database/entities";

const REAL_ESTATE = 0;

class DocumentDto {
  @IsString()
  @Length(2, 120)
  name: string;

  @Matches(/^[0-9a-f]{64}$/)
  sha256: string;
}

/** The Islamic finance structure and the Shariah board that certified it. */
class ShariahDto {
  @IsIn(SHARIAH_STRUCTURES.map((s) => s.id))
  structure: string;

  @IsString()
  @Length(2, 160)
  board: string;

  /** Reference of the board's certificate (fatwa). */
  @IsOptional()
  @IsString()
  @Length(2, 80)
  certificateRef?: string;
}

/** Land and building record of a property in Bangladesh, as in the record of rights (khatian). */
class PropertyDto {
  @IsIn(BD_DIVISIONS.map((d) => d.name))
  division: string;

  @IsString()
  @Length(2, 24)
  district: string;

  /** Upazila or thana. */
  @IsString()
  @Length(2, 60)
  upazila: string;

  @IsOptional()
  @IsString()
  @Length(1, 80)
  mouza?: string;

  /** Khatian (record of rights) number, with the survey if known: "RS 123, BS 456". */
  @IsOptional()
  @IsString()
  @Length(1, 80)
  khatian?: string;

  /** Dag (plot) number. */
  @IsOptional()
  @IsString()
  @Length(1, 80)
  dag?: string;

  /** Land area in decimals (শতাংশ): a hundredth of an acre. */
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0.01)
  @Max(1_000_000)
  landDecimals?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50_000_000)
  floorAreaSqft?: number;

  @IsOptional()
  @IsIn(PLAN_AUTHORITIES)
  planAuthority?: string;

  @IsOptional()
  @IsString()
  @Length(2, 80)
  planApprovalRef?: string;

  /** Mutation (namjari) case number. */
  @IsOptional()
  @IsString()
  @Length(2, 80)
  mutationRef?: string;

  /** Last fiscal year the land development tax was paid for, "2026-27". */
  @IsOptional()
  @Matches(FISCAL_YEAR_PATTERN, { message: "landTaxPaidTo must be a fiscal year such as 2026-27" })
  landTaxPaidTo?: string;
}

class CreateProfileDto {
  @IsString()
  @Length(3, 120)
  name: string;

  @Type(() => Number)
  @IsInt()
  @IsIn([0, 1, 2, 3])
  assetClass: number;

  @IsString()
  @Length(2, 160)
  location: string;

  @IsString()
  @Length(20, 4000)
  description: string;

  @IsArray()
  @ArrayMaxSize(8)
  @IsString({ each: true })
  @Length(2, 140, { each: true })
  highlights: string[];

  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => DocumentDto)
  documents: DocumentDto[];

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(5000)
  targetYieldBps?: number;

  @IsOptional()
  @IsIn(["Monthly", "Quarterly", "Semi-annual", "Annual"])
  distributionFrequency?: string;

  /** Bangla name, location, description and highlights, shown when the investor reads in Bangla. */
  @IsOptional()
  @IsString()
  @Length(2, 160)
  nameBn?: string;

  @IsOptional()
  @IsString()
  @Length(2, 200)
  locationBn?: string;

  @IsOptional()
  @IsString()
  @Length(20, 6000)
  descriptionBn?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(8)
  @IsString({ each: true })
  @Length(2, 200, { each: true })
  highlightsBn?: string[];

  /** Set when the asset is structured to comply with Shariah. */
  @IsOptional()
  @ValidateNested()
  @Type(() => ShariahDto)
  shariah?: ShariahDto;

  /** Real estate only. */
  @IsOptional()
  @ValidateNested()
  @Type(() => PropertyDto)
  property?: PropertyDto;
}

/**
 * Off-chain asset descriptions. The asset manager creates a profile first, then passes the returned
 * metadata URI and document hash to AssetFactory.createAsset from their wallet.
 */
@ApiTags("Asset profiles")
@Controller()
export class AssetsController {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @InjectRepository(AssetProfile) private readonly profiles: Repository<AssetProfile>,
    private readonly audit: AuditService,
  ) {}

  @Post("assets/profiles")
  @Roles("ASSET_MANAGER")
  async create(@CurrentUser() user: SessionUser, @Body() dto: CreateProfileDto) {
    if (dto.property && dto.assetClass !== REAL_ESTATE) {
      throw new BadRequestException("A land and building record is for real estate only");
    }
    if (dto.property && !isDistrictOf(dto.property.division, dto.property.district)) {
      throw new BadRequestException(`${dto.property.district} is not a district of ${dto.property.division} division`);
    }
    const documentHash = keccak256(toHex(canonicalJson(dto.documents)));
    const shariah: ShariahDetails | null = dto.shariah
      ? { structure: dto.shariah.structure, board: dto.shariah.board.trim(), certificateRef: dto.shariah.certificateRef ?? null }
      : null;
    const property: PropertyRecord | null = dto.property
      ? {
          division: dto.property.division,
          district: dto.property.district,
          upazila: dto.property.upazila.trim(),
          mouza: dto.property.mouza ?? null,
          khatian: dto.property.khatian ?? null,
          dag: dto.property.dag ?? null,
          landDecimals: dto.property.landDecimals ?? null,
          floorAreaSqft: dto.property.floorAreaSqft ?? null,
          planAuthority: dto.property.planAuthority ?? null,
          planApprovalRef: dto.property.planApprovalRef ?? null,
          mutationRef: dto.property.mutationRef ?? null,
          landTaxPaidTo: dto.property.landTaxPaidTo ?? null,
        }
      : null;
    const profile = await this.profiles.save(
      this.profiles.create({
        name: dto.name,
        assetClass: dto.assetClass,
        location: dto.location,
        description: dto.description,
        highlights: dto.highlights,
        documents: dto.documents,
        targetYieldBps: dto.targetYieldBps ?? null,
        distributionFrequency: dto.distributionFrequency ?? null,
        nameBn: dto.nameBn?.trim() || null,
        locationBn: dto.locationBn?.trim() || null,
        descriptionBn: dto.descriptionBn?.trim() || null,
        highlightsBn: dto.highlightsBn ?? [],
        shariah,
        property,
        documentHash,
        createdBy: user.wallet,
      }),
    );
    await this.audit.append({
      actorWallet: user.wallet,
      actorRole: user.role,
      action: "ASSET_PROFILE_CREATED",
      entityType: "ASSET_PROFILE",
      entityId: profile.id,
      summary: `Prepared asset profile "${profile.name}" (${ASSET_CLASSES[profile.assetClass]}${shariah ? ", Shariah-compliant" : ""})`,
      details: { documentHash, documents: dto.documents.length, shariah: shariah?.structure ?? null },
    });
    return { ...profile, metadataURI: this.metadataUri(profile.id) };
  }

  @Public()
  @Get("assets/profiles/:id")
  async get(@Param("id", ParseUUIDPipe) id: string) {
    const profile = await this.profiles.findOneBy({ id });
    if (!profile) throw new NotFoundException("Asset profile not found");
    return { ...profile, metadataURI: this.metadataUri(profile.id) };
  }

  /** ERC-721 metadata for the deed NFT (AssetRegistry.tokenURI). */
  @Public()
  @Get("metadata/:id")
  async metadata(@Param("id", ParseUUIDPipe) id: string) {
    const p = await this.profiles.findOneBy({ id });
    if (!p) throw new NotFoundException("Asset profile not found");
    const slug = ["real-estate", "private-credit", "investment-fund", "bond"][p.assetClass];
    return {
      name: p.name,
      ...(p.nameBn ? { name_bn: p.nameBn } : {}),
      description: p.description,
      image: `${this.config.webOrigin}/asset-classes/${slug}.svg`,
      external_url: this.config.webOrigin,
      attributes: [
        { trait_type: "Asset class", value: ASSET_CLASSES[p.assetClass] },
        { trait_type: "Location", value: p.location },
        ...(p.targetYieldBps != null
          ? [{ trait_type: "Target yield", value: `${(p.targetYieldBps / 100).toFixed(2)}%` }]
          : []),
        ...(p.distributionFrequency ? [{ trait_type: "Distributions", value: p.distributionFrequency }] : []),
        ...(p.shariah
          ? [
              {
                trait_type: "Shariah structure",
                value: SHARIAH_STRUCTURES.find((s) => s.id === p.shariah!.structure)?.label ?? p.shariah.structure,
              },
              { trait_type: "Shariah board", value: p.shariah.board },
            ]
          : []),
        ...(p.property
          ? [
              { trait_type: "District", value: p.property.district },
              ...(p.property.landDecimals != null
                ? [{ trait_type: "Land (decimals)", value: p.property.landDecimals, display_type: "number" }]
                : []),
              ...(p.property.floorAreaSqft != null
                ? [{ trait_type: "Floor area (sq ft)", value: p.property.floorAreaSqft, display_type: "number" }]
                : []),
            ]
          : []),
      ],
      documents: p.documents,
      document_hash: p.documentHash,
    };
  }

  private metadataUri(id: string) {
    return `${this.config.publicApiUrl}/metadata/${id}`;
  }
}
