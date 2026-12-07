"use client";

import { ConnectButton } from "@rainbow-me/rainbowkit";
import type { AppRole } from "@rwa/contracts";
import type { ReactNode } from "react";

import { useI18n } from "@/lib/i18n";
import { useSession } from "@/lib/session";
import { Card, Empty, Skeleton } from "./ui";

/** Renders children only for a signed-in wallet with one of the given roles. */
export function RequireRole({ roles, children }: { roles?: AppRole[]; children: ReactNode }) {
  const { status, role } = useSession();
  const { t } = useI18n();
  if (status === "loading") return <Skeleton className="h-48" />;
  if (status !== "authenticated") {
    return (
      <Card>
        <Empty
          title={t("guard.connectTitle")}
          body={t("guard.connectBody")}
          action={
            <div className="flex justify-center">
              <ConnectButton label={t("wallet.connect")} />
            </div>
          }
        />
      </Card>
    );
  }
  if (roles && (!role || !roles.includes(role))) {
    return (
      <Card>
        <Empty title={t("guard.roleTitle")} body={t("guard.roleBody")} />
      </Card>
    );
  }
  return <>{children}</>;
}
