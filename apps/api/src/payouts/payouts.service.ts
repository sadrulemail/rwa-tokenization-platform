import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { SETTLEMENT_DECIMALS } from "@rwa/contracts";
import { type Address, formatUnits } from "viem";

import { AuditService } from "../audit/audit.service";
import { ChainService } from "../chain/chain.service";
import { APP_CONFIG, type AppConfig } from "../config";
import { MarketService } from "../market/market.service";

/** Most wallets paid in one transaction; larger registers are paid in several. */
export const PAYOUT_BATCH = 100;

export type PayoutAssetResult = {
  token: Address;
  symbol: string;
  accounts: number;
  gross: string;
  txHashes: string[];
};

export type PayoutRun = {
  startedAt: string;
  finishedAt: string;
  assets: PayoutAssetResult[];
  error: string | null;
};

/**
 * Automatic income payouts. On every asset that granted the platform service wallet
 * PAYING_AGENT_ROLE, finds holders with income waiting and pays them in batches: the token
 * withholds tax and sends the net amount to each wallet. Holders can still claim themselves at
 * any time; whichever comes first pays, and nothing is ever paid twice.
 */
@Injectable()
export class PayoutsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PayoutsService.name);
  private timer?: NodeJS.Timeout;
  private queue: Promise<unknown> = Promise.resolve();
  private last: PayoutRun | null = null;

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly chain: ChainService,
    private readonly market: MarketService,
    private readonly audit: AuditService,
  ) {}

  onModuleInit() {
    const seconds = this.config.payoutIntervalSeconds;
    if (seconds > 0) {
      this.timer = setInterval(() => void this.run().catch(() => undefined), seconds * 1000);
      this.timer.unref();
    }
    this.logger.log(seconds > 0 ? `Automatic payouts every ${seconds}s` : "Automatic payouts run on request only");
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** Runs one payout pass. Passes never overlap: a second call waits for the first to finish. */
  run(): Promise<PayoutRun> {
    const next = this.queue.then(() => this.pass());
    this.queue = next.catch(() => undefined);
    return next;
  }

  /** Which assets pay automatically and how much income is waiting on each. */
  async status() {
    const assets = await this.market.payableAssets();
    const rows = await Promise.all(
      assets.map(async (a) => {
        const enabled = await this.chain.isPayingAgent(a.token);
        if (!enabled) return { token: a.token, symbol: a.symbol, enabled, accountsDue: 0, due: "0" };
        const due = await this.due(a.token);
        const total = due.reduce((sum, d) => sum + d.amount, 0n);
        return { token: a.token, symbol: a.symbol, enabled, accountsDue: due.length, due: total.toString() };
      }),
    );
    return {
      payingAgent: this.chain.registrarAddress,
      intervalSeconds: this.config.payoutIntervalSeconds,
      lastRun: this.last,
      assets: rows,
    };
  }

  private async pass(): Promise<PayoutRun> {
    const startedAt = new Date().toISOString();
    const results: PayoutAssetResult[] = [];
    let error: string | null = null;
    try {
      for (const asset of await this.market.payableAssets()) {
        if (!(await this.chain.isPayingAgent(asset.token))) continue;
        const due = await this.due(asset.token);
        if (due.length === 0) continue;
        const result: PayoutAssetResult = {
          token: asset.token,
          symbol: asset.symbol,
          accounts: due.length,
          gross: due.reduce((sum, d) => sum + d.amount, 0n).toString(),
          txHashes: [],
        };
        for (let i = 0; i < due.length; i += PAYOUT_BATCH) {
          const batch = due.slice(i, i + PAYOUT_BATCH);
          const hash = await this.chain.payIncome(
            asset.token,
            batch.map((d) => d.account),
          );
          result.txHashes.push(hash);
          const gross = batch.reduce((sum, d) => sum + d.amount, 0n);
          await this.audit.append({
            actorWallet: this.chain.registrarAddress.toLowerCase(),
            actorRole: "PAYING_AGENT",
            action: "INCOME_PAID",
            entityType: "ASSET",
            entityId: asset.token,
            summary: `Paid ${formatUnits(gross, SETTLEMENT_DECIMALS)} BDT of ${asset.symbol} income (gross) to ${batch.length} holder(s)`,
            txHash: hash,
            details: { accounts: batch.map((d) => d.account), gross: gross.toString() },
          });
        }
        results.push(result);
      }
    } catch (e) {
      error = e instanceof Error ? e.message.split("\n")[0]! : String(e);
      this.logger.error(`Payout run failed: ${error}`);
    }
    const run = { startedAt, finishedAt: new Date().toISOString(), assets: results, error };
    this.last = run;
    return run;
  }

  /** Holders of the asset with income waiting, read from the token itself. */
  private async due(token: Address) {
    const candidates = (await this.market.payoutCandidates(token)).map((c) => c.account);
    const amounts = await this.chain.claimable(token, candidates);
    return candidates.map((account, i) => ({ account, amount: amounts[i]! })).filter((d) => d.amount > 0n);
  }
}
