"use client";

import { Calculator, ShieldCheck, Users, Workflow } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { AssetCard } from "@/components/asset-card";
import { Card, Notice, Skeleton, Stat, Tabs } from "@/components/ui";
import { formatNumber, formatTaka } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { MessageKey } from "@/lib/messages";
import { useAssets, useSummary } from "@/lib/queries";
import { useSession } from "@/lib/session";

type Filter = "all" | "shariah";

const FEATURES: [typeof ShieldCheck, MessageKey, MessageKey][] = [
  [ShieldCheck, "home.f1Title", "home.f1Body"],
  [Workflow, "home.f2Title", "home.f2Body"],
  [Calculator, "home.f3Title", "home.f3Body"],
  [Users, "home.f4Title", "home.f4Body"],
];

export default function MarketplacePage() {
  const { t } = useI18n();
  const summary = useSummary();
  const assets = useAssets();
  const { status, me, isStaff } = useSession();
  const [filter, setFilter] = useState<Filter>("all");
  const kyc = me?.kyc?.status;
  const shown = filter === "shariah" ? assets.data?.filter((a) => a.shariah) : assets.data;

  return (
    <div className="space-y-8">
      <section className="overflow-hidden rounded-3xl bg-slate-950 px-6 py-8 text-white sm:px-10 sm:py-10">
        <div className="max-w-3xl">
          <p className="text-sm font-medium text-teal-300">{t("home.kicker")}</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">{t("home.title")}</h1>
          <p className="mt-3 text-slate-300">{t("home.body")}</p>
        </div>
        <div className="mt-8 grid grid-cols-2 gap-6 border-t border-white/10 pt-6 sm:grid-cols-4">
          {summary.data ? (
            <>
              <DarkStat label={t("home.issued")} value={formatTaka(summary.data.marketValue, { compact: true })} />
              <DarkStat label={t("home.income")} value={formatTaka(summary.data.incomeDistributed, { compact: true })} />
              <DarkStat label={t("home.investors")} value={formatNumber(summary.data.investors)} />
              <DarkStat label={t("home.assets")} value={formatNumber(summary.data.assets)} />
            </>
          ) : (
            [0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-12 bg-white/10" />)
          )}
        </div>
      </section>

      {status === "authenticated" && !isStaff && kyc !== "APPROVED" && (
        <Notice tone="amber" title={kyc === "SUBMITTED" ? t("home.reviewTitle") : t("home.startTitle")}>
          {kyc === "SUBMITTED" ? (
            t("home.reviewBody")
          ) : (
            <>
              {t("home.startBody")}{" "}
              <Link href="/onboarding" className="font-semibold underline">
                {t("home.startLink")}
              </Link>
            </>
          )}
        </Notice>
      )}

      <section>
        <div className="mb-4 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">{t("home.assetsTitle")}</h2>
            <p className="text-sm text-slate-500">{t("home.assetsBody")}</p>
          </div>
          <Tabs<Filter>
            value={filter}
            onChange={setFilter}
            items={[
              { id: "all", label: t("home.filterAll") },
              { id: "shariah", label: t("home.filterShariah") },
            ]}
          />
        </div>
        {assets.isLoading ? (
          <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-80" />
            ))}
          </div>
        ) : assets.error ? (
          <Notice tone="rose" title={t("home.loadError")}>
            {(assets.error as Error).message}
          </Notice>
        ) : shown?.length ? (
          <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
            {shown.map((a) => (
              <AssetCard key={a.token} asset={a} />
            ))}
          </div>
        ) : (
          <Card className="p-8 text-center text-sm text-slate-500">
            {filter === "shariah" ? t("home.emptyShariah") : t("home.empty")}
          </Card>
        )}
      </section>

      <section className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
        {FEATURES.map(([Icon, title, body]) => (
          <Card key={title} className="p-5">
            <Icon className="h-5 w-5 text-teal-600" aria-hidden />
            <p className="mt-3 font-semibold text-slate-900">{t(title)}</p>
            <p className="mt-1 text-sm text-slate-500">{t(body)}</p>
          </Card>
        ))}
      </section>
    </div>
  );
}

function DarkStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="[&_p:first-child]:text-slate-400 [&_p:nth-child(2)]:text-white">
      <Stat label={label} value={value} />
    </div>
  );
}
