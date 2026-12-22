"use client";

import { assetTokenAbi, countryByNumeric, getDeployment, issuanceDeskAbi, secondaryMarketAbi, TAX_CATEGORIES } from "@rwa/contracts";
import Link from "next/link";
import type { Abi } from "viem";
import { useAccount, useReadContracts } from "wagmi";

import { useAssetName } from "@/components/asset-card";
import { AllocationChart, SLICE_COLOURS } from "@/components/charts";
import { RequireRole } from "@/components/guard";
import { Badge, Button, Card, CardHeader, Empty, Notice, PageHeader, Skeleton, Stat, Table, Td, TxLink } from "@/components/ui";
import { CHAIN_ID } from "@/lib/env";
import { countryName, digits, formatDate, formatNumber, formatShares, formatTaka, TAKA, toNumber } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { usePortfolio, useRequests } from "@/lib/queries";
import { useSession } from "@/lib/session";
import { useTx } from "@/lib/tx";
import { useNow } from "@/lib/use-now";

const deployment = getDeployment(CHAIN_ID);
const STATUS_TONE = ["amber", "teal", "rose", "slate"] as const;

export default function PortfolioPage() {
  return (
    <RequireRole roles={["INVESTOR"]}>
      <Portfolio />
    </RequireRole>
  );
}

function Portfolio() {
  const { t, tx: text, lang } = useI18n();
  const assetName = useAssetName();
  const { address } = useAccount();
  const { me } = useSession();
  const now = useNow();
  const portfolio = usePortfolio();
  const requests = useRequests();
  const tx = useTx();
  const holdings = portfolio.data?.holdings ?? [];

  const contracts = holdings.map((h) => ({
    address: h.token,
    abi: assetTokenAbi as Abi,
    functionName: "claimableIncome",
    args: [address!],
  }));
  const claimable = useReadContracts({
    allowFailure: false,
    query: { enabled: !!address && holdings.length > 0, refetchInterval: 5_000 },
    contracts,
  });
  const owed = (claimable.data ?? []) as unknown as bigint[];
  const totalOwed = owed.reduce((s, v) => s + v, 0n);
  const totalValue = holdings.reduce((s, h) => s + BigInt(h.value), 0n);
  const totalClaimed = holdings.reduce((s, h) => s + BigInt(h.incomeClaimed), 0n);
  const totalTax = holdings.reduce((s, h) => s + BigInt(h.taxWithheld ?? 0), 0n);
  const identity = portfolio.data?.identity;
  const category = identity ? TAX_CATEGORIES[identity.taxCategory] : undefined;
  const country = identity ? countryByNumeric(identity.country) : undefined;

  const claimAll = async () => {
    for (const [i, h] of holdings.entries()) {
      if ((owed[i] ?? 0n) === 0n) continue;
      await tx.run(
        t("pf.txClaim", { symbol: h.symbol }),
        { address: h.token, abi: assetTokenAbi as Abi, functionName: "claimIncome" },
        { action: "INCOME_CLAIMED", entityType: "ASSET", entityId: h.symbol, summary: `Claimed ${formatTaka(owed[i])} (gross) from ${h.symbol}` },
      );
    }
  };

  const cancelOrder = (id: string, symbol: string) =>
    tx.run(
      t("trade.txCancel"),
      { address: deployment.secondaryMarket, abi: secondaryMarketAbi as Abi, functionName: "cancelOrder", args: [BigInt(id)] },
      { action: "MARKET_ORDER_CANCELLED", entityType: "ASSET", entityId: symbol, summary: `Cancelled market order #${id} for ${symbol}` },
    );

  const cancel = (id: string) =>
    tx.run(
      t("pf.txCancel", { id: digits(id) }),
      { address: deployment.issuanceDesk, abi: issuanceDeskAbi as Abi, functionName: "cancelRequest", args: [BigInt(id)] },
      { action: "REQUEST_CANCELLED", entityType: "DESK_REQUEST", entityId: id, summary: `Cancelled request #${id}` },
    );

  return (
    <>
      <PageHeader
        title={t("pf.title")}
        description={t("pf.body")}
        action={
          <div className="flex gap-4">
            <Link href="/statements" className="text-sm font-medium text-teal-700 hover:underline">
              {t("pf.statements")}
            </Link>
            <Link href="/tax-certificate" className="text-sm font-medium text-teal-700 hover:underline">
              {t("pf.taxCertificate")}
            </Link>
          </div>
        }
      />
      {me?.kyc?.status === "EXPIRED" ? (
        <div className="mb-6">
          <Notice tone="rose" title={t("pf.lapsedTitle")}>
            {t("pf.lapsedBody")}{" "}
            <Link href="/onboarding" className="font-semibold underline">
              {t("pf.renew")}
            </Link>
          </Notice>
        </div>
      ) : me?.kyc?.status !== "APPROVED" ? (
        <div className="mb-6">
          <Notice tone="amber" title={t("pf.unverifiedTitle")}>
            {t("pf.unverifiedBody")}{" "}
            <Link href="/onboarding" className="font-semibold underline">
              {t("pf.verifyLink")}
            </Link>
          </Notice>
        </div>
      ) : me.kyc.expiresAt && new Date(me.kyc.expiresAt).getTime() - now < 30 * 86_400_000 ? (
        <div className="mb-6">
          <Notice tone="amber" title={t("pf.renewDue", { date: formatDate(new Date(me.kyc.expiresAt)) })}>
            {t("pf.renewDueBody")}
          </Notice>
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="grid grid-cols-2 gap-5 p-5 lg:col-span-2">
          <Stat
            label={t("pf.value")}
            value={formatTaka(totalValue)}
            hint={t("pf.positions", { n: formatNumber(holdings.filter((h) => h.balance !== "0").length) })}
          />
          <Stat
            label={t("pf.claimable")}
            value={formatTaka(totalOwed)}
            hint={t("pf.received", { gross: formatTaka(totalClaimed), tax: formatTaka(totalTax) })}
          />
          <Stat
            label={t("pf.status")}
            value={identity?.registered ? text(`tier.${identity.tier}`, String(identity.tier)) : t("pf.notVerified")}
            hint={
              identity?.registered
                ? [
                    t("pf.kycTo", {
                      country: country ? countryName(country.alpha2, country.name) : "",
                      date: formatDate(identity.expiresAt),
                    }),
                    category ? t("pf.taxCategory", { category: lang === "bn" ? category.labelBn : category.label }) : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")
                : undefined
            }
          />
          <div className="flex items-end">
            <Button variant="accent" loading={tx.busy} disabled={totalOwed === 0n} onClick={() => void claimAll().catch(() => {})}>
              {t("pf.claimAll")}
            </Button>
          </div>
        </Card>
        <Card className="p-4">
          <p className="px-1 text-sm font-semibold text-slate-900">{t("pf.allocation")}</p>
          <AllocationChart data={holdings.filter((h) => h.value !== "0").map((h) => ({ name: h.symbol, value: toNumber(h.value, TAKA) }))} />
          <ul className="space-y-1 px-1 text-xs">
            {holdings
              .filter((h) => h.value !== "0")
              .map((h, i) => (
                <li key={h.token} className="flex items-center justify-between">
                  <span className="flex items-center gap-2">
                    <span className="h-2.5 w-2.5 rounded-full" style={{ background: SLICE_COLOURS[i % SLICE_COLOURS.length] }} />
                    {assetName(h.token, h.name)}
                  </span>
                  <span className="tabular-nums text-slate-600">
                    {digits(`${totalValue ? ((Number(h.value) / Number(totalValue)) * 100).toFixed(1) : "0"}%`)}
                  </span>
                </li>
              ))}
          </ul>
        </Card>
      </div>

      <Card className="mt-6">
        <CardHeader title={t("pf.holdings")} />
        {portfolio.isLoading ? (
          <Skeleton className="m-5 h-32" />
        ) : holdings.length ? (
          <Table
            head={[t("th.asset"), t("th.shares"), t("th.locked"), t("th.nav"), t("th.value"), t("th.claimable"), t("th.received"), t("th.tax"), ""]}
          >
            {holdings.map((h, i) => (
              <tr key={h.token}>
                <Td>
                  <Link href={`/assets/${h.token}`} className="font-medium text-slate-900 hover:underline">
                    {assetName(h.token, h.name)}
                  </Link>
                  <span className="ml-2 font-mono text-xs text-slate-400">{h.symbol}</span>
                  {h.frozen && (
                    <span className="ml-2">
                      <Badge tone="rose">{t("pf.frozen")}</Badge>
                    </span>
                  )}
                  {!h.frozen && h.frozenTokens !== "0" && (
                    <span className="ml-2">
                      <Badge tone="rose">{t("pf.frozenShares", { n: formatShares(h.frozenTokens) })}</Badge>
                    </span>
                  )}
                  {h.maturityDate !== "0" && <p className="text-xs text-slate-500">{t("pf.matures", { date: formatDate(h.maturityDate) })}</p>}
                </Td>
                <Td className="tabular-nums">{formatShares(h.balance)}</Td>
                <Td className="tabular-nums">{h.locked !== "0" ? formatShares(h.locked) : "—"}</Td>
                <Td className="tabular-nums">{formatTaka(h.navPerShare)}</Td>
                <Td className="font-medium tabular-nums">{formatTaka(h.value)}</Td>
                <Td className="tabular-nums text-teal-700">{formatTaka(owed[i] ?? 0n)}</Td>
                <Td className="tabular-nums">{formatTaka(h.incomeClaimed)}</Td>
                <Td className="tabular-nums text-slate-500">{formatTaka(h.taxWithheld)}</Td>
                <Td>
                  <Link href={`/assets/${h.token}`} className="text-sm font-medium text-teal-700 hover:underline">
                    {t("pf.manage")}
                  </Link>
                </Td>
              </tr>
            ))}
          </Table>
        ) : (
          <Empty
            title={t("pf.empty")}
            body={t("pf.emptyBody")}
            action={
              <Link href="/" className="text-sm font-medium text-teal-700 underline">
                {t("pf.browse")}
              </Link>
            }
          />
        )}
      </Card>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title={t("pf.requests")} description={t("pf.requestsBody")} />
          {requests.data?.length ? (
            <Table head={["#", t("th.type"), t("th.asset"), t("th.amount"), t("th.status"), ""]}>
              {requests.data.map((r) => (
                <tr key={r.id}>
                  <Td className="text-slate-500">{digits(r.id)}</Td>
                  <Td>{text(`requestKind.${r.kind}`, String(r.kind))}</Td>
                  <Td>{r.symbol}</Td>
                  <Td className="tabular-nums">
                    {r.kind === 0 ? formatTaka(r.amount) : t("pf.sharesShort", { n: formatShares(r.amount) })}
                  </Td>
                  <Td>
                    <Badge tone={STATUS_TONE[r.status]}>{text(`requestStatus.${r.status}`, String(r.status))}</Badge>
                    {r.reason && <p className="mt-1 max-w-56 whitespace-normal text-xs text-slate-500">{r.reason}</p>}
                  </Td>
                  <Td>
                    {r.status === 0 && r.requestedBy === address?.toLowerCase() && (
                      <Button size="sm" variant="secondary" loading={tx.busy} onClick={() => void cancel(r.id).catch(() => {})}>
                        {t("common.cancel")}
                      </Button>
                    )}
                  </Td>
                </tr>
              ))}
            </Table>
          ) : (
            <Empty title={t("pf.noRequests")} />
          )}
        </Card>
        <Card>
          <CardHeader title={t("pf.incomeReceived")} />
          {portfolio.data?.claims.length ? (
            <Table head={[t("th.date"), t("th.asset"), t("th.gross"), t("th.tax"), t("th.net"), t("th.tx")]}>
              {portfolio.data.claims.slice(0, 12).map((c) => (
                <tr key={c.txHash}>
                  <Td>{formatDate(c.timestamp)}</Td>
                  <Td>
                    {c.symbol}
                    {c.automatic && (
                      <span className="ml-2">
                        <Badge tone="teal">{t("pf.autoPaid")}</Badge>
                      </span>
                    )}
                  </Td>
                  <Td className="tabular-nums">{formatTaka(c.amount)}</Td>
                  <Td className="tabular-nums text-slate-500">{formatTaka(c.tax)}</Td>
                  <Td className="tabular-nums font-medium">{formatTaka(BigInt(c.amount) - BigInt(c.tax ?? 0))}</Td>
                  <Td>
                    <TxLink hash={c.txHash} />
                  </Td>
                </tr>
              ))}
            </Table>
          ) : (
            <Empty title={t("pf.noIncome")} />
          )}
        </Card>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title={t("pf.orders")} />
          {portfolio.data?.orders.length ? (
            <Table head={["#", t("th.side"), t("th.asset"), t("th.shares"), t("th.price"), t("th.expires"), ""]}>
              {portfolio.data.orders.map((o) => (
                <tr key={o.id}>
                  <Td className="text-slate-500">{digits(o.id)}</Td>
                  <Td>
                    <Badge tone={o.side === 0 ? "amber" : "teal"}>{text(`side.${o.side}`, String(o.side))}</Badge>
                  </Td>
                  <Td>{o.symbol}</Td>
                  <Td className="tabular-nums">{formatShares(BigInt(o.shares) - BigInt(o.filled))}</Td>
                  <Td className="tabular-nums">{formatTaka(o.price)}</Td>
                  <Td>{formatDate(o.expiresAt)}</Td>
                  <Td>
                    <Button size="sm" variant="secondary" loading={tx.busy} onClick={() => void cancelOrder(o.id, o.symbol).catch(() => {})}>
                      {t("common.cancel")}
                    </Button>
                  </Td>
                </tr>
              ))}
            </Table>
          ) : (
            <Empty title={t("pf.noOrders")} />
          )}
        </Card>
        <Card>
          <CardHeader title={t("pf.trades")} />
          {portfolio.data?.trades.length ? (
            <Table head={[t("th.date"), t("th.side"), t("th.asset"), t("th.shares"), t("th.price"), t("th.cash"), t("th.tx")]}>
              {portfolio.data.trades.slice(0, 12).map((x) => {
                const buy = x.direction === "BUY";
                const cash = buy ? BigInt(x.value) : BigInt(x.value) - BigInt(x.fee);
                return (
                  <tr key={x.txHash + x.orderId}>
                    <Td>{formatDate(x.timestamp)}</Td>
                    <Td>
                      <Badge tone={buy ? "teal" : "amber"}>{text(`side.${buy ? 1 : 0}`, x.direction)}</Badge>
                    </Td>
                    <Td>{x.symbol}</Td>
                    <Td className="tabular-nums">{formatShares(x.shares)}</Td>
                    <Td className="tabular-nums">{formatTaka(x.price)}</Td>
                    <Td className="tabular-nums">{`${buy ? "−" : "+"}${formatTaka(cash)}`}</Td>
                    <Td>
                      <TxLink hash={x.txHash} />
                    </Td>
                  </tr>
                );
              })}
            </Table>
          ) : (
            <Empty title={t("pf.noTrades")} />
          )}
        </Card>
      </div>
    </>
  );
}
