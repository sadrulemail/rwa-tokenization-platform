"use client";

import { type AppRole, fiscalYearOf, TAX_CATEGORIES } from "@rwa/contracts";
import { Printer } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { Fragment, type ReactNode, Suspense, useState } from "react";
import { isAddress } from "viem";

import { RequireRole } from "@/components/guard";
import { useAssetName } from "@/components/asset-card";
import { InvestorPicker } from "@/components/investor-picker";
import { Button, Card, Empty, Field, Notice, PageHeader, Select, Skeleton, TxLink } from "@/components/ui";
import type { TaxCertificate } from "@/lib/api";
import { BRAND_NAME } from "@/lib/env";
import { countryName, digits, formatBps, formatDate, formatNumber, formatTaka } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { useTaxCertificate } from "@/lib/queries";
import { useSession } from "@/lib/session";

const STAFF: AppRole[] = ["ADMIN", "COMPLIANCE_OFFICER", "TREASURY"];

/** The current income year (July to June, Dhaka time) and the ones before it, newest first. */
function recentFiscalYears(now: Date, count = 6): string[] {
  const current = Number(fiscalYearOf(now).slice(0, 4));
  return Array.from({ length: count }, (_, i) => {
    const start = current - i;
    return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
  });
}

export default function TaxCertificatePage() {
  return (
    <RequireRole roles={["INVESTOR", ...STAFF]}>
      <Suspense fallback={<Skeleton className="h-96" />}>
        <Certificate />
      </Suspense>
    </RequireRole>
  );
}

function Certificate() {
  const { t } = useI18n();
  const { role } = useSession();
  const params = useSearchParams();
  const router = useRouter();
  const staff = role !== "INVESTOR";
  const wallet = staff ? (params.get("wallet") ?? "") : undefined;
  const [years] = useState(() => recentFiscalYears(new Date()));
  const [fy, setFy] = useState(years[0]!);
  const ready = !staff || isAddress(wallet ?? "");
  const certificate = useTaxCertificate({ fy: ready ? fy : "", wallet: staff ? wallet : undefined });

  return (
    <>
      <div className="print:hidden">
        <PageHeader
          title={t("tc.title")}
          description={t("tc.body")}
          action={
            <Button size="sm" variant="secondary" onClick={() => window.print()} disabled={!certificate.data}>
              <Printer className="h-4 w-4" aria-hidden /> {t("tc.print")}
            </Button>
          }
        />
        <Card className="mb-6 p-5">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {staff && (
              <InvestorPicker
                wallet={wallet ?? ""}
                onChange={(w) => router.replace(w ? `/tax-certificate?wallet=${w}` : "/tax-certificate")}
                canList={role === "ADMIN" || role === "COMPLIANCE_OFFICER"}
              />
            )}
            <Field label={t("tc.fy")}>
              <Select value={fy} onChange={(e) => setFy(e.target.value)}>
                {years.map((y) => (
                  <option key={y} value={y}>
                    {t("tc.fyOption", { fy: digits(y) })}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
        </Card>
      </div>

      {!ready ? (
        <Card>
          <Empty title={t("st.chooseInvestor")} body={t("st.chooseInvestorBody")} />
        </Card>
      ) : certificate.isLoading ? (
        <Skeleton className="h-96" />
      ) : certificate.error ? (
        <Notice tone="rose" title={t("tc.error")}>
          {(certificate.error as Error).message}
        </Notice>
      ) : certificate.data ? (
        <CertificateView c={certificate.data} />
      ) : null}
    </>
  );
}

function CertificateView({ c }: { c: TaxCertificate }) {
  const { t, tx, lang } = useI18n();
  const assetName = useAssetName();
  const category = TAX_CATEGORIES[c.investor.taxCategory];
  const issued = new Date(`${c.issuedOn}T00:00:00+06:00`);

  return (
    <Card className="p-6 print:border-0 print:shadow-none">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{c.payer.name || BRAND_NAME}</p>
          <h2 className="mt-1 text-xl font-semibold text-slate-900">{t("tc.heading")}</h2>
          <p className="mt-1 text-sm text-slate-600">
            {t("tc.forYear", { fy: digits(c.fiscalYear), from: formatDate(c.from), to: formatDate(c.to) })}
          </p>
        </div>
        <p className="text-sm text-slate-500">{t("tc.issuedOn", { date: formatDate(issued) })}</p>
      </div>

      <div className="grid gap-6 border-b border-slate-200 py-5 text-sm sm:grid-cols-2">
        <dl className="space-y-1.5">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{t("tc.payer")}</p>
          <p className="font-medium text-slate-900">{c.payer.name || BRAND_NAME}</p>
          <Line label={t("tc.tin")} value={c.payer.tin ? digits(c.payer.tin) : "—"} />
        </dl>
        <dl className="space-y-1.5">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{t("tc.investor")}</p>
          <p className="font-medium text-slate-900">{c.investor.name ?? "—"}</p>
          {c.investor.address && <p className="text-slate-600">{c.investor.address}</p>}
          <Line label={t("tc.tin")} value={c.investor.tin ? digits(c.investor.tin) : t("tc.noTin")} />
          <Line
            label={t("tc.category")}
            value={category ? (lang === "bn" ? category.labelBn : category.label) : c.investor.taxCategoryLabel}
          />
          {c.investor.residency && (
            <Line
              label={t("tc.residency")}
              value={[
                tx(`residency.${c.investor.residency}`, c.investor.residency),
                // A resident's country is Bangladesh by definition; name it for non-residents only.
                c.investor.residency === "RESIDENT"
                  ? null
                  : c.investor.countryCode
                    ? countryName(c.investor.countryCode, c.investor.country ?? undefined)
                    : c.investor.country,
              ]
                .filter(Boolean)
                .join(", ")}
            />
          )}
          <Line label={t("tc.wallet")} value={<span className="break-all font-mono text-xs">{c.investor.wallet}</span>} />
        </dl>
      </div>

      <div className="grid grid-cols-3 gap-4 border-b border-slate-200 py-5">
        <Total label={t("tc.gross")} value={formatTaka(c.totals.gross)} />
        <Total label={t("tc.tax")} value={formatTaka(c.totals.tax)} strong />
        <Total label={t("tc.net")} value={formatTaka(c.totals.net)} />
      </div>

      {c.assets.length ? (
        <div className="overflow-x-auto py-5">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-500">
                <th className="py-2 pr-4 font-medium">{t("th.date")}</th>
                <th className="py-2 pr-4 text-right font-medium">{t("th.gross")}</th>
                <th className="py-2 pr-4 text-right font-medium">{t("th.rate")}</th>
                <th className="py-2 pr-4 text-right font-medium">{t("th.tax")}</th>
                <th className="py-2 pr-4 text-right font-medium">{t("th.net")}</th>
                <th className="py-2 font-medium print:hidden">{t("th.tx")}</th>
              </tr>
            </thead>
            <tbody>
              {c.assets.map((a) => (
                <Fragment key={a.token}>
                  <tr className="bg-slate-50">
                    <td className="py-2 pr-4 font-medium text-slate-900" colSpan={6}>
                      {assetName(a.token, a.name)} <span className="font-mono text-xs text-slate-500">{a.symbol}</span>
                      <span className="ml-2 text-xs font-normal text-slate-500">
                        {t("tc.payments", { n: formatNumber(a.payments.length) })}
                      </span>
                    </td>
                  </tr>
                  {a.payments.map((p) => (
                    <tr key={p.txHash} className="border-b border-slate-100">
                      <td className="py-2 pr-4">{formatDate(p.timestamp)}</td>
                      <td className="py-2 pr-4 text-right tabular-nums">{formatTaka(p.gross)}</td>
                      <td className="py-2 pr-4 text-right tabular-nums">{formatBps(p.rateBps)}</td>
                      <td className="py-2 pr-4 text-right tabular-nums">{formatTaka(p.tax)}</td>
                      <td className="py-2 pr-4 text-right tabular-nums">{formatTaka(p.net)}</td>
                      <td className="py-2 print:hidden">
                        <TxLink hash={p.txHash} />
                      </td>
                    </tr>
                  ))}
                  <tr className="border-b border-slate-200 font-medium">
                    <td className="py-2 pr-4 text-slate-500">{a.symbol}</td>
                    <td className="py-2 pr-4 text-right tabular-nums">{formatTaka(a.gross)}</td>
                    <td />
                    <td className="py-2 pr-4 text-right tabular-nums">{formatTaka(a.tax)}</td>
                    <td className="py-2 pr-4 text-right tabular-nums">{formatTaka(a.net)}</td>
                    <td className="print:hidden" />
                  </tr>
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty title={t("tc.empty", { fy: digits(c.fiscalYear) })} />
      )}

      <p className="border-t border-slate-200 pt-4 text-xs leading-relaxed text-slate-500">{t("tc.note")}</p>
    </Card>
  );
}

function Line({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex gap-2">
      <dt className="w-32 shrink-0 text-slate-500">{label}</dt>
      <dd className="min-w-0 text-slate-800">{value}</dd>
    </div>
  );
}

function Total({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div>
      <p className="text-xs text-slate-500">{label}</p>
      <p className={`mt-1 text-lg tabular-nums ${strong ? "font-semibold text-slate-900" : "text-slate-800"}`}>{value}</p>
    </div>
  );
}
