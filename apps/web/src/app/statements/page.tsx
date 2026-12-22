"use client";

import type { AppRole } from "@rwa/contracts";
import { Printer } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { isAddress } from "viem";

import { useAssetName } from "@/components/asset-card";
import { DownloadButton } from "@/components/download-button";
import { InvestorPicker } from "@/components/investor-picker";
import { RequireRole } from "@/components/guard";
import { type Period, PeriodPicker, presetPeriod } from "@/components/period-picker";
import { AddressTag, Badge, Button, Card, CardHeader, Empty, Notice, PageHeader, Skeleton, Stat, Table, Td, TxLink, type Tone } from "@/components/ui";
import type { Statement, StatementLineType } from "@/lib/api";
import { BRAND_NAME, OPERATOR_NAME } from "@/lib/env";
import { formatDate, formatNumber, formatShares, formatTaka, walletLabel } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { useStatement } from "@/lib/queries";
import { useSession } from "@/lib/session";

const STAFF: AppRole[] = ["ADMIN", "COMPLIANCE_OFFICER", "TREASURY"];

const LINE_TONE: Record<StatementLineType, Tone> = {
  SUBSCRIPTION: "teal",
  ALLOCATION: "violet",
  ISSUANCE: "teal",
  REDEMPTION: "amber",
  TRANSFER_IN: "blue",
  TRANSFER_OUT: "blue",
  INCOME_EARNED: "slate",
  INCOME_RECEIVED: "teal",
  MATURITY: "violet",
  MARKET_BUY: "blue",
  MARKET_SELL: "amber",
};

/** "+1,234" / "−1,234" for a signed amount, or "" for zero. */
function signed(value: bigint, format: (v: bigint) => string): string {
  if (value === 0n) return "";
  return `${value > 0n ? "+" : "−"}${format(value < 0n ? -value : value)}`;
}

export default function StatementsPage() {
  return (
    <RequireRole roles={["INVESTOR", ...STAFF]}>
      <Suspense fallback={<Skeleton className="h-96" />}>
        <Statements />
      </Suspense>
    </RequireRole>
  );
}

function Statements() {
  const { t } = useI18n();
  const { role } = useSession();
  const params = useSearchParams();
  const router = useRouter();
  const staff = role !== "INVESTOR";
  const wallet = staff ? (params.get("wallet") ?? "") : undefined;
  const [period, setPeriod] = useState<Period>(() => presetPeriod("fy"));
  const ready = !staff || isAddress(wallet ?? "");
  const statement = useStatement({ from: ready ? period.from : "", to: ready ? period.to : "", wallet: staff ? wallet : undefined });
  const csvQuery = new URLSearchParams({ from: period.from, to: period.to, ...(staff && wallet ? { wallet } : {}) });

  return (
    <>
      <div className="print:hidden">
        <PageHeader
          title={t("st.title")}
          description={t("st.body")}
          action={
            ready && (
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" onClick={() => window.print()} disabled={!statement.data}>
                  <Printer className="h-4 w-4" aria-hidden /> {t("st.print")}
                </Button>
                <DownloadButton path={`/statements/csv?${csvQuery}&part=positions`} fileName="statement-positions.csv" label={t("st.positionsCsv")} />
                <DownloadButton
                  path={`/statements/csv?${csvQuery}&part=transactions`}
                  fileName="statement-transactions.csv"
                  label={t("st.transactionsCsv")}
                />
              </div>
            )
          }
        />
        <Card className="mb-6 p-5">
          <div className="grid gap-4 lg:grid-cols-4">
            {staff && <InvestorPicker wallet={wallet ?? ""} onChange={(w) => router.replace(w ? `/statements?wallet=${w}` : "/statements")} canList={role === "ADMIN" || role === "COMPLIANCE_OFFICER"} />}
            <div className={staff ? "lg:col-span-3" : "lg:col-span-4"}>
              <PeriodPicker value={period} onChange={setPeriod} />
            </div>
          </div>
        </Card>
      </div>

      {!ready ? (
        <Card>
          <Empty title={t("st.chooseInvestor")} body={t("st.chooseInvestorBody")} />
        </Card>
      ) : !period.from || !period.to ? (
        <Card>
          <Empty title={t("st.chooseDates")} />
        </Card>
      ) : statement.isLoading ? (
        <Skeleton className="h-96" />
      ) : statement.error ? (
        <Notice tone="rose" title={t("st.error")}>
          {(statement.error as Error).message}
        </Notice>
      ) : statement.data ? (
        <StatementView s={statement.data} />
      ) : null}
    </>
  );
}

function StatementView({ s }: { s: Statement }) {
  const { t, tx } = useI18n();
  const assetName = useAssetName();
  const name = walletLabel(s.wallet);
  const [generated] = useState(() => new Date());
  const totals = s.totals;
  const change = BigInt(totals.closingValue) - BigInt(totals.openingValue);

  return (
    <div className="space-y-6">
      <Card className="p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{OPERATOR_NAME || BRAND_NAME}</p>
            <h2 className="mt-1 text-xl font-semibold text-slate-900">{t("st.title")}</h2>
            <p className="mt-1 text-sm text-slate-600">{t("st.period", { from: formatDate(s.from), to: formatDate(s.to) })}</p>
          </div>
          <div className="text-right text-sm text-slate-600">
            {name && <p className="font-medium text-slate-900">{name}</p>}
            <p className="font-mono text-xs">{s.wallet}</p>
            <p className="mt-1 text-xs text-slate-400">{t("st.produced", { date: formatDate(generated, true) })}</p>
          </div>
        </div>
        <div className="mt-6 grid grid-cols-2 gap-5 border-t border-slate-100 pt-5 md:grid-cols-4 lg:grid-cols-7">
          <Stat label={t("st.opening")} value={formatTaka(totals.openingValue)} />
          <Stat
            label={t("st.closing")}
            value={formatTaka(totals.closingValue)}
            hint={t("st.inPeriod", { change: signed(change, (v) => formatTaka(v)) || formatTaka(0n) })}
          />
          <Stat label={t("st.invested")} value={formatTaka(totals.cashInvested)} />
          <Stat label={t("st.returned")} value={formatTaka(totals.cashReturned)} hint={t("st.returnedHint")} />
          <Stat label={t("st.earned")} value={formatTaka(totals.incomeEarned)} hint={t("st.earnedHint")} />
          <Stat label={t("st.received")} value={formatTaka(totals.incomeReceived)} hint={t("st.receivedHint")} />
          <Stat label={t("st.tax")} value={formatTaka(totals.taxWithheld)} hint={t("st.taxHint")} />
        </div>
      </Card>

      <Card>
        <CardHeader title={t("st.positions")} description={t("st.positionsBody")} />
        {s.positions.length ? (
          <Table
            head={[
              t("th.asset"),
              t("th.opening"),
              t("th.subscribed"),
              t("th.redeemed"),
              t("th.transfers"),
              t("th.closing"),
              t("th.closingNav"),
              t("th.closingValue"),
              t("th.incomeEarned"),
              t("th.tax"),
            ]}
          >
            {s.positions.map((p) => {
              const net = BigInt(p.transferredIn) - BigInt(p.transferredOut);
              return (
                <tr key={p.token}>
                  <Td>
                    <p className="font-medium text-slate-900">{assetName(p.token, p.name)}</p>
                    <p className="font-mono text-xs text-slate-400">{p.symbol}</p>
                  </Td>
                  <Td className="tabular-nums">{formatShares(p.openingShares)}</Td>
                  <Td className="tabular-nums">{p.subscribed !== "0" ? formatShares(p.subscribed) : "—"}</Td>
                  <Td className="tabular-nums">{p.redeemed !== "0" ? formatShares(p.redeemed) : "—"}</Td>
                  <Td className="tabular-nums">{signed(net, (v) => formatShares(v)) || "—"}</Td>
                  <Td className="font-medium tabular-nums">{formatShares(p.closingShares)}</Td>
                  <Td className="tabular-nums">{formatTaka(p.closingNav)}</Td>
                  <Td className="font-medium tabular-nums">{formatTaka(p.closingValue)}</Td>
                  <Td className="tabular-nums text-teal-700">{formatTaka(p.incomeEarned)}</Td>
                  <Td className="tabular-nums text-slate-500">{p.taxWithheld !== "0" ? formatTaka(p.taxWithheld) : "—"}</Td>
                </tr>
              );
            })}
          </Table>
        ) : (
          <Empty title={t("st.noPositions")} />
        )}
      </Card>

      <Card>
        <CardHeader title={t("st.transactions")} description={t("st.transactionsBody", { n: formatNumber(s.lines.length) })} />
        {s.lines.length ? (
          <Table
            head={[
              t("th.date"),
              t("th.asset"),
              t("th.type"),
              t("th.shares"),
              t("th.cash"),
              t("th.incomeEarned"),
              t("th.tax"),
              t("th.counterparty"),
              t("th.tx"),
            ]}
          >
            {s.lines.map((l, i) => {
              const shares = BigInt(l.shares);
              const cash = BigInt(l.cash);
              return (
                <tr key={`${l.txHash}-${l.type}-${i}`}>
                  <Td>{formatDate(l.timestamp)}</Td>
                  <Td className="font-mono text-xs">{l.symbol}</Td>
                  <Td>
                    <Badge tone={LINE_TONE[l.type]}>{tx(`line.${l.type}`, l.type)}</Badge>
                  </Td>
                  <Td className="tabular-nums">{signed(shares, (v) => formatShares(v))}</Td>
                  <Td className={`tabular-nums ${cash < 0n ? "text-slate-700" : "text-teal-700"}`}>{signed(cash, (v) => formatTaka(v))}</Td>
                  <Td className="tabular-nums text-slate-500">{l.income !== "0" ? formatTaka(l.income) : ""}</Td>
                  <Td className="tabular-nums text-slate-500">{l.tax && l.tax !== "0" ? formatTaka(l.tax) : ""}</Td>
                  <Td>{l.counterparty ? <AddressTag address={l.counterparty} /> : ""}</Td>
                  <Td>
                    <TxLink hash={l.txHash} />
                  </Td>
                </tr>
              );
            })}
          </Table>
        ) : (
          <Empty title={t("st.noTransactions")} />
        )}
      </Card>

      <p className="text-xs leading-relaxed text-slate-500">{t("st.notes")}</p>
    </div>
  );
}
