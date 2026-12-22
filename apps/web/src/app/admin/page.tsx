"use client";

import { ShieldAlert, ShieldCheck } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { ActivityFeed } from "@/components/activity-feed";
import { FlowsChart } from "@/components/charts";
import { Card, CardHeader, cx, PageHeader, Skeleton, Stat } from "@/components/ui";
import { formatAge, formatTaka } from "@/lib/format";
import { useAssets, useDashboard } from "@/lib/queries";
import { useSession } from "@/lib/session";

const ROLE_FOCUS: Record<string, string> = {
  ADMIN: "You hold the admin role on every contract: roles, compliance modules and treasury settings.",
  COMPLIANCE_OFFICER:
    "You review KYC applications, keep the investor register current, decide desk requests, act as transfer agent and supervise the secondary market.",
  ASSET_MANAGER: "You tokenize new assets, keep their records, propose share allocations and repay bonds at maturity.",
  VALUATOR: "You publish NAV updates with the hash of each valuation report.",
  TREASURY: "You fund redemptions and deposit rent, coupons and dividends; the paying agent then pays holders automatically.",
  TRUSTEE: "You attest the reserves that back each asset; new shares are issued only while your latest attestation covers them.",
};

export default function AdminOverview() {
  const { role } = useSession();
  const dashboard = useDashboard();
  const assets = useAssets();
  const d = dashboard.data;
  const compliance = role === "ADMIN" || role === "COMPLIANCE_OFFICER";

  const flowTotals = d?.flows.reduce(
    (t, m) => ({
      subscriptions: t.subscriptions + BigInt(m.subscriptions),
      redemptions: t.redemptions + BigInt(m.redemptions),
      income: t.income + BigInt(m.income),
    }),
    { subscriptions: 0n, redemptions: 0n, income: 0n },
  );

  return (
    <>
      <PageHeader title="Operations" description={role ? ROLE_FOCUS[role] : undefined} />
      {!d ? (
        <Skeleton className="h-40" />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Tile href={compliance ? "/admin/kyc" : undefined}>
            <Stat
              label="KYC awaiting review"
              value={d.pendingKyc}
              hint={d.queues.oldestKycAt ? `Oldest waiting ${formatAge(Number(d.queues.oldestKycAt), d.asOf)}` : "Queue is clear"}
            />
          </Tile>
          <Tile href="/admin/requests">
            <Stat
              label="Requests awaiting approval"
              value={d.summary.pendingRequests}
              hint={d.queues.oldestRequestAt ? `Oldest waiting ${formatAge(Number(d.queues.oldestRequestAt), d.asOf)}` : "Queue is clear"}
            />
          </Tile>
          <Tile href={compliance ? "/admin/investors" : undefined} warn={d.kyc.expired > 0}>
            <Stat
              label="KYC renewals due"
              value={d.kyc.expiringSoon + d.kyc.expired}
              hint={`${d.kyc.expiringSoon} within ${d.kyc.noticeDays} days, ${d.kyc.expired} lapsed · ${d.summary.investors} verified`}
            />
          </Tile>
          <Tile href={compliance ? "/admin/audit" : undefined} warn={!d.audit.valid}>
            <div className="flex items-start justify-between">
              <Stat
                label="Audit trail"
                value={d.audit.valid ? "Intact" : "Broken"}
                hint={d.audit.valid ? `${d.audit.checked} entries verified` : `First bad entry #${d.audit.brokenAt}`}
              />
              {d.audit.valid ? <ShieldCheck className="h-6 w-6 text-teal-600" /> : <ShieldAlert className="h-6 w-6 text-rose-600" />}
            </div>
          </Tile>
        </div>
      )}

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader
            title="Primary market and income, last 12 months"
            description={
              flowTotals
                ? `Subscriptions ${formatTaka(flowTotals.subscriptions, { compact: true })} · redemptions ${formatTaka(flowTotals.redemptions, { compact: true })} · income ${formatTaka(flowTotals.income, { compact: true })}`
                : undefined
            }
          />
          <div className="p-4">{d ? <FlowsChart data={d.flows} /> : <Skeleton className="h-64" />}</div>
        </Card>
        <Card>
          <CardHeader
            title="Assets under administration"
            description={d ? `${formatTaka(d.summary.marketValue, { compact: true })} at NAV · ${d.summary.holderPositions} positions · ${d.summary.openOrders} open orders, ${d.summary.trades} trades` : undefined}
          />
          <ul className="divide-y divide-slate-100">
            {assets.data?.map((a) => (
              <li key={a.token} className="flex items-center justify-between gap-3 px-5 py-3 text-sm">
                <div className="min-w-0">
                  <Link href={`/assets/${a.token}`} className="font-medium text-slate-900 hover:underline">
                    {a.name}
                  </Link>
                  <p className="text-xs text-slate-500">
                    {a.holderCount} holders · NAV {formatTaka(a.navPerShare)}
                  </p>
                </div>
                <span className="tabular-nums text-slate-700">{formatTaka(a.marketValue, { compact: true })}</span>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <Card className="mt-6">
        <CardHeader title="Latest on-chain events" action={<Link href="/activity" className="text-sm font-medium text-teal-700">All activity</Link>} />
        <ActivityFeed items={d?.recent} loading={!d} />
      </Card>
    </>
  );
}

function Tile({ href, warn, children }: { href?: string; warn?: boolean; children: ReactNode }) {
  const card = <Card className={cx("h-full p-5", href && "hover:shadow-md", warn && "border-rose-300 bg-rose-50")}>{children}</Card>;
  return href ? <Link href={href}>{card}</Link> : card;
}
