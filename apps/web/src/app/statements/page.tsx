"use client";

import type { AppRole } from "@rwa/contracts";
import { Printer } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { isAddress } from "viem";

import { DownloadButton } from "@/components/download-button";
import { RequireRole } from "@/components/guard";
import { type Period, PeriodPicker, presetPeriod } from "@/components/period-picker";
import { AddressTag, Badge, Button, Card, CardHeader, Empty, Field, Input, Notice, PageHeader, Select, Skeleton, Stat, Table, Td, TxLink, type Tone } from "@/components/ui";
import type { Statement, StatementLineType } from "@/lib/api";
import { BRAND_NAME, OPERATOR_NAME } from "@/lib/env";
import { formatDate, formatShares, formatUsd, formatUtcDate, walletLabel } from "@/lib/format";
import { useRegister, useStatement } from "@/lib/queries";
import { useSession } from "@/lib/session";

const STAFF: AppRole[] = ["ADMIN", "COMPLIANCE_OFFICER", "TREASURY"];

const LINE: Record<StatementLineType, { label: string; tone: Tone }> = {
  SUBSCRIPTION: { label: "Subscription", tone: "teal" },
  ALLOCATION: { label: "Allocation", tone: "violet" },
  ISSUANCE: { label: "Issuance", tone: "teal" },
  REDEMPTION: { label: "Redemption", tone: "amber" },
  TRANSFER_IN: { label: "Transfer in", tone: "blue" },
  TRANSFER_OUT: { label: "Transfer out", tone: "blue" },
  INCOME_EARNED: { label: "Income earned", tone: "slate" },
  INCOME_RECEIVED: { label: "Income received", tone: "teal" },
};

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
  const { role } = useSession();
  const params = useSearchParams();
  const router = useRouter();
  const staff = role !== "INVESTOR";
  const wallet = staff ? (params.get("wallet") ?? "") : undefined;
  const [period, setPeriod] = useState<Period>(() => presetPeriod("ytd"));
  const ready = !staff || isAddress(wallet ?? "");
  const statement = useStatement({ from: ready ? period.from : "", to: ready ? period.to : "", wallet: staff ? wallet : undefined });
  const csvQuery = new URLSearchParams({ from: period.from, to: period.to, ...(staff && wallet ? { wallet } : {}) });

  return (
    <>
      <div className="print:hidden">
        <PageHeader
          title="Account statement"
          description="Opening and closing positions valued at NAV, subscriptions, redemptions, transfers and income for the period you choose."
          action={
            ready && (
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" onClick={() => window.print()} disabled={!statement.data}>
                  <Printer className="h-4 w-4" aria-hidden /> Print or save as PDF
                </Button>
                <DownloadButton path={`/statements/csv?${csvQuery}&part=positions`} fileName="statement-positions.csv" label="Positions CSV" />
                <DownloadButton path={`/statements/csv?${csvQuery}&part=transactions`} fileName="statement-transactions.csv" label="Transactions CSV" />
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
          <Empty title="Choose an investor" body="Pick an investor or paste their wallet address to see their statement." />
        </Card>
      ) : !period.from || !period.to ? (
        <Card>
          <Empty title="Choose both dates" />
        </Card>
      ) : statement.isLoading ? (
        <Skeleton className="h-96" />
      ) : statement.error ? (
        <Notice tone="rose" title="The statement could not be produced">
          {(statement.error as Error).message}
        </Notice>
      ) : statement.data ? (
        <StatementView s={statement.data} />
      ) : null}
    </>
  );
}

function InvestorPicker({ wallet, onChange, canList }: { wallet: string; onChange: (w: string) => void; canList: boolean }) {
  const register = useRegister();
  const [typed, setTyped] = useState(wallet);
  if (canList && register.data) {
    return (
      <Field label="Investor">
        <Select value={wallet.toLowerCase()} onChange={(e) => onChange(e.target.value)}>
          <option value="">Choose an investor…</option>
          {register.data.map((r) => (
            <option key={r.wallet} value={r.wallet}>
              {r.fullName ?? r.wallet}
            </option>
          ))}
        </Select>
      </Field>
    );
  }
  return (
    <Field label="Investor wallet">
      <Input
        value={typed}
        placeholder="0x…"
        onChange={(e) => {
          setTyped(e.target.value.trim());
          if (isAddress(e.target.value.trim())) onChange(e.target.value.trim());
        }}
      />
    </Field>
  );
}

function StatementView({ s }: { s: Statement }) {
  const name = walletLabel(s.wallet);
  const generated = new Date();
  const t = s.totals;
  const change = BigInt(t.closingValue) - BigInt(t.openingValue);

  return (
    <div className="space-y-6">
      <Card className="p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{OPERATOR_NAME || BRAND_NAME}</p>
            <h2 className="mt-1 text-xl font-semibold text-slate-900">Account statement</h2>
            <p className="mt-1 text-sm text-slate-600">
              {formatUtcDate(s.from)} to {formatUtcDate(s.to)} (UTC)
            </p>
          </div>
          <div className="text-right text-sm text-slate-600">
            {name && <p className="font-medium text-slate-900">{name}</p>}
            <p className="font-mono text-xs">{s.wallet}</p>
            <p className="mt-1 text-xs text-slate-400">Produced {formatDate(generated, true)} from on-chain records</p>
          </div>
        </div>
        <div className="mt-6 grid grid-cols-2 gap-5 border-t border-slate-100 pt-5 md:grid-cols-3 lg:grid-cols-6">
          <Stat label="Opening value" value={formatUsd(t.openingValue)} />
          <Stat label="Closing value" value={formatUsd(t.closingValue)} hint={`${change >= 0n ? "+" : "−"}${formatUsd(change < 0n ? -change : change)} in the period`} />
          <Stat label="Cash invested" value={formatUsd(t.cashInvested)} />
          <Stat label="Cash returned" value={formatUsd(t.cashReturned)} hint="Redemption proceeds" />
          <Stat label="Income earned" value={formatUsd(t.incomeEarned)} hint="Distributions in the period" />
          <Stat label="Income received" value={formatUsd(t.incomeReceived)} hint="Claimed to your wallet" />
        </div>
      </Card>

      <Card>
        <CardHeader title="Positions" description="Shares at the start and end of the period, valued at the NAV in force on each date" />
        {s.positions.length ? (
          <Table head={["Asset", "Opening", "Subscribed", "Redeemed", "Transfers", "Closing", "Closing NAV", "Closing value", "Income earned"]}>
            {s.positions.map((p) => {
              const net = BigInt(p.transferredIn) - BigInt(p.transferredOut);
              return (
                <tr key={p.token}>
                  <Td>
                    <p className="font-medium text-slate-900">{p.name}</p>
                    <p className="font-mono text-xs text-slate-400">{p.symbol}</p>
                  </Td>
                  <Td className="tabular-nums">{formatShares(p.openingShares)}</Td>
                  <Td className="tabular-nums">{p.subscribed !== "0" ? formatShares(p.subscribed) : "—"}</Td>
                  <Td className="tabular-nums">{p.redeemed !== "0" ? formatShares(p.redeemed) : "—"}</Td>
                  <Td className="tabular-nums">{net !== 0n ? `${net > 0n ? "+" : "−"}${formatShares(net < 0n ? -net : net)}` : "—"}</Td>
                  <Td className="font-medium tabular-nums">{formatShares(p.closingShares)}</Td>
                  <Td className="tabular-nums">{formatUsd(p.closingNav)}</Td>
                  <Td className="font-medium tabular-nums">{formatUsd(p.closingValue)}</Td>
                  <Td className="tabular-nums text-teal-700">{formatUsd(p.incomeEarned)}</Td>
                </tr>
              );
            })}
          </Table>
        ) : (
          <Empty title="No positions in this period" />
        )}
      </Card>

      <Card>
        <CardHeader title="Transactions" description={`${s.lines.length} in the period, oldest first`} />
        {s.lines.length ? (
          <Table head={["Date", "Asset", "Type", "Shares", "Cash", "Income earned", "Counterparty", "Transaction"]}>
            {s.lines.map((l, i) => {
              const shares = BigInt(l.shares);
              const cash = BigInt(l.cash);
              return (
                <tr key={`${l.txHash}-${l.type}-${i}`}>
                  <Td>{formatUtcDate(l.timestamp)}</Td>
                  <Td className="font-mono text-xs">{l.symbol}</Td>
                  <Td>
                    <Badge tone={LINE[l.type].tone}>{LINE[l.type].label}</Badge>
                  </Td>
                  <Td className="tabular-nums">{shares === 0n ? "" : `${shares > 0n ? "+" : "−"}${formatShares(shares < 0n ? -shares : shares)}`}</Td>
                  <Td className={`tabular-nums ${cash < 0n ? "text-slate-700" : "text-teal-700"}`}>
                    {cash === 0n ? "" : `${cash > 0n ? "+" : "−"}${formatUsd(cash < 0n ? -cash : cash)}`}
                  </Td>
                  <Td className="tabular-nums text-slate-500">{l.income !== "0" ? formatUsd(l.income) : ""}</Td>
                  <Td>{l.counterparty ? <AddressTag address={l.counterparty} /> : ""}</Td>
                  <Td>
                    <TxLink hash={l.txHash} />
                  </Td>
                </tr>
              );
            })}
          </Table>
        ) : (
          <Empty title="No transactions in this period" />
        )}
      </Card>

      <p className="text-xs leading-relaxed text-slate-500">
        Positions are replayed from the on-chain share register, so this statement can be checked against the chain.
        Income earned is each distribution paid in the period at the shares held when it was paid, rounded down as the
        token contract does; income received is what was claimed to the wallet. Cash amounts are in USDC. NAV is the
        valuation published by the valuer and is not a guaranteed sale price.
      </p>
    </div>
  );
}
