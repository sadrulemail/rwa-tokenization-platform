"use client";

import { useState } from "react";

import { ActivityFeed } from "@/components/activity-feed";
import { Card, CardHeader, PageHeader, Select } from "@/components/ui";
import { useI18n } from "@/lib/i18n";
import { useActivity, useAssets } from "@/lib/queries";

export default function ActivityPage() {
  const { t } = useI18n();
  const assets = useAssets();
  const [token, setToken] = useState("");
  const activity = useActivity({ token: token || undefined, limit: 150 });

  return (
    <>
      <PageHeader
        title={t("activity.title")}
        description={t("activity.body")}
      />
      <Card>
        <CardHeader
          title={t("activity.events")}
          description={t("activity.newest")}
          action={
            <Select value={token} onChange={(e) => setToken(e.target.value)} className="w-56" aria-label={t("activity.filter")}>
              <option value="">{t("activity.all")}</option>
              {assets.data?.map((a) => (
                <option key={a.token} value={a.token}>
                  {a.symbol} · {a.name}
                </option>
              ))}
            </Select>
          }
        />
        <ActivityFeed items={activity.data} loading={activity.isLoading} />
      </Card>
    </>
  );
}
