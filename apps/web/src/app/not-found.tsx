"use client";

import Link from "next/link";

import { useI18n } from "@/lib/i18n";

export default function NotFound() {
  const { t } = useI18n();
  return (
    <div className="py-24 text-center">
      <p className="text-sm font-semibold text-teal-700">404</p>
      <h1 className="mt-2 text-2xl font-semibold text-slate-900">{t("common.notFound")}</h1>
      <Link href="/" className="mt-6 inline-block text-sm font-medium text-teal-700 underline">
        {t("common.backToMarketplace")}
      </Link>
    </div>
  );
}
