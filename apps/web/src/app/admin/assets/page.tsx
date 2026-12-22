"use client";

import {
  ASSET_CLASSES,
  BD_DIVISIONS,
  assetComplianceAbi,
  assetFactoryAbi,
  assetRegistryAbi,
  assetTokenAbi,
  COUNTRIES,
  countryByNumeric,
  getDeployment,
  INVESTOR_TIERS,
  issuanceDeskAbi,
  mockStablecoinAbi,
  PLAN_AUTHORITIES,
  SHARIAH_STRUCTURES,
  TAX_CATEGORIES,
  WITHHOLDING_PRESETS,
  type OnchainAuditAction,
} from "@rwa/contracts";
import { type FormEvent, useState } from "react";
import { type Abi, isAddress, keccak256, toHex } from "viem";
import { useAccount, useReadContract } from "wagmi";

import { MaturityCard, MarketControlCard, PayoutsCard, PolicyCard, TrusteeCard } from "@/components/asset-controls";
import { AddressTag, Badge, Button, Card, CardHeader, Empty, Field, Input, Notice, PageHeader, Select, Skeleton, Table, Td, Textarea } from "@/components/ui";
import { apiFetch, type Asset } from "@/lib/api";
import { CHAIN_ID } from "@/lib/env";
import { formatBps, formatDate, formatShares, formatTaka, parseAmount, SHARES, TAKA } from "@/lib/format";
import { useAssets, useHolders } from "@/lib/queries";
import { useSession } from "@/lib/session";
import { useTx } from "@/lib/tx";

const deployment = getDeployment(CHAIN_ID);

export default function AdminAssetsPage() {
  const assets = useAssets();
  const { role } = useSession();
  const [choice, setSelected] = useState<string>("");
  const selected = choice || assets.data?.[0]?.token || "";
  const asset = assets.data?.find((a) => a.token === selected);

  return (
    <>
      <PageHeader
        title="Asset operations"
        description="Each action is signed by your own wallet and checked against your on-chain role."
        action={
          <Select value={selected} onChange={(e) => setSelected(e.target.value)} className="w-72" aria-label="Asset">
            {assets.data?.map((a) => (
              <option key={a.token} value={a.token}>
                {a.symbol} · {a.name}
              </option>
            ))}
          </Select>
        }
      />
      {role === "ASSET_MANAGER" && <CreateAsset />}
      {!asset ? (
        <Skeleton className="h-64" />
      ) : (
        <div className="mt-6 grid gap-6 lg:grid-cols-2">
          {(role === "VALUATOR" || role === "ADMIN") && <ValuationCard asset={asset} />}
          {(role === "TREASURY" || role === "ADMIN") && <IncomeCard asset={asset} />}
          {(role === "COMPLIANCE_OFFICER" || role === "ADMIN") && <AgentCard asset={asset} />}
          {(role === "COMPLIANCE_OFFICER" || role === "ADMIN") && <RulesCard asset={asset} />}
          {(role === "ASSET_MANAGER" || role === "ADMIN") && <AllocationCard asset={asset} />}
          {(role === "ASSET_MANAGER" || role === "ADMIN") && <StatusCard asset={asset} />}
          {role === "ASSET_MANAGER" && asset.maturityDate !== "0" && <MaturityCard asset={asset} />}
          {role === "COMPLIANCE_OFFICER" && <MarketControlCard asset={asset} />}
          {role === "TRUSTEE" && <TrusteeCard asset={asset} />}
          {(role === "TREASURY" || role === "ADMIN") && <PayoutsCard asset={asset} canToggle={role === "ADMIN"} />}
          {role === "ADMIN" && <PolicyCard asset={asset} />}
          {role === "ADMIN" && (
            <div className="lg:col-span-2">
              <WithholdingCard asset={asset} />
            </div>
          )}
          {role && CAP_TABLE_ROLES.includes(role) && (
            <div className="lg:col-span-2">
              <CapTable asset={asset} />
            </div>
          )}
        </div>
      )}
    </>
  );
}

const audit = (asset: Asset, action: OnchainAuditAction, summary: string) => ({ action, entityType: "ASSET", entityId: asset.symbol, summary });

function ValuationCard({ asset }: { asset: Asset }) {
  const tx = useTx();
  const [nav, setNav] = useState("");
  const [value, setValue] = useState("");
  const [report, setReport] = useState("");
  const navUnits = parseAmount(nav, TAKA);
  const valueUnits = parseAmount(value, TAKA);
  return (
    <Card>
      <CardHeader title="Publish valuation" description={`Current NAV ${formatTaka(asset.navPerShare)} · valued ${formatDate(asset.valuationAt)}`} />
      <div className="grid gap-4 p-5 sm:grid-cols-2">
        <Field label="NAV per share (BDT)">
          <Input value={nav} onChange={(e) => setNav(e.target.value)} placeholder="10.55" inputMode="decimal" />
        </Field>
        <Field label="Asset value (BDT)">
          <Input value={value} onChange={(e) => setValue(e.target.value)} placeholder="25,300,000" inputMode="decimal" />
        </Field>
        <div className="sm:col-span-2">
          <Field label="Valuation report reference" hint="Its keccak-256 hash is stored on-chain with the NAV.">
            <Input value={report} onChange={(e) => setReport(e.target.value)} placeholder="Knight Frank report KF-2026-118" />
          </Field>
        </div>
        <div className="sm:col-span-2">
          <Button
            loading={tx.busy}
            disabled={!navUnits || !valueUnits || report.trim().length < 3}
            onClick={() =>
              void tx
                .run(
                  "Valuation published",
                  {
                    address: asset.token,
                    abi: assetTokenAbi as Abi,
                    functionName: "updateValuation",
                    args: [navUnits, valueUnits, keccak256(toHex(report.trim()))],
                  },
                  audit(asset, "VALUATION_UPDATED", `${asset.symbol} NAV set to ${formatTaka(navUnits)} (${report.trim()})`),
                )
                .then(() => {
                  setNav("");
                  setValue("");
                  setReport("");
                })
                .catch(() => {})
            }
          >
            Publish NAV
          </Button>
        </div>
      </div>
    </Card>
  );
}

function IncomeCard({ asset }: { asset: Asset }) {
  const tx = useTx();
  const { address } = useAccount();
  const [amount, setAmount] = useState("");
  const [statement, setStatement] = useState("");
  const units = parseAmount(amount, TAKA);
  const allowance = useReadContract({
    address: deployment.settlementToken,
    abi: mockStablecoinAbi,
    functionName: "allowance",
    args: [address!, asset.token],
    query: { enabled: !!address },
  });
  const perShare = units && asset.totalSupply !== "0" ? (units * 10n ** 18n) / BigInt(asset.totalSupply) : 0n;

  const deposit = async () => {
    if (!units) return;
    if ((allowance.data ?? 0n) < units) {
      await tx.run("Taka spending approved", {
        address: deployment.settlementToken,
        abi: mockStablecoinAbi as Abi,
        functionName: "approve",
        args: [asset.token, units],
      });
    }
    await tx.run(
      "Income deposited",
      { address: asset.token, abi: assetTokenAbi as Abi, functionName: "depositIncome", args: [units, keccak256(toHex(statement.trim()))] },
      audit(asset, "INCOME_DEPOSITED", `${asset.symbol} ${statement.trim()}: ${formatTaka(units)}`),
    );
    setAmount("");
    setStatement("");
  };

  return (
    <Card>
      <CardHeader title="Distribute income" description={`${formatTaka(asset.incomeDeposited)} paid so far in ${asset.distributionCount} distributions`} />
      <div className="grid gap-4 p-5 sm:grid-cols-2">
        <Field label="Amount (BDT)" hint={perShare ? `${formatTaka(perShare)} per share to ${asset.holderCount} holders` : undefined}>
          <Input value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="95,000" inputMode="decimal" />
        </Field>
        <Field label="Period statement">
          <Input value={statement} onChange={(e) => setStatement(e.target.value)} placeholder="Net rent November 2026" />
        </Field>
        <div className="sm:col-span-2">
          <Button variant="accent" loading={tx.busy} disabled={!units || statement.trim().length < 3} onClick={() => void deposit().catch(() => {})}>
            Deposit for holders
          </Button>
        </div>
      </div>
    </Card>
  );
}

function AgentCard({ asset }: { asset: Asset }) {
  const tx = useTx();
  const [wallet, setWallet] = useState("");
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("");
  const [partial, setPartial] = useState("");
  const units = parseAmount(amount, SHARES);
  const partialUnits = parseAmount(partial, SHARES);
  const target = isAddress(wallet) ? wallet : "0x0000000000000000000000000000000000000000";
  const frozen = useReadContract({
    address: asset.token,
    abi: assetTokenAbi,
    functionName: "isFrozen",
    args: [target],
    query: { enabled: isAddress(wallet) },
  });
  const frozenShares = useReadContract({
    address: asset.token,
    abi: assetTokenAbi,
    functionName: "getFrozenTokens",
    args: [target],
    query: { enabled: isAddress(wallet) },
  });
  const partialFreeze = (freeze: boolean) =>
    tx
      .run(
        freeze ? "Shares frozen" : "Shares released",
        {
          address: asset.token,
          abi: assetTokenAbi as Abi,
          functionName: freeze ? "freezePartialTokens" : "unfreezePartialTokens",
          args: [wallet, partialUnits],
        },
        {
          action: freeze ? "SHARES_FROZEN" : "SHARES_UNFROZEN",
          entityType: "WALLET",
          entityId: wallet,
          summary: `${freeze ? "Froze" : "Released"} ${formatShares(partialUnits!)} ${asset.symbol} of ${wallet}`,
        },
      )
      .then(() => {
        setPartial("");
        void frozenShares.refetch();
      });

  return (
    <Card>
      <CardHeader
        title="Transfer agent"
        description="Pause trading, freeze a wallet or move shares by order"
        action={
          <Button
            size="sm"
            variant={asset.paused ? "accent" : "danger"}
            loading={tx.busy}
            onClick={() =>
              void tx
                .run(
                  asset.paused ? "Trading resumed" : "Trading paused",
                  { address: asset.token, abi: assetTokenAbi as Abi, functionName: asset.paused ? "unpause" : "pause" },
                  audit(asset, asset.paused ? "ASSET_UNPAUSED" : "ASSET_PAUSED", `${asset.paused ? "Resumed" : "Paused"} trading in ${asset.symbol}`),
                )
                .catch(() => {})
            }
          >
            {asset.paused ? "Resume trading" : "Pause trading"}
          </Button>
        }
      />
      <div className="space-y-4 p-5">
        <Field
          label="Wallet"
          hint={
            isAddress(wallet)
              ? `${frozen.data ? "Wallet frozen" : "Wallet not frozen"} · ${formatShares((frozenShares.data as bigint | undefined) ?? 0n)} shares frozen`
              : undefined
          }
        >
          <Input value={wallet} onChange={(e) => setWallet(e.target.value.trim())} placeholder="0x…" />
        </Field>
        <Button
          size="sm"
          variant="secondary"
          disabled={!isAddress(wallet) || tx.busy}
          onClick={() =>
            void tx
              .run(
                frozen.data ? "Wallet unfrozen" : "Wallet frozen",
                { address: asset.token, abi: assetTokenAbi as Abi, functionName: "setAddressFrozen", args: [wallet, !frozen.data] },
                {
                  action: frozen.data ? "WALLET_UNFROZEN" : "WALLET_FROZEN",
                  entityType: "WALLET",
                  entityId: wallet,
                  summary: `${frozen.data ? "Unfroze" : "Froze"} ${wallet} on ${asset.symbol}`,
                },
              )
              .then(() => frozen.refetch())
              .catch(() => {})
          }
        >
          {frozen.data ? "Unfreeze wallet" : "Freeze wallet"}
        </Button>
        <div className="grid gap-3 border-t border-slate-100 pt-4 sm:grid-cols-[1fr_auto_auto] sm:items-end">
          <Field label="Freeze part of the holding (shares)" hint="For a pledge, a court order or a dispute; the rest stays tradable.">
            <Input value={partial} onChange={(e) => setPartial(e.target.value)} placeholder="2,000" inputMode="decimal" />
          </Field>
          <Button size="sm" variant="secondary" disabled={!isAddress(wallet) || !partialUnits || tx.busy} onClick={() => void partialFreeze(true).catch(() => {})}>
            Freeze shares
          </Button>
          <Button size="sm" variant="ghost" disabled={!isAddress(wallet) || !partialUnits || tx.busy} onClick={() => void partialFreeze(false).catch(() => {})}>
            Release
          </Button>
        </div>
        <div className="grid gap-3 border-t border-slate-100 pt-4 sm:grid-cols-2">
          <Field label="Forced transfer to">
            <Input value={to} onChange={(e) => setTo(e.target.value.trim())} placeholder="0x… (verified)" />
          </Field>
          <Field label="Shares">
            <Input value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="100" inputMode="decimal" />
          </Field>
        </div>
        <Button
          size="sm"
          variant="danger"
          disabled={!isAddress(wallet) || !isAddress(to) || !units || tx.busy}
          onClick={() =>
            void tx
              .run(
                "Forced transfer done",
                { address: asset.token, abi: assetTokenAbi as Abi, functionName: "forcedTransfer", args: [wallet, to, units] },
                audit(asset, "FORCED_TRANSFER", `Forced transfer of ${formatShares(units)} ${asset.symbol} from ${wallet} to ${to}`),
              )
              .catch(() => {})
          }
        >
          Force transfer from wallet
        </Button>
      </div>
    </Card>
  );
}

function RulesCard({ asset }: { asset: Asset }) {
  const tx = useTx();
  const [country, setCountry] = useState("840");
  const [minTier, setMinTier] = useState(String(asset.minTier ?? 1));
  const [maxHolders, setMaxHolders] = useState(asset.maxHolders ?? "0");
  const [lockupDate, setLockupDate] = useState(() =>
    asset.lockupUntil && asset.lockupUntil !== "0" ? new Date(Number(asset.lockupUntil) * 1000).toISOString().slice(0, 10) : "",
  );
  const [maxBalance, setMaxBalance] = useState(asset.maxBalance && asset.maxBalance !== "0" ? formatShares(asset.maxBalance).replace(/,/g, "") : "");
  const blocked = new Set(asset.blockedCountries ?? []);
  const isBlocked = blocked.has(Number(country));

  const saveRules = () =>
    tx.run(
      "Rules updated",
      {
        address: asset.compliance,
        abi: assetComplianceAbi as Abi,
        functionName: "setRules",
        args: [
          {
            minTier: Number(minTier),
            maxHolders: Number(maxHolders || 0),
            lockupUntil: BigInt(lockupDate ? Math.floor(new Date(`${lockupDate}T00:00:00Z`).getTime() / 1000) : 0),
            maxBalance: maxBalance ? (parseAmount(maxBalance, SHARES) ?? 0n) : 0n,
          },
        ],
      },
      audit(asset, "COMPLIANCE_RULES_UPDATED", `${asset.symbol} rules: tier ${minTier}+, max holders ${maxHolders || "none"}, lock-up ${lockupDate || "none"}`),
    );

  return (
    <Card>
      <CardHeader title="Compliance rules" description="Applied to every mint and investor-to-investor transfer" />
      <div className="grid gap-4 p-5 sm:grid-cols-2">
        <Field label="Minimum investor tier">
          <Select value={minTier} onChange={(e) => setMinTier(e.target.value)}>
            {[1, 2, 3].map((t) => (
              <option key={t} value={t}>
                {INVESTOR_TIERS[t]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Maximum holders (0 = none)">
          <Input value={maxHolders} onChange={(e) => setMaxHolders(e.target.value.replace(/\D/g, ""))} />
        </Field>
        <Field label="Secondary lock-up until">
          <Input type="date" value={lockupDate} onChange={(e) => setLockupDate(e.target.value)} />
        </Field>
        <Field label="Per-investor cap (shares)">
          <Input value={maxBalance} onChange={(e) => setMaxBalance(e.target.value)} placeholder="No cap" />
        </Field>
        <div className="sm:col-span-2">
          <Button size="sm" loading={tx.busy} onClick={() => void saveRules().catch(() => {})}>
            Save rules
          </Button>
        </div>
        <div className="border-t border-slate-100 pt-4 sm:col-span-2">
          <p className="text-sm text-slate-600">
            Restricted: {blocked.size ? [...blocked].map((c) => countryByNumeric(c)?.name ?? c).join(", ") : "none"}
          </p>
          <div className="mt-2 flex gap-2">
            <Select value={country} onChange={(e) => setCountry(e.target.value)} className="max-w-60">
              {COUNTRIES.map((c) => (
                <option key={c.numeric} value={c.numeric}>
                  {c.name}
                </option>
              ))}
            </Select>
            <Button
              size="sm"
              variant="secondary"
              disabled={tx.busy}
              onClick={() =>
                void tx
                  .run(
                    isBlocked ? "Country allowed" : "Country restricted",
                    { address: asset.compliance, abi: assetComplianceAbi as Abi, functionName: "setCountryBlocked", args: [Number(country), !isBlocked] },
                    audit(asset, "COUNTRY_RESTRICTION_UPDATED", `${isBlocked ? "Allowed" : "Restricted"} ${countryByNumeric(Number(country))?.name} for ${asset.symbol}`),
                  )
                  .catch(() => {})
              }
            >
              {isBlocked ? "Allow" : "Restrict"}
            </Button>
          </div>
        </div>
      </div>
    </Card>
  );
}

function AllocationCard({ asset }: { asset: Asset }) {
  const tx = useTx();
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("");
  const units = parseAmount(amount, SHARES);
  return (
    <Card>
      <CardHeader title="Propose allocation" description="A direct share issuance; a compliance officer must approve it" />
      <div className="grid gap-4 p-5 sm:grid-cols-2">
        <Field label="Investor wallet">
          <Input value={to} onChange={(e) => setTo(e.target.value.trim())} placeholder="0x…" />
        </Field>
        <Field label="Shares">
          <Input value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="1,000" />
        </Field>
        <div className="sm:col-span-2">
          <Button
            size="sm"
            loading={tx.busy}
            disabled={!isAddress(to) || !units}
            onClick={() =>
              void tx
                .run(
                  "Allocation proposed",
                  { address: deployment.issuanceDesk, abi: issuanceDeskAbi as Abi, functionName: "proposeAllocation", args: [asset.token, to, units] },
                  audit(asset, "ALLOCATION_PROPOSED", `Proposed ${formatShares(units)} ${asset.symbol} to ${to}`),
                )
                .then(() => {
                  setTo("");
                  setAmount("");
                })
                .catch(() => {})
            }
          >
            Send for approval
          </Button>
        </div>
      </div>
    </Card>
  );
}

function StatusCard({ asset }: { asset: Asset }) {
  const tx = useTx();
  return (
    <Card>
      <CardHeader title="Lifecycle" description="Suspended or retired assets accept no new subscriptions or redemptions" />
      <div className="flex flex-wrap gap-2 p-5">
        {["Active", "Suspended", "Retired"].map((label, status) => (
          <Button
            key={label}
            size="sm"
            variant={asset.status === status ? "primary" : "secondary"}
            disabled={asset.status === status || tx.busy}
            onClick={() =>
              void tx
                .run(
                  `Asset ${label.toLowerCase()}`,
                  { address: deployment.assetRegistry, abi: assetRegistryAbi as Abi, functionName: "setStatus", args: [BigInt(asset.assetId), status] },
                  audit(asset, "ASSET_STATUS_CHANGED", `${asset.symbol} set to ${label}`),
                )
                .catch(() => {})
            }
          >
            {label}
          </Button>
        ))}
      </div>
    </Card>
  );
}

/** The API serves the cap table (holder names and KYC standing) to these staff roles only. */
const CAP_TABLE_ROLES: string[] = ["ADMIN", "COMPLIANCE_OFFICER", "ASSET_MANAGER", "TREASURY"];

function CapTable({ asset }: { asset: Asset }) {
  const holders = useHolders(asset.token);
  const supply = BigInt(asset.totalSupply || "0");
  return (
    <Card>
      <CardHeader title={`Cap table · ${asset.symbol}`} description={`${asset.holderCount} holders, ${formatShares(asset.totalSupply)} shares`} />
      {!holders.data ? (
        <Skeleton className="m-5 h-32" />
      ) : holders.data.length ? (
        <Table head={["Holder", "Shares", "Ownership", "Locked", "Frozen", "Country", "Tier", "KYC until", "Status"]}>
          {holders.data.map((h) => (
            <tr key={h.account}>
              <Td>
                <AddressTag address={h.account} />
              </Td>
              <Td className="tabular-nums">{formatShares(h.balance)}</Td>
              <Td className="tabular-nums">{supply ? (Number((BigInt(h.balance) * 1_000_000n) / supply) / 10_000).toFixed(2) : 0}%</Td>
              <Td className="tabular-nums">{h.locked !== "0" ? formatShares(h.locked) : "—"}</Td>
              <Td className="tabular-nums">{h.frozenTokens && h.frozenTokens !== "0" ? formatShares(h.frozenTokens) : "—"}</Td>
              <Td>{h.country ? countryByNumeric(h.country)?.name : "—"}</Td>
              <Td>{h.tier ? INVESTOR_TIERS[h.tier] : "—"}</Td>
              <Td>{h.expiresAt ? formatDate(h.expiresAt) : "—"}</Td>
              <Td>{h.frozen ? <Badge tone="rose">Frozen</Badge> : <Badge tone="teal">Active</Badge>}</Td>
            </tr>
          ))}
        </Table>
      ) : (
        <Empty title="No holders yet" />
      )}
    </Card>
  );
}

/**
 * Withholding rates the token deducts from income claims, one per tax category, and the account the
 * tax is sent to. The admin can also make them the defaults for assets tokenized later.
 */
function WithholdingCard({ asset }: { asset: Asset }) {
  const tx = useTx();
  const token = asset.token as `0x${string}`;
  const rates = useReadContract({ address: token, abi: assetTokenAbi, functionName: "withholdingRates" });
  const collector = useReadContract({ address: token, abi: assetTokenAbi, functionName: "taxCollector" });
  const current = (rates.data as readonly number[] | undefined)?.map(Number);
  const [draft, setDraft] = useState<string[] | null>(null);
  const [newCollector, setNewCollector] = useState("");
  const values = draft ?? current?.map((bps) => (bps / 100).toString()) ?? [];
  const bps = values.map((v) => Math.round(Number(v) * 100));
  const valid = bps.length === 8 && bps.every((b) => Number.isInteger(b) && b >= 0 && b <= 5000);
  const changed = valid && !!current && bps.some((b, i) => b !== current[i]);
  const collectorAddress = (collector.data as string | undefined) ?? "";
  const hasCollector = !!collectorAddress && !/^0x0+$/.test(collectorAddress);

  const saveRates = () =>
    tx.run(
      `${asset.symbol} withholding rates updated`,
      { address: token, abi: assetTokenAbi as Abi, functionName: "setWithholdingRates", args: [bps] },
      audit(asset, "WITHHOLDING_RATES_UPDATED", `${asset.symbol} withholding rates (bps by category 0-7): ${bps.join(", ")}`),
    ).then(() => setDraft(null));

  const saveCollector = () =>
    tx.run(
      `${asset.symbol} tax collection account changed`,
      { address: token, abi: assetTokenAbi as Abi, functionName: "setTaxCollector", args: [newCollector] },
      audit(asset, "TAX_COLLECTOR_UPDATED", `${asset.symbol} tax collection account set to ${newCollector}`),
    ).then(() => setNewCollector(""));

  const saveDefaults = () =>
    tx.run(
      "Defaults for new assets updated",
      {
        address: deployment.assetFactory,
        abi: assetFactoryAbi as Abi,
        functionName: "setTaxDefaults",
        args: [collectorAddress, bps],
      },
      {
        action: "TAX_DEFAULTS_UPDATED",
        entityType: "FACTORY",
        summary: `New assets start with tax collection account ${collectorAddress} and withholding rates ${bps.join(", ")} bps`,
      },
    );

  return (
    <Card>
      <CardHeader
        title="Tax deducted at source"
        description={`Rates ${asset.symbol} deducts when a holder claims income, by the holder's tax category. ${formatTaka(asset.taxWithheld)} deducted so far.`}
      />
      <div className="space-y-4 p-5">
        {!current ? (
          <Skeleton className="h-40" />
        ) : (
          <>
            <div className="flex flex-wrap gap-2">
              {WITHHOLDING_PRESETS.map((p) => (
                <Button key={p.id} size="sm" variant="secondary" onClick={() => setDraft(p.rates.map((r) => (r / 100).toString()))}>
                  {p.label}
                </Button>
              ))}
            </div>
            <p className="text-xs text-slate-500">
              Presets follow the published FY 2026-27 rates; confirm them with a tax adviser. Residents without proof of return pay 50% more.
            </p>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {TAX_CATEGORIES.map((c, i) => (
                <Field key={c.id} label={`${c.id}. ${c.label}`} hint={`On-chain now: ${formatBps(current[i] ?? 0)}`}>
                  <Input
                    inputMode="decimal"
                    value={values[i] ?? ""}
                    onChange={(e) => setDraft(values.map((v, j) => (j === i ? e.target.value : v)))}
                    aria-label={`Rate for ${c.label} (%)`}
                  />
                </Field>
              ))}
            </div>
            {!valid && <Notice tone="rose">Each rate is a percentage from 0 to 50 with at most two decimals.</Notice>}
            {!hasCollector && <Notice tone="amber">Set the tax collection account before setting any rate above zero.</Notice>}
            <div className="flex flex-wrap gap-2">
              <Button variant="accent" size="sm" loading={tx.busy} disabled={!changed} onClick={() => void saveRates().catch(() => {})}>
                Save rates for {asset.symbol}
              </Button>
              <Button size="sm" variant="secondary" loading={tx.busy} disabled={!valid} onClick={() => void saveDefaults().catch(() => {})}>
                Use as defaults for new assets
              </Button>
            </div>
          </>
        )}
        <div className="grid gap-3 border-t border-slate-100 pt-4 sm:grid-cols-[1fr_auto] sm:items-end">
          <Field
            label="Tax collection account"
            hint={hasCollector ? <>Now <AddressTag address={collectorAddress} /></> : "Not set"}
          >
            <Input placeholder="0x…" value={newCollector} onChange={(e) => setNewCollector(e.target.value.trim())} />
          </Field>
          <Button size="sm" variant="secondary" loading={tx.busy} disabled={!isAddress(newCollector)} onClick={() => void saveCollector().catch(() => {})}>
            Change account
          </Button>
        </div>
      </div>
    </Card>
  );
}

const DOCS_PLACEHOLDER = "Title deed (dolil) and mutation khatian\nRAJUK plan approval\nSPV memorandum and articles\nValuation report";

const lines = (text: string) =>
  text
    .split("\n")
    .map((h) => h.trim())
    .filter(Boolean);

/** Land record of a property from the create form; empty optional fields are left out. */
function propertyFrom(s: (k: string) => string) {
  const optional = (k: string) => s(k) || undefined;
  const number = (k: string) => (s(k) ? Number(s(k).replace(/,/g, "")) : undefined);
  return {
    division: s("division"),
    district: s("district"),
    upazila: s("upazila"),
    mouza: optional("mouza"),
    khatian: optional("khatian"),
    dag: optional("dag"),
    landDecimals: number("landDecimals"),
    floorAreaSqft: number("floorAreaSqft"),
    planAuthority: optional("planAuthority"),
    planApprovalRef: optional("planApprovalRef"),
    mutationRef: optional("mutationRef"),
    landTaxPaidTo: optional("landTaxPaidTo"),
  };
}

function CreateAsset() {
  const { token } = useSession();
  const tx = useTx();
  const [open, setOpen] = useState(false);
  const [assetClass, setAssetClass] = useState(0);
  const [shariah, setShariah] = useState(false);
  const [division, setDivision] = useState("Dhaka");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const s = (k: string) => String(f.get(k) ?? "").trim();
    setBusy(true);
    setError(null);
    try {
      const documents = await Promise.all(
        s("documents")
          .split("\n")
          .map((d) => d.trim())
          .filter(Boolean)
          .map(async (name) => {
            const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(name));
            return { name, sha256: [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("") };
          }),
      );
      const profile = await apiFetch<{ metadataURI: string; documentHash: `0x${string}` }>("/assets/profiles", {
        method: "POST",
        token,
        body: {
          name: s("name"),
          assetClass: Number(s("assetClass")),
          location: s("location"),
          description: s("description"),
          highlights: lines(s("highlights")),
          documents,
          targetYieldBps: Math.round(Number(s("targetYield") || 0) * 100),
          distributionFrequency: s("frequency"),
          nameBn: s("nameBn") || undefined,
          locationBn: s("locationBn") || undefined,
          descriptionBn: s("descriptionBn") || undefined,
          highlightsBn: lines(s("highlightsBn")),
          shariah: shariah
            ? { structure: s("shariahStructure"), board: s("shariahBoard"), certificateRef: s("shariahCertificate") || undefined }
            : undefined,
          property: assetClass === 0 ? propertyFrom(s) : undefined,
        },
      });
      const nav = parseAmount(s("nav"), TAKA);
      const maxSupply = parseAmount(s("maxSupply"), SHARES);
      if (!nav || !maxSupply) throw new Error("Enter a valid NAV and maximum supply");
      const lockupDays = Number(s("lockupDays") || 0);
      const isBond = assetClass === 3 || !!s("maturity") || !!s("coupon");
      const maturityDate = s("maturity") ? Math.floor(new Date(`${s("maturity")}T00:00:00+06:00`).getTime() / 1000) : 0;
      const terms = isBond
        ? {
            maturityDate: BigInt(maturityDate),
            couponBps: Math.round(Number(s("coupon") || 0) * 100),
            couponMonths: Number(s("couponMonths") || 0),
            parValue: parseAmount(s("par") || s("nav"), TAKA) ?? 0n,
          }
        : { maturityDate: 0n, couponBps: 0, couponMonths: 0, parValue: 0n };
      await tx.run(
        "Asset tokenized",
        {
          address: deployment.assetFactory,
          abi: assetFactoryAbi as Abi,
          functionName: "createAsset",
          args: [
            {
              name: s("name"),
              symbol: s("symbol").toUpperCase(),
              assetClass: Number(s("assetClass")),
              jurisdiction: s("jurisdiction").toUpperCase(),
              metadataURI: profile.metadataURI,
              documentHash: profile.documentHash,
              maxSupply,
              navPerShare: nav,
              assetValue: (nav * maxSupply) / 10n ** 18n,
              valuationReportHash: keccak256(toHex(`${s("symbol")} initial valuation`)),
              rules: {
                minTier: Number(s("minTier")),
                maxHolders: Number(s("maxHolders") || 0),
                lockupUntil: BigInt(lockupDays ? Math.floor(Date.now() / 1000) + lockupDays * 86_400 : 0),
                maxBalance: 0n,
              },
              blockedCountries: f.getAll("blocked").map(Number),
              terms,
            },
          ],
        },
        { action: "ASSET_CREATED", entityType: "ASSET", entityId: s("symbol").toUpperCase(), summary: `Tokenized ${s("name")}` },
      );
      setOpen(false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <Card className="flex flex-wrap items-center justify-between gap-3 p-5">
        <div>
          <p className="font-semibold text-slate-900">Tokenize a new asset</p>
          <p className="text-sm text-slate-500">Creates the share token, its compliance module and the deed NFT in one transaction.</p>
        </div>
        <Button variant="accent" onClick={() => setOpen(true)}>
          New asset
        </Button>
      </Card>
    );
  }
  return (
    <Card>
      <CardHeader title="Tokenize a new asset" action={<Button variant="ghost" size="sm" onClick={() => setOpen(false)}>Close</Button>} />
      <form onSubmit={submit} className="grid gap-4 p-5 md:grid-cols-3">
        <Field label="Name">
          <Input name="name" required minLength={3} placeholder="Gulshan Lakeview Office Tower" />
        </Field>
        <Field label="Symbol">
          <Input name="symbol" required maxLength={8} placeholder="GLOT" />
        </Field>
        <Field label="Asset class">
          <Select name="assetClass" value={assetClass} onChange={(e) => setAssetClass(Number(e.target.value))}>
            {ASSET_CLASSES.map((c, i) => (
              <option key={c} value={i}>
                {c}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Location">
          <Input name="location" required placeholder="Gulshan 2, Dhaka" />
        </Field>
        <Field label="Jurisdiction (ISO code)">
          <Input name="jurisdiction" required maxLength={2} defaultValue="BD" />
        </Field>
        <Field label="Distribution frequency">
          <Select name="frequency" defaultValue="Quarterly">
            {["Monthly", "Quarterly", "Semi-annual", "Annual"].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </Select>
        </Field>
        <div className="md:col-span-3">
          <Field label="Description">
            <Textarea name="description" required minLength={20} rows={3} />
          </Field>
        </div>
        <Field label="Highlights (one per line)">
          <Textarea name="highlights" rows={3} />
        </Field>
        <Field label="Name in Bangla">
          <Input name="nameBn" placeholder="গুলশান লেকভিউ অফিস টাওয়ার" lang="bn" />
        </Field>
        <Field label="Location in Bangla">
          <Input name="locationBn" placeholder="গুলশান ২, ঢাকা" lang="bn" />
        </Field>
        <Field label="Highlights in Bangla (one per line)">
          <Textarea name="highlightsBn" rows={3} lang="bn" />
        </Field>
        <div className="md:col-span-3">
          <Field label="Description in Bangla" hint="Shown to investors who read the site in Bangla. Leave empty to show the English text.">
            <Textarea name="descriptionBn" rows={3} lang="bn" />
          </Field>
        </div>
        <div className="md:col-span-3">
          <label className="flex items-center gap-2 text-sm font-medium text-slate-800">
            <input type="checkbox" checked={shariah} onChange={(e) => setShariah(e.target.checked)} className="h-4 w-4 rounded border-slate-300" />
            Shariah-compliant structure, certified by a Shariah supervisory board
          </label>
        </div>
        {shariah && (
          <>
            <Field label="Shariah structure">
              <Select name="shariahStructure" defaultValue="IJARAH">
                {SHARIAH_STRUCTURES.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Shariah board">
              <Input name="shariahBoard" required minLength={3} placeholder="Shariah Supervisory Board of the issuer" />
            </Field>
            <Field label="Certificate reference">
              <Input name="shariahCertificate" placeholder="SSB/2026/014" />
            </Field>
          </>
        )}
        {assetClass === 0 && (
          <fieldset className="grid gap-4 rounded-xl border border-slate-200 p-4 md:col-span-3 md:grid-cols-3">
            <legend className="px-1 text-sm font-semibold text-slate-900">Land and building record</legend>
            <Field label="Division">
              <Select name="division" value={division} onChange={(e) => setDivision(e.target.value)}>
                {BD_DIVISIONS.map((d) => (
                  <option key={d.name} value={d.name}>
                    {d.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="District">
              <Select name="district" key={division}>
                {BD_DIVISIONS.find((d) => d.name === division)?.districts.map((d) => (
                  <option key={d.name} value={d.name}>
                    {d.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Upazila or thana">
              <Input name="upazila" required minLength={2} placeholder="Gulshan" />
            </Field>
            <Field label="Mouza">
              <Input name="mouza" placeholder="Bhatara" />
            </Field>
            <Field label="Khatian (RS/BS/city survey)">
              <Input name="khatian" placeholder="BS 1123" />
            </Field>
            <Field label="Dag (plot) number">
              <Input name="dag" placeholder="4512" />
            </Field>
            <Field label="Land (decimals)" hint="1 decimal = 435.6 sq ft; 1.65 decimals = 1 katha.">
              <Input name="landDecimals" inputMode="decimal" placeholder="33" />
            </Field>
            <Field label="Floor area (sq ft)">
              <Input name="floorAreaSqft" inputMode="numeric" placeholder="185,000" />
            </Field>
            <Field label="Plan approved by">
              <Select name="planAuthority" defaultValue="RAJUK">
                <option value="">Not applicable</option>
                {PLAN_AUTHORITIES.map((x) => (
                  <option key={x} value={x}>
                    {x}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Plan approval reference">
              <Input name="planApprovalRef" placeholder="RAJUK/DC/2019/1234" />
            </Field>
            <Field label="Mutation (namjari) case">
              <Input name="mutationRef" placeholder="Namjari 2345/2020-21" />
            </Field>
            <Field label="Land development tax paid to (FY)">
              <Input name="landTaxPaidTo" pattern="\d{4}-\d{2}" placeholder="2026-27" />
            </Field>
          </fieldset>
        )}
        {(assetClass === 1 || assetClass === 3) && (
          <fieldset className="grid gap-4 rounded-xl border border-slate-200 p-4 md:col-span-3 md:grid-cols-4">
            <legend className="px-1 text-sm font-semibold text-slate-900">Bond or note terms</legend>
            <Field label="Maturity date" hint={assetClass === 3 ? "Required for a bond" : "Leave empty for an open-ended loan book"}>
              <Input name="maturity" type="date" required={assetClass === 3} />
            </Field>
            <Field label="Face value per unit (BDT)" hint="Repaid at maturity; defaults to the initial NAV">
              <Input name="par" inputMode="decimal" placeholder="1,000" />
            </Field>
            <Field label="Coupon (profit) rate (%)">
              <Input name="coupon" inputMode="decimal" placeholder="9.5" />
            </Field>
            <Field label="Coupon paid every">
              <Select name="couponMonths" defaultValue="3">
                <option value="0">No fixed schedule</option>
                <option value="1">Month</option>
                <option value="3">Quarter</option>
                <option value="6">Six months</option>
                <option value="12">Year</option>
              </Select>
            </Field>
          </fieldset>
        )}
        <Field label="Legal documents (one per line)" hint="Each is hashed; the combined hash goes on-chain.">
          <Textarea name="documents" rows={3} placeholder={DOCS_PLACEHOLDER} />
        </Field>
        <div className="grid gap-4">
          <Field label="Target yield (%)">
            <Input name="targetYield" inputMode="decimal" placeholder="6.5" />
          </Field>
        </div>
        <Field label="Initial NAV per share (BDT)">
          <Input name="nav" required inputMode="decimal" placeholder="10.00" />
        </Field>
        <Field label="Authorised shares">
          <Input name="maxSupply" required inputMode="decimal" placeholder="1,000,000" />
        </Field>
        <Field label="Minimum investor tier">
          <Select name="minTier" defaultValue="1">
            {[1, 2, 3].map((t) => (
              <option key={t} value={t}>
                {INVESTOR_TIERS[t]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Maximum holders (0 = none)">
          <Input name="maxHolders" inputMode="numeric" defaultValue="0" />
        </Field>
        <Field label="Lock-up (days)">
          <Input name="lockupDays" inputMode="numeric" defaultValue="0" />
        </Field>
        <Field label="Restricted countries">
          <Select name="blocked" multiple className="h-24">
            {COUNTRIES.map((c) => (
              <option key={c.numeric} value={c.numeric}>
                {c.name}
              </option>
            ))}
          </Select>
        </Field>
        {error && (
          <div className="md:col-span-3">
            <Notice tone="rose">{error}</Notice>
          </div>
        )}
        <div className="md:col-span-3">
          <Button type="submit" variant="accent" loading={busy}>
            Create profile and tokenize
          </Button>
        </div>
      </form>
    </Card>
  );
}
