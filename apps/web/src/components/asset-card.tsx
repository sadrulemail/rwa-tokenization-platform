"use client";

import { Building2, Factory, Landmark, MapPin, MoonStar, ScrollText } from "lucide-react";
import Link from "next/link";
import { useCallback } from "react";

import type { Asset } from "@/lib/api";
import { formatBps, formatNumber, formatPct, formatTaka, TAKA, toNumber } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { useAssets } from "@/lib/queries";
import { Badge, type Tone } from "./ui";

export const CLASS_STYLE: { icon: typeof Building2; tone: Tone; band: string }[] = [
  { icon: Building2, tone: "teal", band: "from-teal-600 to-teal-800" },
  { icon: Landmark, tone: "blue", band: "from-blue-700 to-indigo-900" },
  { icon: Factory, tone: "amber", band: "from-amber-600 to-orange-800" },
  { icon: ScrollText, tone: "violet", band: "from-violet-700 to-purple-900" },
];

export function navChange(asset: Asset): number {
  const first = toNumber(asset.initialNavPerShare ?? asset.navPerShare, TAKA);
  const now = toNumber(asset.navPerShare, TAKA);
  return first ? now / first - 1 : 0;
}

/** Name, location, description and highlights in the reader's language, falling back to English. */
export function useAssetText(asset: Asset) {
  const { lang } = useI18n();
  const bn = lang === "bn";
  return {
    name: (bn && asset.nameBn) || asset.name,
    location: (bn && asset.locationBn) || asset.location,
    description: (bn && asset.descriptionBn) || asset.description,
    highlights: bn && asset.highlightsBn?.length ? asset.highlightsBn : (asset.highlights ?? []),
  };
}

/**
 * Asset name in the reader's language for lists that carry only the on-chain (English) name, such as
 * holdings, statements and certificates. Uses the marketplace list, which is already cached.
 */
export function useAssetName() {
  const { lang } = useI18n();
  const assets = useAssets();
  return useCallback(
    (token: string, fallback: string) => {
      if (lang !== "bn") return fallback;
      const match = assets.data?.find((a) => a.token.toLowerCase() === token.toLowerCase());
      return match?.nameBn || fallback;
    },
    [lang, assets.data],
  );
}

export function AssetCard({ asset }: { asset: Asset }) {
  const { t, tx } = useI18n();
  const text = useAssetText(asset);
  const style = CLASS_STYLE[asset.assetClass] ?? CLASS_STYLE[0]!;
  const Icon = style.icon;
  const sold = toNumber(asset.totalSupply, 18) / Math.max(toNumber(asset.maxSupply, 18), 1);
  const change = navChange(asset);

  return (
    <Link
      href={`/assets/${asset.token}`}
      className="group flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm transition-shadow hover:shadow-md"
    >
      <div className={`relative bg-gradient-to-br ${style.band} px-5 py-5 text-white`}>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-medium uppercase tracking-wider text-white/70">
              {tx(`assetClass.${asset.assetClass}`, String(asset.assetClass))}
            </p>
            <h3 className="mt-1 text-lg font-semibold leading-snug">{text.name}</h3>
          </div>
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white/15">
            <Icon className="h-5 w-5" aria-hidden />
          </span>
        </div>
        {text.location && (
          <p className="mt-3 flex items-center gap-1 text-sm text-white/80">
            <MapPin className="h-3.5 w-3.5" aria-hidden />
            {text.location}
          </p>
        )}
      </div>
      <div className="grid grid-cols-3 gap-3 px-5 py-4">
        <div>
          <p className="text-xs text-slate-500">{t("card.nav")}</p>
          <p className="font-semibold tabular-nums text-slate-900">{formatTaka(asset.navPerShare)}</p>
          <p className={`text-xs tabular-nums ${change >= 0 ? "text-teal-700" : "text-rose-600"}`}>{formatPct(change)}</p>
        </div>
        <div>
          <p className="text-xs text-slate-500">{t("card.yield")}</p>
          <p className="font-semibold tabular-nums text-slate-900">
            {asset.targetYieldBps != null ? formatBps(asset.targetYieldBps, 1) : "—"}
          </p>
          <p className="text-xs text-slate-500">
            {asset.distributionFrequency ? tx(`freq.${asset.distributionFrequency}`, asset.distributionFrequency) : ""}
          </p>
        </div>
        <div>
          <p className="text-xs text-slate-500">{t("card.holders")}</p>
          <p className="font-semibold tabular-nums text-slate-900">{formatNumber(asset.holderCount)}</p>
          <p className="text-xs text-slate-500">{t("card.issued", { amount: formatTaka(asset.marketValue, { compact: true }) })}</p>
        </div>
      </div>
      <div className="mt-auto px-5 pb-5">
        <div className="flex items-center justify-between text-xs text-slate-500">
          <span>{t("card.sold", { pct: formatPct(sold, 1).replace("+", "") })}</span>
          <span className="font-mono">{asset.symbol}</span>
        </div>
        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-100">
          <div className="h-full rounded-full bg-teal-500" style={{ width: `${Math.min(sold * 100, 100)}%` }} />
        </div>
        <div className="mt-3 flex flex-wrap gap-1.5">
          {asset.shariah && (
            <Badge tone="teal">
              <MoonStar className="mr-1 inline h-3 w-3" aria-hidden />
              {t("status.shariah")}
            </Badge>
          )}
          {asset.minTier != null && asset.minTier > 1 && (
            <Badge tone="blue">{t("card.tierOnly", { tier: tx(`tier.${asset.minTier}`, String(asset.minTier)) })}</Badge>
          )}
          {asset.minTier === 1 && <Badge tone="teal">{t("card.retail")}</Badge>}
          {!!asset.blockedCountries?.length && <Badge tone="amber">{t("card.countries")}</Badge>}
          {asset.paused && <Badge tone="rose">{t("status.paused")}</Badge>}
          {asset.status !== 0 && <Badge tone="rose">{asset.status === 1 ? t("status.suspended") : t("status.retired")}</Badge>}
        </div>
      </div>
    </Link>
  );
}
