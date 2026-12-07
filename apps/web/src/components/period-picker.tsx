"use client";

import { dhakaDay, fiscalYearOf, fiscalYearRange } from "@rwa/contracts";

import { useI18n } from "@/lib/i18n";
import type { MessageKey } from "@/lib/messages";
import { Field, Input, Select } from "./ui";

export type Period = { preset: string; from: string; to: string };

/** "YYYY-MM-DD" for a calendar date; month and day may overflow, as with Date.UTC. */
const day = (year: number, month: number, date: number) => new Date(Date.UTC(year, month - 1, date)).toISOString().slice(0, 10);

/**
 * Reporting periods on the Dhaka calendar. The income year in Bangladesh runs 1 July to 30 June,
 * so the fiscal-year presets come first; calendar periods are there for everything else.
 */
export function presetPeriod(preset: string, now = new Date()): Period {
  const today = dhakaDay(now);
  const [year, month, date] = today.split("-").map(Number) as [number, number, number];
  switch (preset) {
    case "last-fy": {
      const [startYear] = fiscalYearOf(now).split("-").map(Number) as [number];
      const range = fiscalYearRange(`${startYear - 1}-${String(startYear % 100).padStart(2, "0")}`)!;
      return { preset, from: range.from, to: range.to };
    }
    case "this-month":
      return { preset, from: day(year, month, 1), to: today };
    case "last-month":
      return { preset, from: day(year, month - 1, 1), to: day(year, month, 0) };
    case "last-quarter": {
      const quarterStart = Math.floor((month - 1) / 3) * 3 + 1;
      return { preset, from: day(year, quarterStart - 3, 1), to: day(year, quarterStart, 0) };
    }
    case "last-12-months":
      return { preset, from: day(year - 1, month, date + 1), to: today };
    case "ytd":
      return { preset, from: `${year}-01-01`, to: today };
    case "last-year":
      return { preset, from: `${year - 1}-01-01`, to: `${year - 1}-12-31` };
    case "all":
      return { preset, from: "", to: "" };
    case "fy":
    default:
      return { preset: "fy", from: fiscalYearRange(fiscalYearOf(now))!.from, to: today };
  }
}

const PRESETS: [string, MessageKey][] = [
  ["fy", "pp.fy"],
  ["last-fy", "pp.lastFy"],
  ["this-month", "pp.thisMonth"],
  ["last-month", "pp.lastMonth"],
  ["last-quarter", "pp.lastQuarter"],
  ["last-12-months", "pp.last12"],
  ["ytd", "pp.ytd"],
  ["last-year", "pp.lastYear"],
  ["custom", "pp.custom"],
];

export function PeriodPicker({ value, onChange, allowAll }: { value: Period; onChange: (p: Period) => void; allowAll?: boolean }) {
  const { t } = useI18n();
  const presets = allowAll ? [["all", "pp.all"] as [string, MessageKey], ...PRESETS] : PRESETS;
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <Field label={t("pp.period")}>
        <Select
          value={value.preset}
          onChange={(e) => onChange(e.target.value === "custom" ? { ...value, preset: "custom" } : presetPeriod(e.target.value))}
        >
          {presets.map(([id, label]) => (
            <option key={id} value={id}>
              {t(label)}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={t("pp.from")}>
        <Input type="date" value={value.from} max={value.to || undefined} onChange={(e) => onChange({ ...value, preset: "custom", from: e.target.value })} />
      </Field>
      <Field label={t("pp.to")}>
        <Input type="date" value={value.to} min={value.from || undefined} onChange={(e) => onChange({ ...value, preset: "custom", to: e.target.value })} />
      </Field>
    </div>
  );
}
