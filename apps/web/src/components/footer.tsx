"use client";

import { BRAND_NAME, OPERATOR_NAME, SUPPORT_EMAIL } from "@/lib/env";
import { digits } from "@/lib/format";
import { useI18n } from "@/lib/i18n";

/** Operator, support contact and the risk warning an investment platform shows on every page. */
export function Footer() {
  const { t } = useI18n();
  const year = digits(String(new Date().getFullYear()));
  return (
    <footer className="mt-6 border-t border-slate-200 bg-white print:hidden">
      <div className="mx-auto grid max-w-7xl gap-6 px-4 py-8 text-xs leading-relaxed text-slate-500 sm:px-6 md:grid-cols-3">
        <div>
          <p className="text-sm font-semibold text-slate-800">{BRAND_NAME}</p>
          <p className="mt-1">{OPERATOR_NAME ? t("footer.operatedBy", { name: OPERATOR_NAME }) : t("footer.tagline")}</p>
          {SUPPORT_EMAIL && (
            <p className="mt-1">
              {t("footer.support")}{" "}
              <a href={`mailto:${SUPPORT_EMAIL}`} className="font-medium text-teal-700 hover:underline">
                {SUPPORT_EMAIL}
              </a>
            </p>
          )}
        </div>
        <div className="md:col-span-2">
          <p className="font-semibold text-slate-700">{t("footer.riskTitle")}</p>
          <p className="mt-1">{t("footer.risk")}</p>
          <p className="mt-2">{t("footer.settlement", { year, name: OPERATOR_NAME || BRAND_NAME })}</p>
        </div>
      </div>
    </footer>
  );
}
