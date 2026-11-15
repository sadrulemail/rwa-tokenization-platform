"use client";

import { ShieldAlert, ShieldCheck } from "lucide-react";
import { useState } from "react";

import { ActivityFeed } from "@/components/activity-feed";
import { DownloadButton } from "@/components/download-button";
import { AddressTag, Badge, Button, Card, Empty, Field, Input, Notice, PageHeader, Select, Skeleton, Table, Tabs, Td, TxLink } from "@/components/ui";
import { formatDate } from "@/lib/format";
import { type AuditFilters, useActivity, useAudit, useAuditActions, useAuditVerification } from "@/lib/queries";

const tone = (action: string) =>
  /REJECT|FROZEN|FORCED|REVOKED/.test(action)
    ? "rose"
    : /APPROV|RENEWED/.test(action)
      ? "teal"
      : action === "REPORT_EXPORTED"
        ? "violet"
        : "slate";

export default function AuditPage() {
  const [tab, setTab] = useState<"decisions" | "chain">("decisions");
  const [filters, setFilters] = useState<AuditFilters>({});
  const audit = useAudit(filters);
  const actions = useAuditActions();
  const verification = useAuditVerification();
  const activity = useActivity({ limit: 200 });
  const v = verification.data;
  const entries = audit.data?.pages.flat() ?? [];
  const set = (patch: AuditFilters) => setFilters((f) => ({ ...f, ...patch }));
  const exportQuery = new URLSearchParams(Object.entries(filters).filter(([, value]) => !!value) as [string, string][]).toString();

  return (
    <>
      <PageHeader
        title="Audit trail"
        description="Two linked records. Platform decisions are kept in an append-only table where each entry hashes the one before it; on-chain events are indexed from the contracts. Entries for on-chain actions carry the transaction hash."
        action={<DownloadButton path={`/reports/audit${exportQuery ? `?${exportQuery}` : ""}`} fileName="audit-trail.csv" />}
      />
      <div className="mb-6">
        {!v ? (
          <Skeleton className="h-16" />
        ) : v.valid ? (
          <Notice tone="teal" title="Hash chain verified">
            <span className="inline-flex items-center gap-2">
              <ShieldCheck className="h-4 w-4" /> All {v.checked} entries recomputed and matched. Head hash{" "}
              <span className="font-mono text-xs">{v.head.slice(0, 20)}…</span>
            </span>
          </Notice>
        ) : (
          <Notice tone="rose" title="Hash chain broken">
            <span className="inline-flex items-center gap-2">
              <ShieldAlert className="h-4 w-4" /> Entry #{v.brokenAt} does not match its hash. Records from there on cannot be trusted.
            </span>
          </Notice>
        )}
      </div>
      <Card>
        <div className="space-y-4 border-b border-slate-100 p-4">
          <Tabs
            value={tab}
            onChange={setTab}
            items={[
              { id: "decisions", label: "Platform decisions" },
              { id: "chain", label: "On-chain events" },
            ]}
          />
          {tab === "decisions" && (
            <div className="grid gap-3 sm:grid-cols-4">
              <Field label="Action">
                <Select value={filters.action ?? ""} onChange={(e) => set({ action: e.target.value || undefined })}>
                  <option value="">All actions</option>
                  {actions.data?.map((a) => (
                    <option key={a} value={a}>
                      {a.replace(/_/g, " ").toLowerCase()}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="From">
                <Input type="date" value={filters.from ?? ""} max={filters.to} onChange={(e) => set({ from: e.target.value || undefined })} />
              </Field>
              <Field label="To">
                <Input type="date" value={filters.to ?? ""} min={filters.from} onChange={(e) => set({ to: e.target.value || undefined })} />
              </Field>
              <div className="flex items-end">
                <Button variant="ghost" size="sm" disabled={!filters.action && !filters.from && !filters.to} onClick={() => setFilters({})}>
                  Clear filters
                </Button>
              </div>
            </div>
          )}
        </div>
        {tab === "chain" ? (
          <ActivityFeed items={activity.data} loading={activity.isLoading} />
        ) : audit.isLoading ? (
          <Skeleton className="m-5 h-40" />
        ) : entries.length === 0 ? (
          <Empty title="No entries match" body="Change or clear the filters." />
        ) : (
          <>
            <Table head={["#", "Time", "Actor", "Action", "Summary", "Transaction", "Hash"]}>
              {entries.map((e) => (
                <tr key={e.id} className="align-top">
                  <Td className="text-slate-400">{e.id}</Td>
                  <Td>{formatDate(new Date(e.occurredAt), true)}</Td>
                  <Td className="max-w-56 whitespace-normal">
                    <AddressTag address={e.actorWallet} />
                    {e.actorRole && <p className="text-xs text-slate-400">{e.actorRole.replace("_", " ").toLowerCase()}</p>}
                  </Td>
                  <Td>
                    <Badge tone={tone(e.action)}>{e.action.replace(/_/g, " ").toLowerCase()}</Badge>
                  </Td>
                  <Td className="min-w-64 max-w-sm whitespace-normal text-slate-700 [overflow-wrap:anywhere]">{e.summary}</Td>
                  <Td>
                    <TxLink hash={e.txHash} />
                  </Td>
                  <Td className="font-mono text-xs text-slate-400">
                    <span title={`prev ${e.prevHash}`}>{e.hash.slice(0, 10)}…</span>
                  </Td>
                </tr>
              ))}
            </Table>
            <div className="flex items-center justify-between border-t border-slate-100 px-5 py-3 text-sm text-slate-500">
              <span>
                {entries.length} entr{entries.length === 1 ? "y" : "ies"} shown
              </span>
              {audit.hasNextPage && (
                <Button size="sm" variant="secondary" loading={audit.isFetchingNextPage} onClick={() => void audit.fetchNextPage()}>
                  Load older entries
                </Button>
              )}
            </div>
          </>
        )}
      </Card>
    </>
  );
}
