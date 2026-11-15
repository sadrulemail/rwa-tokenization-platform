"use client";

import { isoDay } from "@/lib/format";
import { Field, Input, Select } from "./ui";

export type Period = { preset: string; from: string; to: string };

const startOfMonth = (d: Date, offset = 0) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + offset, 1));

/** Reporting periods in UTC, as accountants and investors usually ask for them. */
export function presetPeriod(preset: string, today = new Date()): Period {
  const year = today.getUTCFullYear();
  switch (preset) {
    case "this-month":
      return { preset, from: isoDay(startOfMonth(today)), to: isoDay(today) };
    case "last-month":
      return { preset, from: isoDay(startOfMonth(today, -1)), to: isoDay(new Date(startOfMonth(today).getTime() - 86_400_000)) };
    case "last-quarter": {
      const q = Math.floor(today.getUTCMonth() / 3);
      const start = new Date(Date.UTC(year, (q - 1) * 3, 1));
      const end = new Date(Date.UTC(year, q * 3, 1) - 86_400_000);
      return { preset, from: isoDay(start), to: isoDay(end) };
    }
    case "last-12-months":
      return { preset, from: isoDay(new Date(Date.UTC(year - 1, today.getUTCMonth(), today.getUTCDate() + 1))), to: isoDay(today) };
    case "last-year":
      return { preset, from: `${year - 1}-01-01`, to: `${year - 1}-12-31` };
    case "all":
      return { preset, from: "", to: "" };
    case "ytd":
    default:
      return { preset: "ytd", from: `${year}-01-01`, to: isoDay(today) };
  }
}

const PRESETS: [string, string][] = [
  ["ytd", "Year to date"],
  ["this-month", "This month"],
  ["last-month", "Last month"],
  ["last-quarter", "Last quarter"],
  ["last-12-months", "Last 12 months"],
  ["last-year", "Last calendar year"],
  ["custom", "Custom dates"],
];

export function PeriodPicker({ value, onChange, allowAll }: { value: Period; onChange: (p: Period) => void; allowAll?: boolean }) {
  const presets = allowAll ? [["all", "All time"] as [string, string], ...PRESETS] : PRESETS;
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <Field label="Period">
        <Select
          value={value.preset}
          onChange={(e) => onChange(e.target.value === "custom" ? { ...value, preset: "custom" } : presetPeriod(e.target.value))}
        >
          {presets.map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="From">
        <Input type="date" value={value.from} max={value.to || undefined} onChange={(e) => onChange({ ...value, preset: "custom", from: e.target.value })} />
      </Field>
      <Field label="To">
        <Input type="date" value={value.to} min={value.from || undefined} onChange={(e) => onChange({ ...value, preset: "custom", to: e.target.value })} />
      </Field>
    </div>
  );
}
