"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

import type { AppRole } from "@rwa/contracts";

import { RequireRole } from "@/components/guard";
import { cx } from "@/components/ui";
import { useSession } from "@/lib/session";

const COMPLIANCE: AppRole[] = ["ADMIN", "COMPLIANCE_OFFICER"];
const REGISTER: AppRole[] = ["ADMIN", "COMPLIANCE_OFFICER", "ASSET_MANAGER", "TREASURY"];

/** Tabs a role cannot use are hidden; the API enforces the same limits. */
const TABS: { href: string; label: string; roles?: AppRole[] }[] = [
  { href: "/admin", label: "Overview" },
  { href: "/admin/kyc", label: "KYC reviews", roles: COMPLIANCE },
  { href: "/admin/investors", label: "Investors", roles: COMPLIANCE },
  { href: "/admin/requests", label: "Approvals", roles: ["ADMIN", "COMPLIANCE_OFFICER", "ASSET_MANAGER", "VALUATOR", "TREASURY"] },
  { href: "/admin/assets", label: "Assets" },
  { href: "/admin/reports", label: "Reports", roles: REGISTER },
  { href: "/admin/audit", label: "Audit trail", roles: COMPLIANCE },
];

export default function AdminLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { role } = useSession();
  const tabs = TABS.filter((t) => !t.roles || (role && t.roles.includes(role)));
  return (
    <RequireRole roles={["ADMIN", "COMPLIANCE_OFFICER", "ASSET_MANAGER", "VALUATOR", "TREASURY", "TRUSTEE"]}>
      <nav className="mb-6 flex gap-1 overflow-x-auto border-b border-slate-200 print:hidden">
        {tabs.map((t) => {
          const active = t.href === "/admin" ? pathname === "/admin" : pathname.startsWith(t.href);
          return (
            <Link
              key={t.href}
              href={t.href}
              className={cx(
                "-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium",
                active ? "border-teal-600 text-slate-900" : "border-transparent text-slate-500 hover:text-slate-800",
              )}
            >
              {t.label}
            </Link>
          );
        })}
      </nav>
      {children}
    </RequireRole>
  );
}
