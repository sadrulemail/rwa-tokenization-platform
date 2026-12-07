"use client";

import { formatBdMobile, INVESTOR_TIERS, TAX_CATEGORIES } from "@rwa/contracts";
import { useQueryClient } from "@tanstack/react-query";
import { Search } from "lucide-react";
import Link from "next/link";
import { Fragment, useMemo, useState } from "react";

import { DownloadButton } from "@/components/download-button";
import { useToast } from "@/components/toaster";
import { AddressTag, Badge, Button, Card, Empty, Field, Input, Notice, PageHeader, Select, Skeleton, Table, Tabs, Td, Textarea, type Tone } from "@/components/ui";
import { apiFetch, type KycStanding, type RegisterEntry } from "@/lib/api";
import { formatDate, formatTaka } from "@/lib/format";
import { useRegister } from "@/lib/queries";
import { useSession } from "@/lib/session";

type Filter = KycStanding | "ALL";

const STANDING: Record<KycStanding, { label: string; tone: Tone }> = {
  ACTIVE: { label: "Active", tone: "teal" },
  EXPIRING: { label: "Renewal due", tone: "amber" },
  EXPIRED: { label: "Lapsed", tone: "rose" },
  REVOKED: { label: "Revoked", tone: "slate" },
};

const RESIDENCY_LABEL = { RESIDENT: "Resident", NRB: "NRB", FOREIGN: "Foreign national" } as const;

export default function InvestorsPage() {
  const register = useRegister();
  const { role } = useSession();
  const [filter, setFilter] = useState<Filter>("ALL");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const rows = useMemo(() => register.data ?? [], [register.data]);

  const counts = useMemo(() => {
    const c: Record<Filter, number> = { ALL: rows.length, ACTIVE: 0, EXPIRING: 0, EXPIRED: 0, REVOKED: 0 };
    for (const r of rows) c[r.kycStatus] += 1;
    return c;
  }, [rows]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter(
      (r) =>
        (filter === "ALL" || r.kycStatus === filter) &&
        (!q || [r.fullName, r.email, r.wallet, r.country.name, r.district, r.mobile].some((v) => v?.toLowerCase().includes(q))),
    );
  }, [rows, filter, query]);

  const totalValue = rows.reduce((s, r) => s + BigInt(r.value), 0n);

  return (
    <>
      <PageHeader
        title="Investor register"
        description="Every wallet in the identity registry, with KYC standing, tax category, holdings at the latest NAV, income claimed and tax deducted at source. Renew KYC after a periodic review, change a tax category when the investor's tax profile changes, or revoke a wallet so the tokens refuse transfers to and from it."
        action={<DownloadButton path="/reports/investors" fileName="investor-register.csv" />}
      />

      {counts.EXPIRING + counts.EXPIRED > 0 && (
        <div className="mb-4">
          <Notice
            tone="amber"
            title={
              counts.EXPIRING + counts.EXPIRED === 1
                ? "1 investor needs a KYC review"
                : `${counts.EXPIRING + counts.EXPIRED} investors need a KYC review`
            }
          >
            Lapsed investors cannot receive or send shares until their KYC is renewed. Review their file, then renew it here.
          </Notice>
        </div>
      )}

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-4">
          <Tabs<Filter>
            value={filter}
            onChange={setFilter}
            items={[
              { id: "ALL", label: `All (${counts.ALL})` },
              { id: "ACTIVE", label: `Active (${counts.ACTIVE})` },
              { id: "EXPIRING", label: `Renewal due (${counts.EXPIRING})` },
              { id: "EXPIRED", label: `Lapsed (${counts.EXPIRED})` },
              { id: "REVOKED", label: `Revoked (${counts.REVOKED})` },
            ]}
          />
          <div className="relative w-full sm:w-72">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" aria-hidden />
            <Input
              className="pl-9"
              placeholder="Name, e-mail, mobile, wallet, district or country"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Search investors"
            />
          </div>
        </div>
        {register.isLoading ? (
          <Skeleton className="m-5 h-40" />
        ) : register.error ? (
          <div className="p-5">
            <Notice tone="rose" title="The register could not be loaded">
              {(register.error as Error).message}
            </Notice>
          </div>
        ) : visible.length === 0 ? (
          <Empty title="No investors match" body="Change the filter or the search." />
        ) : (
          <Table head={["Investor", "Residency", "Category", "KYC", "Holdings", "Income claimed", ""]}>
            {visible.map((r) => (
              <Fragment key={r.wallet}>
                <tr className={open === r.wallet ? "bg-slate-50" : undefined}>
                  <Td className="whitespace-normal">
                    <p className="font-medium text-slate-900">{r.fullName ?? "No application on file"}</p>
                    {r.email && <p className="text-xs text-slate-500">{r.email}</p>}
                    {r.mobile && <p className="text-xs text-slate-500">{r.mobile.startsWith("+880") ? formatBdMobile(r.mobile) : r.mobile}</p>}
                    <p className="font-mono text-xs text-slate-400">
                      {r.wallet.slice(0, 8)}…{r.wallet.slice(-4)}
                    </p>
                  </Td>
                  <Td className="whitespace-normal">
                    <p>{r.country.name ?? r.country.numeric}</p>
                    <p className="text-xs text-slate-500">
                      {[r.residency ? RESIDENCY_LABEL[r.residency] : null, r.district].filter(Boolean).join(" · ")}
                    </p>
                  </Td>
                  <Td className="whitespace-normal">
                    <p>{INVESTOR_TIERS[r.tier]}</p>
                    <p className={`text-xs ${r.taxCategory === 0 ? "text-amber-700" : "text-slate-500"}`}>
                      Tax: {TAX_CATEGORIES[r.taxCategory]?.label ?? r.taxCategory}
                    </p>
                    {!r.hasTin && r.residency === "RESIDENT" && <p className="text-xs text-slate-400">No e-TIN on file</p>}
                  </Td>
                  <Td>
                    <Badge tone={STANDING[r.kycStatus].tone}>{STANDING[r.kycStatus].label}</Badge>
                    <p className="mt-1 text-xs text-slate-500">
                      {r.kycStatus === "REVOKED"
                        ? "Removed from the registry"
                        : r.daysToExpiry >= 0
                          ? `Until ${formatDate(r.expiresAt)}`
                          : `Lapsed ${formatDate(r.expiresAt)}`}
                    </p>
                    {r.kycStatus !== "REVOKED" && r.daysToExpiry >= 0 && (
                      <p className="text-xs text-slate-400">{r.daysToExpiry} days left</p>
                    )}
                  </Td>
                  <Td className="tabular-nums">
                    <p className="font-medium text-slate-900">{formatTaka(r.value)}</p>
                    <p className="text-xs text-slate-500">
                      {r.positions} position{r.positions === 1 ? "" : "s"}
                      {totalValue > 0n && ` · ${((Number(r.value) / Number(totalValue)) * 100).toFixed(1)}%`}
                    </p>
                  </Td>
                  <Td className="tabular-nums">
                    <p>{formatTaka(r.incomeClaimed)}</p>
                    {r.taxWithheld !== "0" && <p className="text-xs text-slate-500">{formatTaka(r.taxWithheld)} tax deducted</p>}
                  </Td>
                  <Td>
                    <div className="flex items-center justify-end gap-2">
                      <Link href={`/statements?wallet=${r.wallet}`} className="text-sm font-medium text-teal-700 hover:underline">
                        Statement
                      </Link>
                      {role !== "ASSET_MANAGER" && (
                        <Link href={`/tax-certificate?wallet=${r.wallet}`} className="text-sm font-medium text-teal-700 hover:underline">
                          Tax certificate
                        </Link>
                      )}
                      <Button size="sm" variant="secondary" onClick={() => setOpen(open === r.wallet ? null : r.wallet)}>
                        {open === r.wallet ? "Close" : "Manage"}
                      </Button>
                    </div>
                  </Td>
                </tr>
                {open === r.wallet && (
                  <tr>
                    <td colSpan={7} className="bg-slate-50 px-5 pb-5">
                      <InvestorActions entry={r} canAct={role === "COMPLIANCE_OFFICER"} onDone={() => setOpen(null)} />
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </Table>
        )}
      </Card>
    </>
  );
}

function InvestorActions({ entry, canAct, onDone }: { entry: RegisterEntry; canAct: boolean; onDone: () => void }) {
  const { token } = useSession();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [days, setDays] = useState("365");
  const [note, setNote] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState<"renew" | "revoke" | "tax" | null>(null);
  const [category, setCategory] = useState(entry.taxCategory);
  const [taxReason, setTaxReason] = useState("");
  const revoked = entry.kycStatus === "REVOKED";

  async function changeCategory() {
    setBusy("tax");
    try {
      await apiFetch(`/compliance/investors/${entry.wallet}/tax-category`, {
        method: "POST",
        token,
        body: { taxCategory: category, reason: taxReason },
      });
      toast.push({
        tone: "success",
        title: `Tax category changed for ${entry.fullName ?? entry.wallet}`,
        body: `${TAX_CATEGORIES[category]?.label}. Income claimed from now on is taxed at this category's rate.`,
      });
      setTaxReason("");
      await queryClient.invalidateQueries();
      setTimeout(() => void queryClient.invalidateQueries(), 1_500);
    } catch (error) {
      toast.push({ tone: "error", title: "Tax category change failed", body: (error as Error).message });
    } finally {
      setBusy(null);
    }
  }

  async function act(kind: "renew" | "revoke") {
    setBusy(kind);
    try {
      await apiFetch(`/compliance/investors/${entry.wallet}/${kind}`, {
        method: "POST",
        token,
        body: kind === "renew" ? { validityDays: Number(days), note } : { reason },
      });
      toast.push({
        tone: "success",
        title: kind === "renew" ? `KYC renewed for ${entry.fullName ?? entry.wallet}` : `${entry.fullName ?? entry.wallet} revoked`,
        body: kind === "renew" ? "The identity registry has the new expiry date." : "The wallet can no longer send or receive shares.",
      });
      await queryClient.invalidateQueries();
      // The register reads the registry through the indexer: refresh again once it has the event.
      setTimeout(() => void queryClient.invalidateQueries(), 1_500);
      onDone();
    } catch (error) {
      toast.push({ tone: "error", title: kind === "renew" ? "Renewal failed" : "Revocation failed", body: (error as Error).message });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="grid gap-4 rounded-xl border border-slate-200 bg-white p-4 lg:grid-cols-2">
      <div className="space-y-2 text-sm text-slate-600 lg:col-span-2">
        <p>
          Wallet <AddressTag address={entry.wallet} full /> · registered {formatDate(entry.registeredAt)}
          {entry.approvedBy && (
            <>
              {" "}
              · approved by <AddressTag address={entry.approvedBy} />
            </>
          )}
        </p>
        {!canAct && <Notice>Only the compliance officer can renew or revoke an investor.</Notice>}
      </div>
      {revoked ? (
        <div className="lg:col-span-2">
          <Notice>This wallet was revoked. The investor must submit a new application to be verified again.</Notice>
        </div>
      ) : (
        <>
          <div className="space-y-3">
            <p className="text-sm font-semibold text-slate-900">Renew KYC</p>
            <Field label="Valid for (days)">
              <Input type="number" min={30} max={1095} value={days} onChange={(e) => setDays(e.target.value)} disabled={!canAct} />
            </Field>
            <Field label="Review note" hint="What you checked. Kept in the audit trail.">
              <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} disabled={!canAct} placeholder="Annual refresh: address and sanctions re-screened" />
            </Field>
            <Button
              variant="accent"
              size="sm"
              loading={busy === "renew"}
              disabled={!canAct || !!busy || note.trim().length < 5 || Number(days) < 30 || Number(days) > 1095}
              onClick={() => void act("renew")}
            >
              Renew in registry
            </Button>
          </div>
          <div className="space-y-3">
            <p className="text-sm font-semibold text-slate-900">Revoke verification</p>
            <Field label="Reason" hint="Kept in the audit trail. Holdings stay in place but cannot move.">
              <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} disabled={!canAct} />
            </Field>
            <Button variant="danger" size="sm" loading={busy === "revoke"} disabled={!canAct || !!busy || reason.trim().length < 5} onClick={() => void act("revoke")}>
              Revoke wallet
            </Button>
          </div>
          <div className="space-y-3 border-t border-slate-100 pt-4 lg:col-span-2 lg:grid lg:grid-cols-2 lg:gap-4 lg:space-y-0">
            <div className="space-y-3">
              <p className="text-sm font-semibold text-slate-900">Withholding-tax category</p>
              <Field label="Category" hint="Written to the identity registry. Each asset deducts tax at its rate for this category.">
                <Select value={category} onChange={(e) => setCategory(Number(e.target.value))} disabled={!canAct}>
                  {TAX_CATEGORIES.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <div className="space-y-3">
              <Field label="Reason for the change" hint="Kept in the audit trail, for example the proof of return received.">
                <Textarea rows={2} value={taxReason} onChange={(e) => setTaxReason(e.target.value)} disabled={!canAct} />
              </Field>
              <Button
                size="sm"
                variant="secondary"
                loading={busy === "tax"}
                disabled={!canAct || !!busy || category === entry.taxCategory || taxReason.trim().length < 5}
                onClick={() => void changeCategory()}
              >
                Change tax category
              </Button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
