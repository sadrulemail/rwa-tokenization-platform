import { Controller, Get, Global, Module, ServiceUnavailableException } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { ConfigModule } from "@nestjs/config";
import { APP_GUARD } from "@nestjs/core";
import { JwtModule } from "@nestjs/jwt";
import { SkipThrottle, ThrottlerGuard, ThrottlerModule } from "@nestjs/throttler";
import { InjectDataSource, TypeOrmModule } from "@nestjs/typeorm";
import { DataSource, type DataSourceOptions } from "typeorm";

import { AssetsController } from "./assets/assets.controller";
import { AuditController } from "./audit/audit.controller";
import { AuditService } from "./audit/audit.service";
import { AuthController } from "./auth/auth.controller";
import { AuthService } from "./auth/auth.service";
import { ChainService } from "./chain/chain.service";
import { Public } from "./common/auth.decorators";
import { JwtAuthGuard, RolesGuard } from "./common/auth.guards";
import { APP_CONFIG, type AppConfig, loadConfig } from "./config";
import { ENTITIES } from "./database/entities";
import { InitialSchema1762300000000 } from "./database/migrations/1762300000000-InitialSchema";
import { BangladeshProfile1765100000000 } from "./database/migrations/1765100000000-BangladeshProfile";
import { BondAssetClass1766400000000 } from "./database/migrations/1766400000000-BondAssetClass";
import { ComplianceController, KycController } from "./kyc/kyc.controller";
import { KycService } from "./kyc/kyc.service";
import { ScreeningService } from "./kyc/screening.service";
import { MarketController } from "./market/market.controller";
import { MarketService } from "./market/market.service";
import { PayoutsController } from "./payouts/payouts.controller";
import { PayoutsService } from "./payouts/payouts.service";
import { ReportsController } from "./reports/reports.controller";
import { StatementsController } from "./statements/statements.controller";
import { StatementsService } from "./statements/statements.service";
import { VERSION } from "./version";

@Global()
@Module({
  providers: [{ provide: APP_CONFIG, useFactory: () => loadConfig() }],
  exports: [APP_CONFIG],
})
class AppConfigModule {}

@ApiTags("Health")
@Controller("health")
class HealthController {
  constructor(
    private readonly chain: ChainService,
    private readonly market: MarketService,
    @InjectDataSource() private readonly db: DataSource,
  ) {}

  /** Liveness: the process is up. Reports the chain head when the RPC answers. */
  @Public()
  @SkipThrottle()
  @Get()
  async health() {
    const block = await this.chain.publicClient.getBlockNumber().catch(() => null);
    return { status: "ok", version: VERSION, chainId: this.chain.chain.id, block: block?.toString() ?? null };
  }

  /** Readiness: database, chain RPC and indexer tables all answer. 503 otherwise, for load balancers. */
  @Public()
  @SkipThrottle()
  @Get("ready")
  async ready() {
    const check = async (fn: () => Promise<unknown>) => {
      try {
        await fn();
        return "ok";
      } catch (error) {
        return (error as Error).message.split("\n")[0] ?? "failed";
      }
    };
    const checks = {
      database: await check(() => this.db.query("SELECT 1")),
      chain: await check(() => this.chain.publicClient.getBlockNumber()),
      indexer: await check(() => this.market.rows(`SELECT 1 FROM ${this.market.s}.asset LIMIT 1`)),
    };
    const ready = Object.values(checks).every((c) => c === "ok");
    if (!ready) throw new ServiceUnavailableException({ status: "unavailable", checks });
    return { status: "ready", version: VERSION, checks };
  }
}

export function databaseOptions(config: AppConfig): DataSourceOptions {
  return {
    type: "postgres",
    url: config.databaseUrl,
    schema: "app",
    entities: ENTITIES,
    migrations: [InitialSchema1762300000000, BangladeshProfile1765100000000, BondAssetClass1766400000000],
    migrationsTableName: "migrations",
    synchronize: false,
    logging: ["error"],
  };
}

@Module({
  imports: [
    ConfigModule.forRoot({ envFilePath: [".env", "../../.env"], isGlobal: true }),
    AppConfigModule,
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 300 }]),
    JwtModule.registerAsync({
      global: true,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) => ({
        secret: config.jwtSecret,
        signOptions: { expiresIn: config.jwtTtl as `${number}h` },
      }),
    }),
    TypeOrmModule.forRootAsync({
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) => databaseOptions(config),
      // Create the app schema before TypeORM's migrations table, then migrate.
      dataSourceFactory: async (options) => {
        const ds = await new DataSource(options!).initialize();
        await ds.query("CREATE SCHEMA IF NOT EXISTS app");
        await ds.runMigrations({ transaction: "each" });
        return ds;
      },
    }),
    TypeOrmModule.forFeature(ENTITIES),
  ],
  controllers: [
    HealthController,
    AuthController,
    KycController,
    ComplianceController,
    AuditController,
    MarketController,
    AssetsController,
    StatementsController,
    ReportsController,
    PayoutsController,
  ],
  providers: [
    ChainService,
    AuditService,
    AuthService,
    ScreeningService,
    KycService,
    MarketService,
    StatementsService,
    PayoutsService,
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})
export class AppModule {}
