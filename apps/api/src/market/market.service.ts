import { Inject, Injectable, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { InjectDataSource } from "@nestjs/typeorm";
import { DataSource } from "typeorm";
import { dhakaDay, dhakaDayStart, MARKET } from "@rwa/contracts";

import { APP_CONFIG, type AppConfig } from "../config";

const camel = (s: string) => s.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
const toCamel = <T = Record<string, unknown>>(row: Record<string, unknown>): T =>
  Object.fromEntries(Object.entries(row).map(([k, v]) => [camel(k), v])) as T;

/**
 * Read models over the indexer's tables (written by Ponder) joined with off-chain profiles.
 * Amounts stay as decimal strings: shares have 18 decimals, stablecoin 6.
 */
@Injectable()
export class MarketService {
  /** Quoted name of the indexer's views schema, safe to put in SQL. */
  readonly s: string;

  constructor(
    @Inject(APP_CONFIG) config: AppConfig,
    @InjectDataSource() private readonly db: DataSource,
  ) {
    if (!/^[a-z_][a-z0-9_]*$/.test(config.indexerSchema)) throw new Error("Invalid INDEXER_SCHEMA");
    this.s = `"${config.indexerSchema}"`;
  }

  /** Runs a query and returns rows with camelCase keys. */
  async rows<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
    try {
      const result: Record<string, unknown>[] = await this.db.query(sql, params);
      return result.map((r) => toCamel<T>(r));
    } catch (error) {
      if ((error as { code?: string }).code === "42P01") {
        throw new ServiceUnavailableException("The indexer has not created its tables yet. Start it with pnpm dev.");
      }
      throw error;
    }
  }

  private assetSelect(where = "") {
    return `
      SELECT a.token, a.asset_id::text, a.compliance, a.name, a.symbol, a.asset_class, a.jurisdiction,
             a.metadata_uri, a.document_hash, a.custodian, a.status, a.paused,
             a.max_supply::text, a.total_supply::text, a.holder_count, a.nav_per_share::text,
             a.asset_value::text, a.valuation_at::text, a.valuation_report_hash,
             a.income_deposited::text, a.income_claimed::text, a.tax_withheld::text, a.distribution_count,
             a.created_at::text, a.created_tx,
             floor(a.total_supply * a.nav_per_share / 1e18)::numeric(78,0)::text AS market_value,
             a.maturity_date::text, a.coupon_bps, a.coupon_months, a.par_value::text, a.principal_repaid::text,
             a.nav_feed, a.max_valuation_age::text, a.max_nav_change_bps,
             a.redemption_closed, a.redemption_fee_bps, a.redemption_notice::text, a.redemption_fees::text,
             a.reserves::text, a.reserves_as_of::text, a.reserve_attestations, a.reserve_max_age::text,
             a.reserve_min_coverage_bps,
             CASE WHEN a.reserves IS NULL OR a.total_supply = 0 THEN NULL
                  ELSE floor(a.reserves * 10000 / (a.total_supply * a.nav_per_share / 1e18))::int END AS coverage_bps,
             a.market_halted, a.market_band_bps, a.last_trade_price::text, a.last_trade_at::text, a.trade_count,
             a.trade_volume::text,
             p.id AS profile_id, p.location, p.description, p.highlights, p.documents,
             p.target_yield_bps, p.distribution_frequency, p.name_bn, p.location_bn, p.description_bn,
             p.highlights_bn, p.shariah, p.property,
             r.min_tier, r.max_holders::text, r.lockup_until::text, r.max_balance::text, r.blocked_countries,
             first_nav.nav_per_share::text AS initial_nav_per_share
        FROM ${this.s}.asset a
        LEFT JOIN app.asset_profile p ON p.id::text = split_part(a.metadata_uri, '/metadata/', 2)
        LEFT JOIN ${this.s}.compliance_rules r ON r.compliance = a.compliance
        LEFT JOIN LATERAL (
          SELECT v.nav_per_share FROM ${this.s}.valuation v
           WHERE v.token = a.token ORDER BY v.timestamp, v.block_number LIMIT 1
        ) first_nav ON true
        ${where}
       ORDER BY a.asset_id`;
  }

  async summary() {
    const [totals] = await this.rows<Record<string, string | number>>(`
      SELECT count(*)::int AS assets,
             coalesce(sum(floor(total_supply * nav_per_share / 1e18)), 0)::numeric(78,0)::text AS market_value,
             coalesce(sum(asset_value), 0)::text AS asset_value,
             coalesce(sum(income_deposited), 0)::text AS income_distributed,
             coalesce(sum(holder_count), 0)::int AS holder_positions
        FROM ${this.s}.asset`);
    const [counts] = await this.rows<Record<string, number>>(`
      SELECT (SELECT count(*)::int FROM ${this.s}.investor WHERE registered) AS investors,
             (SELECT count(*)::int FROM ${this.s}.desk_request WHERE status = 0) AS pending_requests,
             (SELECT count(*)::int FROM ${this.s}.share_transfer) AS transfers,
             (SELECT count(*)::int FROM ${this.s}.market_order WHERE status = 0) AS open_orders,
             (SELECT count(*)::int FROM ${this.s}.trade) AS trades`);
    return { ...totals, ...counts };
  }

  listAssets() {
    return this.rows(this.assetSelect());
  }

  async asset(token: string) {
    const [row] = await this.rows(this.assetSelect("WHERE a.token = $1"), [token.toLowerCase()]);
    if (!row) throw new NotFoundException("Asset not found");
    return row;
  }

  valuations(token: string) {
    return this.rows(
      `SELECT nav_per_share::text, asset_value::text, report_hash, timestamp::text, tx_hash
         FROM ${this.s}.valuation WHERE token = $1 ORDER BY timestamp, block_number`,
      [token.toLowerCase()],
    );
  }

  distributions(token: string) {
    return this.rows(
      `SELECT distribution_id::text, amount::text, total_supply::text, statement_hash, timestamp::text, tx_hash
         FROM ${this.s}.distribution WHERE token = $1 ORDER BY timestamp DESC`,
      [token.toLowerCase()],
    );
  }

  /** Trustee attestations of the reserves behind an asset, newest first. */
  reserves(token: string) {
    return this.rows(
      `SELECT round::text, reserves::text, as_of::text, report_hash, attestor, liabilities::text, coverage_bps,
              timestamp::text, tx_hash
         FROM ${this.s}.reserve_attestation WHERE token = $1 ORDER BY round DESC`,
      [token.toLowerCase()],
    );
  }

  /** Open orders that have not expired at `now`, best prices first, for the order book. */
  orderBook(token: string, now: number) {
    return this.rows(
      `SELECT o.id::text, o.side, o.maker, o.shares::text, o.filled::text, (o.shares - o.filled)::text AS remaining,
              o.price::text, o.expires_at::text, o.created_at::text
         FROM ${this.s}.market_order o
        WHERE o.token = $1 AND o.status = 0 AND o.expires_at > $2
        ORDER BY o.side, CASE WHEN o.side = 0 THEN o.price END ASC, CASE WHEN o.side = 1 THEN o.price END DESC, o.id`,
      [token.toLowerCase(), now],
    );
  }

  trades(token: string, limit: number) {
    return this.rows(
      `SELECT order_id::text, seller, buyer, shares::text, price::text, value::text, fee::text, timestamp::text, tx_hash
         FROM ${this.s}.trade WHERE token = $1 ORDER BY timestamp DESC, id DESC LIMIT $2`,
      [token.toLowerCase(), limit],
    );
  }

  /** Automatic payout runs for an asset. */
  payouts(token: string) {
    return this.rows(
      `SELECT paying_agent, accounts, gross::text, tax::text, timestamp::text, tx_hash
         FROM ${this.s}.income_payout WHERE token = $1 ORDER BY timestamp DESC LIMIT 100`,
      [token.toLowerCase()],
    );
  }

  /** Wallets that may have income waiting on an asset: every holder, past or present, not frozen. */
  payoutCandidates(token: string) {
    return this.rows<{ account: `0x${string}` }>(
      `SELECT account FROM ${this.s}.holding WHERE token = $1 AND NOT frozen ORDER BY account`,
      [token.toLowerCase()],
    );
  }

  /** Listed assets that are not paused, for the payout run. */
  payableAssets() {
    return this.rows<{ token: `0x${string}`; symbol: string }>(
      `SELECT token, symbol FROM ${this.s}.asset WHERE status = 0 AND NOT paused ORDER BY asset_id`,
    );
  }

  transfers(token: string, limit: number) {
    return this.rows(
      `SELECT id, from_account, to_account, amount::text, kind, timestamp::text, tx_hash
         FROM ${this.s}.share_transfer WHERE token = $1 ORDER BY timestamp DESC, id DESC LIMIT $2`,
      [token.toLowerCase(), limit],
    );
  }

  holders(token: string) {
    return this.rows(
      `SELECT h.account, h.balance::text, h.locked::text, h.frozen, h.frozen_tokens::text, h.income_claimed::text,
              h.tax_withheld::text, h.first_acquired_at::text, i.country, i.tier, i.tax_category,
              i.expires_at::text, i.registered
         FROM ${this.s}.holding h
         LEFT JOIN ${this.s}.investor i ON i.wallet = h.account
        WHERE h.token = $1 AND h.balance > 0
        ORDER BY h.balance DESC`,
      [token.toLowerCase()],
    );
  }

  activity(params: { token?: string; account?: string; limit: number; before?: string }) {
    const where: string[] = [];
    const args: unknown[] = [];
    if (params.token) where.push(`x.token = $${args.push(params.token.toLowerCase())}`);
    if (params.account) {
      const i = args.push(params.account.toLowerCase());
      where.push(`(x.account = $${i} OR x.sender = $${i})`);
    }
    if (params.before) where.push(`x.timestamp < $${args.push(params.before)}`);
    const limit = args.push(params.limit);
    return this.rows(
      `SELECT x.id, x.timestamp::text, x.block_number::text, x.tx_hash, x.sender, x.contract, x.event,
              x.token, x.account, x.data, a.symbol, a.name AS asset_name
         FROM ${this.s}.activity x
         LEFT JOIN ${this.s}.asset a ON a.token = x.token
        ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
        ORDER BY x.timestamp DESC, x.block_number DESC, x.log_index DESC
        LIMIT $${limit}`,
      args,
    );
  }

  requests(params: { status?: number; account?: string; token?: string }) {
    const where: string[] = [];
    const args: unknown[] = [];
    if (params.status !== undefined) where.push(`r.status = $${args.push(params.status)}`);
    if (params.account) where.push(`r.account = $${args.push(params.account.toLowerCase())}`);
    if (params.token) where.push(`r.token = $${args.push(params.token.toLowerCase())}`);
    return this.rows(
      `SELECT r.id::text, r.kind, r.status, r.token, r.account, r.requested_by, r.amount::text,
              r.minimum_out::text, r.settled::text, r.fee::text, r.reason, r.decided_by, r.created_at::text,
              r.decided_at::text, r.created_tx, r.decided_tx, a.name AS asset_name, a.symbol,
              a.nav_per_share::text
         FROM ${this.s}.desk_request r
         JOIN ${this.s}.asset a ON a.token = r.token
        ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
        ORDER BY r.id DESC LIMIT 200`,
      args,
    );
  }

  async portfolio(wallet: string) {
    const holdings = await this.rows(
      `SELECT h.token, a.name, a.symbol, a.asset_class, h.balance::text, h.locked::text, h.frozen,
              h.frozen_tokens::text, h.income_claimed::text, h.tax_withheld::text, a.nav_per_share::text,
              a.valuation_at::text, a.maturity_date::text, a.par_value::text,
              floor(h.balance * a.nav_per_share / 1e18)::numeric(78,0)::text AS value,
              h.first_acquired_at::text
         FROM ${this.s}.holding h JOIN ${this.s}.asset a ON a.token = h.token
        WHERE h.account = $1 AND (h.balance > 0 OR h.income_claimed > 0)
        ORDER BY value DESC`,
      [wallet.toLowerCase()],
    );
    const [identity] = await this.rows(
      `SELECT registered, country, tier, tax_category, expires_at::text FROM ${this.s}.investor WHERE wallet = $1`,
      [wallet.toLowerCase()],
    );
    const claims = await this.rows(
      `SELECT c.token, a.symbol, c.amount::text, c.tax::text, c.automatic, c.timestamp::text, c.tx_hash
         FROM ${this.s}.income_claim c JOIN ${this.s}.asset a ON a.token = c.token
        WHERE c.account = $1 ORDER BY c.timestamp DESC LIMIT 50`,
      [wallet.toLowerCase()],
    );
    const orders = await this.rows(
      `SELECT o.id::text, o.side, o.status, o.token, a.symbol, o.shares::text, o.filled::text, o.price::text,
              o.expires_at::text, o.created_at::text
         FROM ${this.s}.market_order o JOIN ${this.s}.asset a ON a.token = o.token
        WHERE o.maker = $1 AND o.status = 0 ORDER BY o.id DESC`,
      [wallet.toLowerCase()],
    );
    const trades = await this.rows(
      `SELECT t.order_id::text, t.token, a.symbol, t.seller, t.buyer, t.shares::text, t.price::text,
              t.value::text, t.fee::text, t.timestamp::text, t.tx_hash,
              CASE WHEN t.seller = $1 THEN 'SELL' ELSE 'BUY' END AS direction
         FROM ${this.s}.trade t JOIN ${this.s}.asset a ON a.token = t.token
        WHERE t.seller = $1 OR t.buyer = $1 ORDER BY t.timestamp DESC LIMIT 50`,
      [wallet.toLowerCase()],
    );
    return { holdings, identity: identity ?? null, claims, orders, trades };
  }

  async pendingKyc(): Promise<number> {
    const [row] = await this.rows<{ count: number }>(
      `SELECT count(*)::int AS count FROM app.kyc_application WHERE status = 'SUBMITTED'`,
    );
    return row?.count ?? 0;
  }

  /** Every wallet the identity registry knows, with its holdings valued at the latest NAV. */
  investorPositions() {
    return this.rows<{
      wallet: string;
      registered: boolean;
      country: number;
      tier: number;
      expiresAt: string;
      registeredAt: string;
      positions: number;
      value: string;
      incomeClaimed: string;
      taxWithheld: string;
      taxCategory: number;
    }>(
      `SELECT i.wallet, i.registered, i.country, i.tier, i.tax_category, i.expires_at::text, i.registered_at::text,
              coalesce(h.positions, 0)::int AS positions, coalesce(h.value, 0)::numeric(78,0)::text AS value,
              coalesce(h.income_claimed, 0)::numeric(78,0)::text AS income_claimed,
              coalesce(h.tax_withheld, 0)::numeric(78,0)::text AS tax_withheld
         FROM ${this.s}.investor i
         LEFT JOIN (
           SELECT h.account, count(*) FILTER (WHERE h.balance > 0) AS positions,
                  sum(floor(h.balance * a.nav_per_share / 1e18)) AS value, sum(h.income_claimed) AS income_claimed,
                  sum(h.tax_withheld) AS tax_withheld
             FROM ${this.s}.holding h JOIN ${this.s}.asset a ON a.token = h.token
            GROUP BY h.account
         ) h ON h.account = i.wallet
        ORDER BY coalesce(h.value, 0) DESC, i.registered_at`,
    );
  }

  /**
   * Monthly primary-market flows and income for the last `months` months, oldest first: settled
   * subscriptions and redemptions in stablecoin, and income deposited.
   */
  async monthlyFlows(months = 12, now = new Date()) {
    // Months are calendar months in Dhaka.
    const [year, month] = dhakaDay(now).split("-").map(Number) as [number, number];
    const keys: string[] = [];
    for (let i = months - 1; i >= 0; i -= 1) {
      keys.push(new Date(Date.UTC(year, month - 1 - i, 1)).toISOString().slice(0, 7));
    }
    const since = dhakaDayStart(`${keys[0]}-01`);
    const rows = await this.rows<{ month: string; subscriptions: string; redemptions: string; income: string }>(
      `WITH flows AS (
         SELECT to_char(to_timestamp(decided_at) AT TIME ZONE '${MARKET.timeZone}', 'YYYY-MM') AS month,
                CASE WHEN kind = 0 THEN amount ELSE 0 END AS subscriptions,
                CASE WHEN kind = 1 THEN settled ELSE 0 END AS redemptions,
                0::numeric AS income
           FROM ${this.s}.desk_request WHERE status = 1 AND decided_at >= $1
         UNION ALL
         SELECT to_char(to_timestamp(timestamp) AT TIME ZONE '${MARKET.timeZone}', 'YYYY-MM'), 0, 0, amount
           FROM ${this.s}.distribution WHERE timestamp >= $1
       )
       SELECT month, sum(subscriptions)::numeric(78,0)::text AS subscriptions,
              sum(redemptions)::numeric(78,0)::text AS redemptions, sum(income)::numeric(78,0)::text AS income
         FROM flows GROUP BY month`,
      [since],
    );
    const byMonth = new Map(rows.map((r) => [r.month, r]));
    return keys.map((month) => ({
      month,
      subscriptions: byMonth.get(month)?.subscriptions ?? "0",
      redemptions: byMonth.get(month)?.redemptions ?? "0",
      income: byMonth.get(month)?.income ?? "0",
    }));
  }

  /** Registered investors whose KYC has lapsed, or lapses within `noticeSeconds` of `now`. */
  async kycExpiry(now: number, noticeSeconds: number) {
    const [row] = await this.rows<{ expiringSoon: number; expired: number }>(
      `SELECT count(*) FILTER (WHERE registered AND expires_at > $1 AND expires_at <= $2)::int AS expiring_soon,
              count(*) FILTER (WHERE registered AND expires_at <= $1)::int AS expired
         FROM ${this.s}.investor`,
      [now, now + noticeSeconds],
    );
    return row ?? { expiringSoon: 0, expired: 0 };
  }

  /** When the oldest item in each work queue arrived (unix seconds; null when the queue is empty). */
  async queueAges() {
    const [row] = await this.rows<{ oldestRequestAt: string | null; oldestKycAt: string | null }>(
      `SELECT (SELECT min(created_at)::text FROM ${this.s}.desk_request WHERE status = 0) AS oldest_request_at,
              (SELECT floor(extract(epoch FROM min(submitted_at)))::bigint::text
                 FROM app.kyc_application WHERE status = 'SUBMITTED') AS oldest_kyc_at`,
    );
    return row ?? { oldestRequestAt: null, oldestKycAt: null };
  }

  // ---- Raw records for statements and reports ---------------------------------------------

  /** Every share movement to or from a wallet, with its position in the chain. */
  walletTransfers(wallet: string) {
    return this.rows<{
      token: string;
      fromAccount: string;
      toAccount: string;
      amount: string;
      timestamp: string;
      blockNumber: string;
      logIndex: number;
      txHash: string;
    }>(
      `SELECT t.token, t.from_account, t.to_account, t.amount::text, t.timestamp::text, t.block_number::text,
              split_part(t.id, '-', 2)::int AS log_index, t.tx_hash
         FROM ${this.s}.share_transfer t
        WHERE t.from_account = $1 OR t.to_account = $1
        ORDER BY t.block_number, log_index`,
      [wallet.toLowerCase()],
    );
  }

  /** Distributions of the given assets paid up to `to` (unix seconds), with their chain position. */
  distributionsFor(tokens: string[], to: number) {
    return this.rows<{
      token: string;
      distributionId: string;
      amount: string;
      totalSupply: string;
      timestamp: string;
      blockNumber: string;
      logIndex: number;
      txHash: string;
    }>(
      `SELECT d.token, d.distribution_id::text, d.amount::text, d.total_supply::text, d.timestamp::text,
              x.block_number::text, x.log_index, d.tx_hash
         FROM ${this.s}.distribution d
         JOIN ${this.s}.activity x ON x.id = d.id
        WHERE d.token = ANY($1) AND d.timestamp <= $2
        ORDER BY x.block_number, x.log_index`,
      [tokens, to],
    );
  }

  /** Valuations of the given assets published up to `to` (unix seconds). */
  valuationsFor(tokens: string[], to: number) {
    return this.rows<{ token: string; navPerShare: string; timestamp: string; blockNumber: string }>(
      `SELECT token, nav_per_share::text, timestamp::text, block_number::text
         FROM ${this.s}.valuation WHERE token = ANY($1) AND timestamp <= $2
        ORDER BY timestamp, block_number`,
      [tokens, to],
    );
  }

  /** Income the wallet claimed: gross amount and the tax withheld from it. */
  walletClaims(wallet: string) {
    return this.rows<{ token: string; amount: string; tax: string; timestamp: string; txHash: string }>(
      `SELECT token, amount::text, tax::text, timestamp::text, tx_hash FROM ${this.s}.income_claim
        WHERE account = $1 ORDER BY timestamp, id`,
      [wallet.toLowerCase()],
    );
  }

  /** Secondary-market trades of a wallet, with the cash each one moved. */
  walletTrades(wallet: string) {
    return this.rows<{ txHash: string; seller: string; buyer: string; shares: string; value: string; fee: string }>(
      `SELECT tx_hash, seller, buyer, shares::text, value::text, fee::text FROM ${this.s}.trade
        WHERE seller = $1 OR buyer = $1`,
      [wallet.toLowerCase()],
    );
  }

  /** Principal a wallet was repaid at maturity, by transaction. */
  walletMaturityRepayments(wallet: string) {
    return this.rows<{ txHash: string; token: string; shares: string; payout: string }>(
      `SELECT tx_hash, token, data->>'shares' AS shares, data->>'payout' AS payout FROM ${this.s}.activity
        WHERE event = 'MaturityRedeemed' AND account = $1`,
      [wallet.toLowerCase()],
    );
  }

  /** Approved desk requests for a wallet, with the cash each one settled. */
  walletSettlements(wallet: string) {
    return this.rows<{ decidedTx: string; kind: number; amount: string; settled: string }>(
      `SELECT decided_tx, kind, amount::text, settled::text FROM ${this.s}.desk_request
        WHERE account = $1 AND status = 1 AND decided_tx IS NOT NULL`,
      [wallet.toLowerCase()],
    );
  }

  assetsByToken(tokens: string[]) {
    return this.rows<{ token: string; name: string; symbol: string; assetClass: number }>(
      `SELECT token, name, symbol, asset_class FROM ${this.s}.asset WHERE token = ANY($1) ORDER BY asset_id`,
      [tokens],
    );
  }

  /** Share register movements for reports, optionally for one asset and a time window. */
  registerMovements(params: Window) {
    const { where, args } = windowFilter("t.token", "t.timestamp", params);
    return this.rows<{
      timestamp: string;
      symbol: string;
      kind: string;
      fromAccount: string;
      toAccount: string;
      amount: string;
      blockNumber: string;
      txHash: string;
    }>(
      `SELECT t.timestamp::text, a.symbol, t.kind, t.from_account, t.to_account, t.amount::text,
              t.block_number::text, t.tx_hash
         FROM ${this.s}.share_transfer t JOIN ${this.s}.asset a ON a.token = t.token
        ${where} ORDER BY t.block_number, t.id`,
      args,
    );
  }

  /** Income distributions for reports. */
  distributionReport(params: Window) {
    const { where, args } = windowFilter("d.token", "d.timestamp", params);
    return this.rows<{
      timestamp: string;
      symbol: string;
      distributionId: string;
      amount: string;
      totalSupply: string;
      statementHash: string;
      txHash: string;
    }>(
      `SELECT d.timestamp::text, a.symbol, d.distribution_id::text, d.amount::text, d.total_supply::text,
              d.statement_hash, d.tx_hash
         FROM ${this.s}.distribution d JOIN ${this.s}.asset a ON a.token = d.token
        ${where} ORDER BY d.timestamp, d.id`,
      args,
    );
  }

  /** Income paid out with tax withheld at source, for the withholding-tax register. */
  withholdingReport(params: Window) {
    const { where, args } = windowFilter("c.token", "c.timestamp", params);
    return this.rows<{
      timestamp: string;
      symbol: string;
      account: string;
      amount: string;
      tax: string;
      taxCategory: number;
      automatic: boolean;
      txHash: string;
    }>(
      `SELECT c.timestamp::text, a.symbol, c.account, c.amount::text, c.tax::text, c.tax_category, c.automatic,
              c.tx_hash
         FROM ${this.s}.income_claim c
         JOIN ${this.s}.asset a ON a.token = c.token
        ${where} ORDER BY c.timestamp, c.id`,
      args,
    );
  }

  /** Secondary-market trades for reports. */
  tradeReport(params: Window) {
    const { where, args } = windowFilter("t.token", "t.timestamp", params);
    return this.rows<{
      timestamp: string;
      symbol: string;
      orderId: string;
      seller: string;
      buyer: string;
      shares: string;
      price: string;
      value: string;
      fee: string;
      navPerShare: string | null;
      txHash: string;
    }>(
      `SELECT t.timestamp::text, a.symbol, t.order_id::text, t.seller, t.buyer, t.shares::text, t.price::text,
              t.value::text, t.fee::text, nav.nav_per_share::text, t.tx_hash
         FROM ${this.s}.trade t JOIN ${this.s}.asset a ON a.token = t.token
         LEFT JOIN LATERAL (
           SELECT v.nav_per_share FROM ${this.s}.valuation v
            WHERE v.token = t.token AND v.timestamp <= t.timestamp ORDER BY v.timestamp DESC, v.block_number DESC LIMIT 1
         ) nav ON true
        ${where} ORDER BY t.timestamp, t.id`,
      args,
    );
  }

  /** Issuance-desk requests for reports, by the time they were made. */
  requestReport(params: Window) {
    const { where, args } = windowFilter("r.token", "r.created_at", params);
    return this.rows<{
      id: string;
      kind: number;
      status: number;
      symbol: string;
      account: string;
      requestedBy: string;
      amount: string;
      minimumOut: string;
      settled: string | null;
      fee: string | null;
      reason: string | null;
      decidedBy: string | null;
      createdAt: string;
      decidedAt: string | null;
      createdTx: string;
      decidedTx: string | null;
    }>(
      `SELECT r.id::text, r.kind, r.status, a.symbol, r.account, r.requested_by, r.amount::text,
              r.minimum_out::text, r.settled::text, r.fee::text, r.reason, r.decided_by, r.created_at::text,
              r.decided_at::text, r.created_tx, r.decided_tx
         FROM ${this.s}.desk_request r JOIN ${this.s}.asset a ON a.token = r.token
        ${where} ORDER BY r.id`,
      args,
    );
  }
}

/** Report filter: one asset and a window in unix seconds, all optional. */
export type Window = { token?: string; from?: number; to?: number };

function windowFilter(tokenColumn: string, timeColumn: string, w: Window) {
  const parts: string[] = [];
  const args: unknown[] = [];
  if (w.token) parts.push(`${tokenColumn} = $${args.push(w.token.toLowerCase())}`);
  if (w.from !== undefined) parts.push(`${timeColumn} >= $${args.push(w.from)}`);
  if (w.to !== undefined) parts.push(`${timeColumn} <= $${args.push(w.to)}`);
  return { where: parts.length ? `WHERE ${parts.join(" AND ")}` : "", args };
}
