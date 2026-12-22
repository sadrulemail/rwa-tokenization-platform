"use client";

import { type AppRole, REQUEST_STATUSES } from "@rwa/contracts";
import { ArrowLeftRight, BookUser, FileClock, FileSpreadsheet, HandCoins, Inbox, Receipt, ScrollText, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { type ReactNode, useState } from "react";

import { DownloadButton } from "@/components/download-button";
import { type Period, PeriodPicker, presetPeriod } from "@/components/period-picker";
import { Card, Field, Notice, PageHeader, Select } from "@/components/ui";
import { useAssets, useAuditActions } from "@/lib/queries";
import { useSession } from "@/lib/session";

const COMPLIANCE: AppRole[] = ["ADMIN", "COMPLIANCE_OFFICER"];
const STATEMENT_STAFF: AppRole[] = ["ADMIN", "COMPLIANCE_OFFICER", "TREASURY"];
/** Roles that can export the withholding register (the API allows the same ones). */
const TAX_STAFF: AppRole[] = ["ADMIN", "COMPLIANCE_OFFICER", "TREASURY"];

export default function ReportsPage() {
  const { role } = useSession();
  const assets = useAssets();
  const actions = useAuditActions();
  const [token, setToken] = useState("");
  const [period, setPeriod] = useState<Period>(() => presetPeriod("fy"));
  const [status, setStatus] = useState("");
  const [action, setAction] = useState("");
  const compliance = !!role && COMPLIANCE.includes(role);
  const symbol = assets.data?.find((a) => a.token === token)?.symbol;

  const query = (extra: Record<string, string> = {}, byAsset = true) => {
    const search = new URLSearchParams();
    if (token && byAsset) search.set("token", token);
    if (period.from) search.set("from", period.from);
    if (period.to) search.set("to", period.to);
    for (const [k, v] of Object.entries(extra)) if (v) search.set(k, v);
    const s = search.toString();
    return s ? `?${s}` : "";
  };
  const periodText = period.from || period.to ? `${period.from || "start"} to ${period.to || "today"}` : "all time";

  return (
    <>
      <PageHeader
        title="Reports"
        description="CSV exports for fund administration, compliance and auditors. Amounts are decimal taka (BDT) and share units; times are Dhaka time (UTC+06:00). Every export is recorded in the audit trail with its filters."
      />

      <Card className="mb-6 p-5">
        <div className="grid gap-4 lg:grid-cols-4">
          <Field label="Asset">
            <Select value={token} onChange={(e) => setToken(e.target.value)}>
              <option value="">All assets</option>
              {assets.data?.map((a) => (
                <option key={a.token} value={a.token}>
                  {a.symbol} · {a.name}
                </option>
              ))}
            </Select>
          </Field>
          <div className="lg:col-span-3">
            <PeriodPicker value={period} onChange={setPeriod} allowAll />
          </div>
        </div>
      </Card>

      <div className="grid gap-5 md:grid-cols-2">
        <Report
          icon={FileSpreadsheet}
          title="Cap table"
          body="Holders of one asset today: shares, ownership, locked shares, value at NAV, income claimed, country, category and KYC expiry. Compliance staff also get investor names."
          scope={symbol ? `${symbol}, as of now` : "Choose an asset"}
          action={
            <DownloadButton path={`/reports/cap-table?token=${token}`} fileName="cap-table.csv" disabled={!token} />
          }
        />
        <Report
          icon={ScrollText}
          title="Share register movements"
          body="Every issuance, transfer, forced transfer and redemption, with block and transaction, for reconciliation against the chain."
          scope={`${symbol ?? "All assets"}, ${periodText}`}
          action={<DownloadButton path={`/reports/register${query()}`} fileName="share-register.csv" />}
        />
        <Report
          icon={HandCoins}
          title="Income distributions"
          body="Rent, coupon and dividend payments: amount, shares in issue, amount per share and the statement hash."
          scope={`${symbol ?? "All assets"}, ${periodText}`}
          action={<DownloadButton path={`/reports/distributions${query()}`} fileName="distributions.csv" />}
        />
        <Report
          icon={ArrowLeftRight}
          title="Secondary market trades"
          body="Every investor-to-investor trade: buyer, seller, shares, price, the NAV in force and the premium or discount to it, value and market fee. For market surveillance and the transfer register."
          scope={`${symbol ?? "All assets"}, ${periodText}`}
          action={<DownloadButton path={`/reports/trades${query()}`} fileName="secondary-trades.csv" />}
        />
        {role && TAX_STAFF.includes(role) && (
          <Report
            icon={Receipt}
            title="Withholding tax register"
            body="Every income payment with gross income, tax deducted at source, rate, net paid and the investor's tax category at the time: the basis for paying the tax to the government and for the withholding return. Compliance staff also get names and e-TINs."
            scope={`${symbol ?? "All assets"}, ${periodText}`}
            action={<DownloadButton path={`/reports/withholding${query()}`} fileName="withholding-register.csv" />}
          />
        )}
        <Report
          icon={Inbox}
          title="Issuance desk requests"
          body="Subscriptions, redemptions and allocations with requester, approver, limits, settled amounts and reasons."
          scope={`${symbol ?? "All assets"}, ${periodText}`}
          action={
            <div className="flex flex-wrap items-center gap-2">
              <Select value={status} onChange={(e) => setStatus(e.target.value)} className="w-36" aria-label="Request status">
                <option value="">Any status</option>
                {REQUEST_STATUSES.map((s, i) => (
                  <option key={s} value={i}>
                    {s}
                  </option>
                ))}
              </Select>
              <DownloadButton path={`/reports/requests${query({ status })}`} fileName="desk-requests.csv" />
            </div>
          }
        />
        {compliance && (
          <Report
            icon={BookUser}
            title="Investor register"
            body="Every verified, lapsed and revoked investor with contact details, KYC standing, holdings and approver. Contains personal data."
            scope="All investors, as of now"
            action={<DownloadButton path="/reports/investors" fileName="investor-register.csv" />}
          />
        )}
        {compliance && (
          <Report
            icon={FileClock}
            title="Audit trail"
            body="Platform decisions with actor, role, transaction and each entry's hash, so an auditor can recompute the chain independently."
            scope={periodText}
            action={
              <div className="flex flex-wrap items-center gap-2">
                <Select value={action} onChange={(e) => setAction(e.target.value)} className="w-48" aria-label="Action">
                  <option value="">All actions</option>
                  {actions.data?.map((a) => (
                    <option key={a} value={a}>
                      {a.replace(/_/g, " ").toLowerCase()}
                    </option>
                  ))}
                </Select>
                <DownloadButton path={`/reports/audit${query({ action }, false)}`} fileName="audit-trail.csv" />
              </div>
            }
          />
        )}
      </div>

      {role && STATEMENT_STAFF.includes(role) && (
        <div className="mt-6">
          <Notice title="Investor statements">
            Statements and tax certificates for a single investor are on the{" "}
            <Link href={compliance ? "/admin/investors" : "/statements"} className="font-semibold underline">
              {compliance ? "investor register" : "statements page"}
            </Link>
            {compliance ? ": choose Statement or Tax certificate next to the investor." : "; tax certificates are on the "}
            {!compliance && (
              <Link href="/tax-certificate" className="font-semibold underline">
                tax certificate page
              </Link>
            )}
            {!compliance && "."}
          </Notice>
        </div>
      )}
    </>
  );
}

function Report({ icon: Icon, title, body, scope, action }: { icon: LucideIcon; title: string; body: string; scope: string; action: ReactNode }) {
  return (
    <Card className="flex flex-col p-5">
      <div className="flex items-start gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-teal-50 text-teal-700">
          <Icon className="h-5 w-5" aria-hidden />
        </span>
        <div className="min-w-0">
          <p className="font-semibold text-slate-900">{title}</p>
          <p className="mt-1 text-sm text-slate-500">{body}</p>
        </div>
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
        <span className="text-xs font-medium uppercase tracking-wide text-slate-400">{scope}</span>
        {action}
      </div>
    </Card>
  );
}
