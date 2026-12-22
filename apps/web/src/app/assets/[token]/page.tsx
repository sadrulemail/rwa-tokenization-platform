"use client";

import {
  assetTokenAbi,
  countryByNumeric,
  getDeployment,
  landAreaFromDecimals,
  placeNameBn,
  reserveOracleAbi,
  SHARIAH_STRUCTURES,
  TAX_CATEGORIES,
} from "@rwa/contracts";
import { ArrowLeft, FileCheck2, MoonStar, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { useAccount, useReadContract } from "wagmi";

import { ActivityFeed } from "@/components/activity-feed";
import { CLASS_STYLE, navChange, useAssetText } from "@/components/asset-card";
import { IncomeChart, NavChart } from "@/components/charts";
import { InvestPanel } from "@/components/invest-panel";
import { AddressTag, Badge, Card, CardHeader, Empty, Notice, Skeleton, Stat, Table, Td, TxLink } from "@/components/ui";
import type { Asset } from "@/lib/api";
import { CHAIN_ID } from "@/lib/env";
import {
  countryName,
  digits,
  formatBps,
  formatDate,
  formatNumber,
  formatPct,
  formatShares,
  formatTaka,
} from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { useActivity, useAsset, useDistributions, useOrderBook, useReserves, useTrades, useTransfers, useValuations } from "@/lib/queries";

const deployment = getDeployment(CHAIN_ID);
const isBond = (a: Asset) => a.maturityDate !== "0" || a.couponBps > 0;

export default function AssetPage() {
  const { t } = useI18n();
  const { token } = useParams<{ token: string }>();
  const asset = useAsset(token);
  const valuations = useValuations(token);
  const distributions = useDistributions(token);
  const transfers = useTransfers(token);
  const activity = useActivity({ token, limit: 25 });
  const [nowSec] = useState(() => Math.floor(Date.now() / 1000));

  if (asset.isLoading) return <Skeleton className="h-96" />;
  if (asset.error || !asset.data) {
    return (
      <Notice tone="rose" title={t("asset.notFound")}>
        {(asset.error as Error)?.message ?? token}
      </Notice>
    );
  }
  return (
    <AssetView
      a={asset.data}
      nowSec={nowSec}
      valuations={valuations}
      distributions={distributions}
      transfers={transfers}
      activity={activity}
    />
  );
}

/** The page once the asset has loaded (hooks that need the asset cannot run before the early returns). */
function AssetView({
  a,
  nowSec,
  valuations,
  distributions,
  transfers,
  activity,
}: {
  a: Asset;
  nowSec: number;
  valuations: ReturnType<typeof useValuations>;
  distributions: ReturnType<typeof useDistributions>;
  transfers: ReturnType<typeof useTransfers>;
  activity: ReturnType<typeof useActivity>;
}) {
  const { t, tx } = useI18n();
  const text = useAssetText(a);
  const style = CLASS_STYLE[a.assetClass] ?? CLASS_STYLE[0]!;
  const lockup = Number(a.lockupUntil ?? 0);
  const blocked = (a.blockedCountries ?? []).map((c) => {
    const country = countryByNumeric(c);
    return country ? countryName(country.alpha2, country.name) : String(c);
  });
  const freq = a.distributionFrequency ? tx(`freq.${a.distributionFrequency}`, a.distributionFrequency) : null;

  return (
    <div className="space-y-6">
      <Link href="/" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-900">
        <ArrowLeft className="h-4 w-4" /> {t("nav.marketplace")}
      </Link>

      <section className={`rounded-3xl bg-gradient-to-br ${style.band} px-6 py-7 text-white sm:px-8`}>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-sm text-white/80">
              <span>{tx(`assetClass.${a.assetClass}`, String(a.assetClass))}</span>
              <span>·</span>
              <span>{text.location ?? a.jurisdiction}</span>
              <span className="rounded bg-white/15 px-1.5 py-0.5 font-mono text-xs">{a.symbol}</span>
            </div>
            <h1 className="mt-2 text-3xl font-semibold tracking-tight">{text.name}</h1>
            {text.description && <p className="mt-3 max-w-3xl text-white/85">{text.description}</p>}
          </div>
          <div className="flex flex-wrap gap-2">
            {a.shariah && (
              <Badge tone="teal">
                <MoonStar className="mr-1 inline h-3 w-3" aria-hidden />
                {t("status.shariah")}
              </Badge>
            )}
            {a.paused && <Badge tone="rose">{t("status.paused")}</Badge>}
            {a.marketHalted && <Badge tone="amber">{t("status.marketHalted")}</Badge>}
            {a.status !== 0 && <Badge tone="rose">{a.status === 1 ? t("status.suspended") : t("status.retired")}</Badge>}
          </div>
        </div>
        {!!text.highlights.length && (
          <ul className="mt-5 flex flex-wrap gap-2">
            {text.highlights.map((h) => (
              <li key={h} className="rounded-full bg-white/15 px-3 py-1 text-sm">
                {h}
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card className="grid grid-cols-2 gap-5 p-5 sm:grid-cols-4">
            <Stat
              label={t("asset.navPerShare")}
              value={formatTaka(a.navPerShare)}
              hint={t("asset.sinceIssue", { pct: formatPct(navChange(a)) })}
            />
            <Stat
              label={t("asset.value")}
              value={formatTaka(a.assetValue, { compact: true })}
              hint={t("asset.valued", { date: formatDate(a.valuationAt) })}
            />
            <Stat
              label={t("asset.sharesIssued")}
              value={formatShares(a.totalSupply, 0)}
              hint={t("asset.ofAuthorised", { n: formatShares(a.maxSupply, 0) })}
            />
            <Stat
              label={t("asset.incomePaid")}
              value={formatTaka(a.incomeDeposited, { compact: true })}
              hint={t("asset.distributionCount", { n: formatNumber(a.distributionCount) })}
            />
          </Card>

          {isBond(a) && <BondCard asset={a} nowSec={nowSec} />}

          <Card>
            <CardHeader title={t("asset.navHistory")} description={t("asset.navHistoryBody")} />
            <div className="p-4">
              {valuations.data?.length ? <NavChart data={valuations.data} /> : <Skeleton className="h-64" />}
            </div>
          </Card>

          <MarketCard asset={a} />

          <ReservesCard asset={a} />

          <Card>
            <CardHeader title={t("asset.distributions")} description={freq ? t("asset.distributionsBody", { freq }) : undefined} />
            {distributions.data?.length ? (
              <>
                <div className="p-4">
                  <IncomeChart data={distributions.data} />
                </div>
                <Table head={[t("th.date"), t("th.amount"), t("th.perShare"), t("th.statementHash"), t("th.tx")]}>
                  {distributions.data.slice(0, 8).map((d) => (
                    <tr key={d.txHash}>
                      <Td>{formatDate(d.timestamp)}</Td>
                      <Td className="tabular-nums">{formatTaka(d.amount)}</Td>
                      <Td className="tabular-nums">
                        {formatTaka((BigInt(d.amount) * 10n ** 18n) / BigInt(d.totalSupply), { fraction: 4 })}
                      </Td>
                      <Td className="font-mono text-xs text-slate-500">{d.statementHash.slice(0, 14)}…</Td>
                      <Td>
                        <TxLink hash={d.txHash} />
                      </Td>
                    </tr>
                  ))}
                </Table>
              </>
            ) : (
              <Empty title={t("asset.noDistributions")} />
            )}
          </Card>

          <Card>
            <CardHeader title={t("asset.register")} description={t("asset.registerBody")} />
            <Table head={[t("th.date"), t("th.type"), t("th.from"), t("th.to"), t("th.shares"), t("th.tx")]}>
              {transfers.data?.slice(0, 15).map((m) => (
                <tr key={m.id}>
                  <Td>{formatDate(m.timestamp)}</Td>
                  <Td>
                    <Badge tone={m.kind === "MINT" ? "teal" : m.kind === "BURN" ? "amber" : "blue"}>{tx(`move.${m.kind}`, m.kind)}</Badge>
                  </Td>
                  <Td>{m.kind === "MINT" ? "—" : <AddressTag address={m.fromAccount} />}</Td>
                  <Td>{m.kind === "BURN" ? "—" : <AddressTag address={m.toAccount} />}</Td>
                  <Td className="tabular-nums">{formatShares(m.amount)}</Td>
                  <Td>
                    <TxLink hash={m.txHash} />
                  </Td>
                </tr>
              ))}
            </Table>
          </Card>

          {a.property && <PropertyCard property={a.property} />}
        </div>

        <div className="space-y-6">
          <InvestPanel asset={a} />

          <WithholdingCard asset={a} />

          <PriceFeedCard asset={a} rounds={valuations.data?.length ?? 0} />

          {a.shariah && <ShariahCard shariah={a.shariah} />}

          <Card>
            <CardHeader title={t("asset.rules")} description={t("asset.rulesBody")} />
            <dl className="divide-y divide-slate-100 text-sm">
              <Rule
                label={t("rule.eligible")}
                value={a.minTier ? t("rule.eligibleValue", { tier: tx(`tier.${a.minTier}`, String(a.minTier)) }) : t("rule.anyVerified")}
              />
              <Rule label={t("rule.countries")} value={blocked.length ? blocked.join(", ") : t("common.none")} />
              <Rule
                label={t("rule.lockup")}
                value={
                  lockup
                    ? lockup > nowSec
                      ? t("rule.until", { date: formatDate(lockup) })
                      : t("rule.ended", { date: formatDate(lockup) })
                    : t("common.none")
                }
              />
              <Rule
                label={t("rule.holders")}
                value={
                  a.maxHolders && a.maxHolders !== "0"
                    ? t("rule.holdersMax", { n: formatNumber(a.holderCount), max: formatNumber(Number(a.maxHolders)) })
                    : formatNumber(a.holderCount)
                }
              />
              <Rule
                label={t("rule.cap")}
                value={a.maxBalance && a.maxBalance !== "0" ? t("rule.capValue", { n: formatShares(a.maxBalance) }) : t("common.none")}
              />
            </dl>
          </Card>

          <Card>
            <CardHeader title={t("asset.records")} />
            <div className="space-y-3 p-5 text-sm">
              {a.documents?.map((d) => (
                <div key={d.name} className="flex items-start gap-2">
                  <FileCheck2 className="mt-0.5 h-4 w-4 shrink-0 text-teal-600" aria-hidden />
                  <div className="min-w-0">
                    <p className="text-slate-800">{d.name}</p>
                    <p className="truncate font-mono text-xs text-slate-400">sha256 {d.sha256.slice(0, 24)}…</p>
                  </div>
                </div>
              ))}
              <div className="space-y-1.5 border-t border-slate-100 pt-3 text-xs text-slate-500">
                <p>
                  {t("asset.shareToken")} <AddressTag address={a.token} />
                </p>
                <p>
                  {t("asset.deed", { id: digits(a.assetId) })} <AddressTag address={a.custodian} />
                </p>
                <p>
                  {t("asset.complianceModule")} <AddressTag address={a.compliance} />
                </p>
                <p className="truncate">
                  {t("asset.documentHash")} {a.documentHash.slice(0, 18)}…
                </p>
              </div>
            </div>
          </Card>

          <Card>
            <CardHeader title={t("asset.events")} />
            <ActivityFeed items={activity.data?.slice(0, 8)} loading={activity.isLoading} />
          </Card>
        </div>
      </div>
    </div>
  );
}

/** Fixed income terms written into the token: face value, coupon, maturity and principal repaid. */
function BondCard({ asset: a, nowSec }: { asset: Asset; nowSec: number }) {
  const { t, tx } = useI18n();
  const matured = useReadContract({ address: a.token, abi: assetTokenAbi, functionName: "isMatured" });
  const maturity = Number(a.maturityDate);
  const daysLeft = Math.max(0, Math.ceil((maturity - nowSec) / 86_400));
  return (
    <Card>
      <CardHeader
        title={t("bond.title")}
        description={t("bond.body")}
        action={matured.data ? <Badge tone="violet">{t("status.matured")}</Badge> : undefined}
      />
      <div className="grid grid-cols-2 gap-5 p-5 sm:grid-cols-4">
        <Stat label={t("bond.par")} value={formatTaka(a.parValue)} />
        <Stat
          label={t("bond.coupon")}
          value={formatBps(a.couponBps)}
          hint={
            a.couponMonths
              ? t("bond.couponValue", { rate: formatBps(a.couponBps), freq: tx(`couponFreq.${a.couponMonths}`, String(a.couponMonths)) })
              : undefined
          }
        />
        <Stat
          label={t("bond.maturity")}
          value={maturity ? formatDate(maturity) : "—"}
          hint={maturity && !matured.data ? t("bond.remaining", { days: formatNumber(daysLeft) }) : undefined}
        />
        <Stat label={t("bond.repaid")} value={formatTaka(a.principalRepaid, { compact: true })} />
      </div>
      {!!matured.data && (
        <div className="px-5 pb-5">
          <Notice tone="violet">{t("bond.matured", { date: formatDate(maturity) })}</Notice>
        </div>
      )}
    </Card>
  );
}

/** Investor-to-investor market: last price against NAV, the open order book and recent trades. */
function MarketCard({ asset: a }: { asset: Asset }) {
  const { t, tx } = useI18n();
  const book = useOrderBook(a.token);
  const trades = useTrades(a.token);
  const nav = Number(a.navPerShare);
  const last = a.lastTradePrice ? Number(a.lastTradePrice) : null;
  const orders = book.data ?? [];
  return (
    <Card>
      <CardHeader title={t("market.title")} description={t("market.body")} />
      {a.marketHalted && (
        <div className="px-5 pt-4">
          <Notice tone="amber">{t("market.halted")}</Notice>
        </div>
      )}
      <div className="grid grid-cols-2 gap-5 p-5 sm:grid-cols-3">
        <Stat
          label={t("market.lastPrice")}
          value={last !== null ? formatTaka(a.lastTradePrice) : "—"}
          hint={last !== null && nav ? t("market.premium", { pct: formatPct((last - nav) / nav) }) : t("market.noTrades")}
        />
        <Stat label={t("market.volume")} value={formatTaka(a.tradeVolume, { compact: true })} hint={t("market.tradeCount", { n: formatNumber(a.tradeCount) })} />
        <Stat label={t("asset.navPerShare")} value={formatTaka(a.navPerShare)} hint={a.marketBandBps ? t("market.band", { pct: formatBps(a.marketBandBps, 0) }) : undefined} />
      </div>
      {orders.length ? (
        <Table head={[t("th.side"), t("th.shares"), t("th.price"), t("th.expires")]}>
          {orders.map((o) => (
            <tr key={o.id}>
              <Td>
                <Badge tone={o.side === 0 ? "amber" : "teal"}>{tx(`side.${o.side}`, String(o.side))}</Badge>
              </Td>
              <Td className="tabular-nums">{formatShares(o.remaining)}</Td>
              <Td className="tabular-nums">{formatTaka(o.price)}</Td>
              <Td>{formatDate(o.expiresAt)}</Td>
            </tr>
          ))}
        </Table>
      ) : (
        <p className="border-t border-slate-100 px-5 py-3 text-sm text-slate-500">{t("market.noOrders")}</p>
      )}
      {!!trades.data?.length && (
        <>
          <p className="border-t border-slate-100 px-5 pt-4 text-sm font-semibold text-slate-900">{t("market.trades")}</p>
          <Table head={[t("th.date"), t("th.from"), t("th.to"), t("th.shares"), t("th.price"), t("th.tx")]}>
            {trades.data.slice(0, 8).map((x) => (
              <tr key={x.txHash + x.orderId}>
                <Td>{formatDate(x.timestamp)}</Td>
                <Td>
                  <AddressTag address={x.seller} />
                </Td>
                <Td>
                  <AddressTag address={x.buyer} />
                </Td>
                <Td className="tabular-nums">{formatShares(x.shares)}</Td>
                <Td className="tabular-nums">{formatTaka(x.price)}</Td>
                <Td>
                  <TxLink hash={x.txHash} />
                </Td>
              </tr>
            ))}
          </Table>
        </>
      )}
    </Card>
  );
}

/** Reserves the trustee attests against the shares outstanding at NAV, and the policy new issues must meet. */
function ReservesCard({ asset: a }: { asset: Asset }) {
  const { t } = useI18n();
  const history = useReserves(a.token);
  const fresh = useReadContract({
    address: deployment.reserveOracle,
    abi: reserveOracleAbi,
    functionName: "isFresh",
    args: [a.token],
    query: { enabled: !!deployment.reserveOracle && a.reserveAttestations > 0 },
  });
  const latest = history.data?.[0];
  const undistributed = BigInt(a.incomeDeposited) - BigInt(a.incomeClaimed);
  const policy =
    a.reserveMinCoverageBps > 0
      ? t("reserves.policy", { coverage: formatBps(a.reserveMinCoverageBps, 0), days: formatNumber(Math.round(Number(a.reserveMaxAge) / 86_400)) })
      : t("reserves.noPolicy");
  return (
    <Card>
      <CardHeader
        title={t("reserves.title")}
        description={t("reserves.body")}
        action={
          a.reserveAttestations > 0 && fresh.data !== undefined ? (
            <Badge tone={fresh.data ? "teal" : "amber"}>{fresh.data ? t("reserves.fresh") : t("reserves.stale")}</Badge>
          ) : undefined
        }
      />
      {!latest ? (
        <p className="px-5 py-4 text-sm text-slate-500">{t("reserves.none")}</p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-5 p-5 sm:grid-cols-3">
            <Stat label={t("reserves.attested")} value={formatTaka(latest.reserves, { compact: true })} hint={t("reserves.asOf", { date: formatDate(latest.asOf) })} />
            <Stat label={t("reserves.owed")} value={formatTaka(latest.liabilities, { compact: true })} />
            <Stat
              label={t("reserves.coverage")}
              value={latest.coverageBps !== null ? formatBps(latest.coverageBps, 1) : "—"}
              hint={
                <span className="inline-flex items-center gap-1">
                  <ShieldCheck className="h-3 w-3" aria-hidden /> {t("reserves.attestor")} <AddressTag address={latest.attestor} />
                </span>
              }
            />
          </div>
          {history.data!.length > 1 && (
            <Table head={[t("th.date"), t("th.reserves"), t("th.owed"), t("th.coverage"), t("th.tx")]}>
              {history.data!.slice(0, 6).map((r) => (
                <tr key={r.round}>
                  <Td>{formatDate(r.asOf)}</Td>
                  <Td className="tabular-nums">{formatTaka(r.reserves, { compact: true })}</Td>
                  <Td className="tabular-nums">{formatTaka(r.liabilities, { compact: true })}</Td>
                  <Td className="tabular-nums">{r.coverageBps !== null ? formatBps(r.coverageBps, 1) : "—"}</Td>
                  <Td>
                    <TxLink hash={r.txHash} />
                  </Td>
                </tr>
              ))}
            </Table>
          )}
        </>
      )}
      <div className="space-y-1 border-t border-slate-100 px-5 py-3 text-xs text-slate-500">
        <p>{policy}</p>
        {undistributed > 0n && <p>{t("reserves.income", { amount: formatTaka(undistributed) })}</p>}
      </div>
    </Card>
  );
}

/** The Chainlink-compatible NAV feed and the valuation policy that keeps it current. */
function PriceFeedCard({ asset: a, rounds }: { asset: Asset; rounds: number }) {
  const { t } = useI18n();
  const current = useReadContract({ address: a.token, abi: assetTokenAbi, functionName: "isValuationCurrent" });
  const maxAge = Number(a.maxValuationAge ?? 0);
  const validUntil = Number(a.valuationAt) + maxAge;
  if (!a.navFeed) return null;
  return (
    <Card>
      <CardHeader title={t("pricing.title")} description={t("pricing.body")} />
      <dl className="divide-y divide-slate-100 text-sm">
        <div className="flex justify-between gap-4 px-5 py-3">
          <dt className="text-slate-500">{t("pricing.feed")}</dt>
          <dd>
            <AddressTag address={a.navFeed} />
          </dd>
        </div>
        <Rule label={t("pricing.rounds")} value={formatNumber(rounds)} />
        <Rule label={t("pricing.maxAge")} value={maxAge ? t("pricing.days", { days: formatNumber(Math.round(maxAge / 86_400)) }) : t("pricing.noLimit")} />
        <Rule label={t("pricing.maxChange")} value={a.maxNavChangeBps ? formatBps(a.maxNavChangeBps, 0) : t("pricing.noLimit")} />
      </dl>
      {maxAge > 0 && current.data !== undefined && (
        <p className={`border-t border-slate-100 px-5 py-3 text-xs ${current.data ? "text-teal-700" : "text-amber-700"}`}>
          {current.data ? t("pricing.validUntil", { date: formatDate(validUntil) }) : t("pricing.staleSince", { date: formatDate(validUntil) })}
        </p>
      )}
    </Card>
  );
}

/** Withholding rates the token holds for each tax category, read from the chain. */
function WithholdingCard({ asset }: { asset: Asset }) {
  const { t, lang } = useI18n();
  const { address } = useAccount();
  const rates = useReadContract({
    address: asset.token as `0x${string}`,
    abi: assetTokenAbi,
    functionName: "withholdingRates",
  });
  const mine = useReadContract({
    address: asset.token as `0x${string}`,
    abi: assetTokenAbi,
    functionName: "withholdingRateOf",
    args: address ? [address] : undefined,
    query: { enabled: !!address },
  });
  const table = rates.data as readonly number[] | undefined;
  if (!table) return null;
  // Category 0 (not assessed) only applies until compliance sets a category; it is not shown.
  const rows = TAX_CATEGORIES.filter((c) => c.id !== 0);

  return (
    <Card>
      <CardHeader title={t("asset.withholdingTitle")} description={t("asset.withholdingBody")} />
      <dl className="divide-y divide-slate-100 text-sm">
        {rows.map((c) => (
          <div key={c.id} className="flex justify-between gap-4 px-5 py-2.5">
            <dt className="text-slate-500">{lang === "bn" ? c.labelBn : c.label}</dt>
            <dd className="shrink-0 font-medium tabular-nums text-slate-800">{formatBps(Number(table[c.id] ?? 0), 1)}</dd>
          </div>
        ))}
        {mine.data !== undefined && (
          <div className="flex justify-between gap-4 bg-teal-50 px-5 py-2.5">
            <dt className="font-medium text-teal-900">{t("asset.yourRate")}</dt>
            <dd className="font-semibold tabular-nums text-teal-900">{formatBps(Number(mine.data), 1)}</dd>
          </div>
        )}
      </dl>
      <p className="border-t border-slate-100 px-5 py-3 text-xs text-slate-500">
        {t("asset.taxCollected", { amount: formatTaka(asset.taxWithheld) })}
      </p>
    </Card>
  );
}

function ShariahCard({ shariah }: { shariah: NonNullable<Asset["shariah"]> }) {
  const { t, lang } = useI18n();
  const structure = SHARIAH_STRUCTURES.find((s) => s.id === shariah.structure);
  return (
    <Card>
      <CardHeader title={t("asset.shariahTitle")} />
      <dl className="divide-y divide-slate-100 text-sm">
        <Rule label={t("asset.structure")} value={structure ? (lang === "bn" ? structure.labelBn : structure.label) : shariah.structure} />
        <Rule label={t("asset.board")} value={shariah.board} />
        {shariah.certificateRef && <Rule label={t("asset.certificate")} value={shariah.certificateRef} />}
      </dl>
    </Card>
  );
}

function PropertyCard({ property: p }: { property: NonNullable<Asset["property"]> }) {
  const { t, lang } = useI18n();
  const place = (name: string) => (lang === "bn" ? placeNameBn(name) : name);
  const land = p.landDecimals != null ? landAreaFromDecimals(p.landDecimals) : null;
  const rows: [string, string][] = [[t("prop.location"), [place(p.division), place(p.district), p.upazila].join(", ")]];
  if (p.mouza) rows.push([t("prop.mouza"), p.mouza]);
  if (p.khatian) rows.push([t("prop.khatian"), digits(p.khatian)]);
  if (p.dag) rows.push([t("prop.dag"), digits(p.dag)]);
  if (land) {
    rows.push([
      t("prop.land"),
      t("prop.landValue", {
        decimals: formatNumber(land.decimals, 2),
        katha: formatNumber(land.katha, 2),
        sqft: formatNumber(land.sqft),
      }),
    ]);
  }
  if (p.floorAreaSqft != null) rows.push([t("prop.floor"), t("prop.floorValue", { sqft: formatNumber(p.floorAreaSqft) })]);
  if (p.planAuthority) rows.push([t("prop.plan"), [p.planAuthority, p.planApprovalRef].filter(Boolean).join(" · ")]);
  if (p.mutationRef) rows.push([t("prop.mutation"), p.mutationRef]);
  if (p.landTaxPaidTo) rows.push([t("prop.landTax"), t("prop.fy", { fy: digits(p.landTaxPaidTo) })]);

  return (
    <Card>
      <CardHeader title={t("asset.propertyTitle")} />
      <dl className="grid gap-x-6 sm:grid-cols-2">
        {rows.map(([label, value]) => (
          <div key={label} className="flex justify-between gap-4 border-b border-slate-100 px-5 py-3 text-sm">
            <dt className="text-slate-500">{label}</dt>
            <dd className="text-right font-medium text-slate-800">{value}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

function Rule({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4 px-5 py-3">
      <dt className="text-slate-500">{label}</dt>
      <dd className="text-right font-medium text-slate-800">{value}</dd>
    </div>
  );
}
