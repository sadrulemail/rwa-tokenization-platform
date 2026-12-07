"use client";

import { ConnectButton } from "@rainbow-me/rainbowkit";
import { Landmark, Languages } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";

import { BRAND_NAME, BRAND_TAGLINE, IS_LOCAL_CHAIN } from "@/lib/env";
import { useI18n } from "@/lib/i18n";
import type { MessageKey } from "@/lib/messages";
import { useSession } from "@/lib/session";
import { Badge, cx } from "./ui";

export function Header() {
  const pathname = usePathname();
  const { role, isStaff, status } = useSession();
  const { lang, setLang, t } = useI18n();
  const investor = status === "authenticated" && !isStaff;
  const links: { href: string; label: MessageKey }[] = [
    { href: "/", label: "nav.marketplace" },
    ...(investor
      ? [
          { href: "/portfolio", label: "nav.portfolio" as const },
          { href: "/statements", label: "nav.statements" as const },
          { href: "/tax-certificate", label: "nav.tax" as const },
          { href: "/onboarding", label: "nav.verification" as const },
        ]
      : []),
    ...(isStaff ? [{ href: "/admin", label: "nav.operations" as const }] : []),
    { href: "/activity", label: "nav.activity" },
  ];
  const active = (href: string) => (href === "/" ? pathname === "/" : pathname.startsWith(href));

  return (
    <header className="sticky top-0 z-40 border-b border-slate-800 bg-slate-950 text-white print:hidden">
      <div className="mx-auto flex max-w-7xl items-center gap-6 px-4 py-3 sm:px-6">
        <Link href="/" className="flex shrink-0 items-center gap-2">
          <span className="grid h-8 w-8 place-items-center rounded-lg bg-teal-500 text-slate-950">
            <Landmark className="h-4.5 w-4.5" aria-hidden />
          </span>
          <span className="hidden text-sm font-semibold leading-tight sm:block">
            {BRAND_NAME}
            <span className="block text-xs font-normal text-slate-400">{BRAND_TAGLINE}</span>
          </span>
        </Link>
        <nav className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto text-sm">
          {links.map((l) => (
            <Link
              key={l.href}
              href={l.href}
              className={cx(
                "whitespace-nowrap rounded-md px-3 py-1.5 font-medium transition-colors",
                active(l.href) ? "bg-white/10 text-white" : "text-slate-300 hover:text-white",
              )}
            >
              {t(l.label)}
            </Link>
          ))}
        </nav>
        <div className="flex shrink-0 items-center gap-3">
          {IS_LOCAL_CHAIN && (
            <span className="hidden lg:block">
              <Badge tone="amber">{t("header.localChain")}</Badge>
            </span>
          )}
          <button
            type="button"
            onClick={() => setLang(lang === "en" ? "bn" : "en")}
            className="inline-flex items-center gap-1.5 rounded-md border border-white/15 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/10"
            aria-label={t("lang.switchLabel")}
            title={t("lang.switchLabel")}
            lang={lang === "en" ? "bn" : "en"}
          >
            <Languages className="h-3.5 w-3.5" aria-hidden />
            {t("lang.switch")}
          </button>
          {role && <span className="hidden text-xs text-slate-300 md:block">{t(`role.${role}` as MessageKey)}</span>}
          <ConnectButton label={t("wallet.connect")} accountStatus="address" chainStatus="none" showBalance={false} />
        </div>
      </div>
    </header>
  );
}
