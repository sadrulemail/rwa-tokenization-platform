"use client";

import {
  assetTokenAbi,
  getDeployment,
  issuanceDeskAbi,
  type OnchainAuditAction,
  reserveOracleAbi,
  ROLES,
  secondaryMarketAbi,
} from "@rwa/contracts";
import { useState } from "react";
import { type Abi, keccak256, toHex } from "viem";
import { useBlock, useReadContract } from "wagmi";

import { apiFetch, type Asset, type PayoutStatus } from "@/lib/api";
import { CHAIN_ID } from "@/lib/env";
import { formatBps, formatDate, formatShares, formatTaka, parseAmount, payoutFor, TAKA } from "@/lib/format";
import { useHolders, useOrderBook, usePayoutStatus } from "@/lib/queries";
import { useSession } from "@/lib/session";
import { useTx } from "@/lib/tx";
import { AddressTag, Badge, Button, Card, CardHeader, Field, Input, Notice, Skeleton, Table, Td } from "./ui";

const deployment = getDeployment(CHAIN_ID);
const DAY = 86_400;
const audit = (asset: Asset, action: OnchainAuditAction, summary: string) => ({ action, entityType: "ASSET", entityId: asset.symbol, summary });

/** Percent text ("2.5") to basis points, or null when it is not a number from 0 to `max` percent. */
function bpsFrom(text: string, max: number): number | null {
  const n = Number(text.trim() === "" ? "0" : text.replace(/,/g, ""));
  if (!Number.isFinite(n) || n < 0 || n > max) return null;
  return Math.round(n * 100);
}

/** Whole days from text, or null. */
function daysFrom(text: string, max: number): number | null {
  const n = Number(text.trim() === "" ? "0" : text);
  return Number.isInteger(n) && n >= 0 && n <= max ? n : null;
}

const days = (seconds: string | number) => String(Math.round(Number(seconds) / DAY));

/**
 * Admin policies that protect investors: how old and how far a NAV may move, how redemptions are
 * priced and paced, and the reserves new shares need.
 */
export function PolicyCard({ asset }: { asset: Asset }) {
  const tx = useTx();
  const [maxAge, setMaxAge] = useState(days(asset.maxValuationAge));
  const [maxChange, setMaxChange] = useState(String(asset.maxNavChangeBps / 100));
  const [closed, setClosed] = useState(asset.redemptionClosed);
  const [fee, setFee] = useState(String(asset.redemptionFeeBps / 100));
  const [notice, setNotice] = useState(days(asset.redemptionNotice));
  const [reserveAge, setReserveAge] = useState(days(asset.reserveMaxAge));
  const [coverage, setCoverage] = useState(String(asset.reserveMinCoverageBps / 100));

  const ageDays = daysFrom(maxAge, 3650);
  const changeBps = bpsFrom(maxChange, 100);
  const feeBps = bpsFrom(fee, 10);
  const noticeDays = daysFrom(notice, 365);
  const reserveDays = daysFrom(reserveAge, 3650);
  const coverageBps = bpsFrom(coverage, 500);
  const reserveValid = reserveDays !== null && coverageBps !== null && (reserveDays === 0 || coverageBps > 0);

  const saveValuation = () =>
    tx.run(
      `${asset.symbol} valuation policy saved`,
      { address: asset.token, abi: assetTokenAbi as Abi, functionName: "setValuationPolicy", args: [ageDays! * DAY, changeBps!] },
      audit(asset, "VALUATION_POLICY_UPDATED", `${asset.symbol} NAV valid ${ageDays} days, max change ${formatBps(changeBps!)} per update`),
    );
  const saveRedemption = () =>
    tx.run(
      `${asset.symbol} redemption policy saved`,
      {
        address: deployment.issuanceDesk,
        abi: issuanceDeskAbi as Abi,
        functionName: "setRedemptionPolicy",
        args: [asset.token, closed, feeBps!, noticeDays! * DAY],
      },
      audit(
        asset,
        "REDEMPTION_POLICY_UPDATED",
        closed ? `${asset.symbol} closed to redemptions` : `${asset.symbol} exit fee ${formatBps(feeBps!)}, notice ${noticeDays} days`,
      ),
    );
  const saveReserves = () =>
    tx.run(
      `${asset.symbol} reserve policy saved`,
      {
        address: deployment.reserveOracle,
        abi: reserveOracleAbi as Abi,
        functionName: "setPolicy",
        args: [asset.token, reserveDays! * DAY, coverageBps!],
      },
      audit(
        asset,
        "RESERVE_POLICY_UPDATED",
        reserveDays ? `${asset.symbol} new shares need ${formatBps(coverageBps!)} reserves attested within ${reserveDays} days` : `${asset.symbol} reserve check off`,
      ),
    );

  return (
    <Card>
      <CardHeader title="Investor protection policies" description="Admin settings the token, desk and reserve oracle enforce on every request" />
      <div className="space-y-5 p-5">
        <fieldset className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <legend className="mb-2 text-sm font-semibold text-slate-900">Valuation</legend>
          <Field label="NAV valid for (days, 0 = always)">
            <Input inputMode="numeric" value={maxAge} onChange={(e) => setMaxAge(e.target.value)} />
          </Field>
          <Field label="Largest change per update (%, 0 = any)">
            <Input inputMode="decimal" value={maxChange} onChange={(e) => setMaxChange(e.target.value)} />
          </Field>
          <Button size="sm" variant="secondary" loading={tx.busy} disabled={ageDays === null || changeBps === null} onClick={() => void saveValuation().catch(() => {})}>
            Save
          </Button>
        </fieldset>
        <p className="-mt-2 text-xs text-slate-500">
          Subscriptions and redemptions wait while the NAV is older than this; a valuer cannot move it further in one update.
        </p>

        <fieldset className="grid gap-3 border-t border-slate-100 pt-4 sm:grid-cols-[auto_1fr_1fr_auto] sm:items-end">
          <legend className="mb-2 pt-4 text-sm font-semibold text-slate-900">Redemptions</legend>
          <label className="flex items-center gap-2 pb-2 text-sm text-slate-800">
            <input type="checkbox" checked={closed} onChange={(e) => setClosed(e.target.checked)} className="h-4 w-4 rounded border-slate-300" />
            Closed
          </label>
          <Field label="Exit fee (%, up to 10)">
            <Input inputMode="decimal" value={fee} disabled={closed} onChange={(e) => setFee(e.target.value)} />
          </Field>
          <Field label="Notice period (days)">
            <Input inputMode="numeric" value={notice} disabled={closed} onChange={(e) => setNotice(e.target.value)} />
          </Field>
          <Button size="sm" variant="secondary" loading={tx.busy} disabled={feeBps === null || noticeDays === null} onClick={() => void saveRedemption().catch(() => {})}>
            Save
          </Button>
        </fieldset>
        <p className="-mt-2 text-xs text-slate-500">
          A closed asset (a bond, a closed-end fund) exits through the secondary market or at maturity. The exit fee stays with the
          asset&apos;s treasury for the remaining holders.
        </p>

        <fieldset className="grid gap-3 border-t border-slate-100 pt-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <legend className="mb-2 pt-4 text-sm font-semibold text-slate-900">Proof of reserves</legend>
          <Field label="Attestation valid for (days, 0 = off)">
            <Input inputMode="numeric" value={reserveAge} onChange={(e) => setReserveAge(e.target.value)} />
          </Field>
          <Field label="Minimum coverage (%)">
            <Input inputMode="decimal" value={coverage} onChange={(e) => setCoverage(e.target.value)} />
          </Field>
          <Button size="sm" variant="secondary" loading={tx.busy} disabled={!reserveValid} onClick={() => void saveReserves().catch(() => {})}>
            Save
          </Button>
        </fieldset>
        <p className="-mt-2 text-xs text-slate-500">
          New shares are approved only while the trustee&apos;s latest attestation is this recent and covers the shares outstanding at NAV.
        </p>
      </div>
    </Card>
  );
}

/** The trustee attests the cash and assets that back the shares. */
export function TrusteeCard({ asset }: { asset: Asset }) {
  const tx = useTx();
  const block = useBlock({ query: { refetchInterval: 15_000 } });
  const [reserves, setReserves] = useState("");
  const [asOf, setAsOf] = useState("");
  const [report, setReport] = useState("");
  const units = parseAmount(reserves, TAKA);
  const chainNow = block.data ? Number(block.data.timestamp) : 0;
  // A statement date is read as noon in Dhaka; it cannot be later than the chain's clock.
  const picked = asOf ? Math.floor(new Date(`${asOf}T12:00:00+06:00`).getTime() / 1000) : chainNow;
  const asOfSec = Math.min(picked, chainNow);
  const after = asset.reservesAsOf ? Number(asset.reservesAsOf) : 0;
  const liabilities = payoutFor(BigInt(asset.totalSupply), BigInt(asset.navPerShare));
  const coverage = units && liabilities ? Number((units * 10_000n) / liabilities) : null;

  const attest = () =>
    tx.run(
      `${asset.symbol} reserves attested`,
      {
        address: deployment.reserveOracle,
        abi: reserveOracleAbi as Abi,
        functionName: "attest",
        args: [asset.token, units, BigInt(asOfSec), keccak256(toHex(report.trim()))],
      },
      audit(asset, "RESERVES_ATTESTED", `${asset.symbol} reserves ${formatTaka(units!)} as of ${formatDate(asOfSec)} (${report.trim()})`),
    ).then(() => {
      setReserves("");
      setReport("");
    });

  return (
    <Card>
      <CardHeader
        title="Attest reserves"
        description={
          asset.reserves
            ? `Last attested ${formatTaka(asset.reserves, { compact: true })} as of ${formatDate(asset.reservesAsOf!)}`
            : "No attestation yet"
        }
      />
      <div className="grid gap-4 p-5 sm:grid-cols-2">
        <Field label="Reserves (BDT)" hint={`Owed to holders at NAV: ${formatTaka(liabilities, { compact: true })}`}>
          <Input inputMode="decimal" value={reserves} onChange={(e) => setReserves(e.target.value)} placeholder="25,300,000" />
        </Field>
        <Field label="Statement date" hint="Must be after the last attestation">
          <Input type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} />
        </Field>
        <div className="sm:col-span-2">
          <Field label="Report reference" hint="Bank confirmation or audit report; its keccak-256 hash is stored on-chain.">
            <Input value={report} onChange={(e) => setReport(e.target.value)} placeholder="Trustee certificate TR-2026-12" />
          </Field>
        </div>
        {coverage !== null && <p className="text-sm text-slate-600 sm:col-span-2">Coverage at today&apos;s NAV: {formatBps(coverage, 1)}</p>}
        {asOfSec <= after && <Notice tone="amber">The statement date must be after {formatDate(after)}.</Notice>}
        <div className="sm:col-span-2">
          <Button
            variant="accent"
            loading={tx.busy}
            disabled={!units || !chainNow || asOfSec <= after || report.trim().length < 3}
            onClick={() => void attest().catch(() => {})}
          >
            Attest reserves
          </Button>
        </div>
      </div>
    </Card>
  );
}

/** The market supervisor halts trading, sets the price band around NAV and can cancel any order. */
export function MarketControlCard({ asset }: { asset: Asset }) {
  const tx = useTx();
  const book = useOrderBook(asset.token);
  const [band, setBand] = useState(String(asset.marketBandBps / 100));
  const bandBps = bpsFrom(band, 50);

  const save = (halted: boolean) =>
    tx.run(
      halted ? `${asset.symbol} market halted` : `${asset.symbol} market settings saved`,
      { address: deployment.secondaryMarket, abi: secondaryMarketAbi as Abi, functionName: "setMarketConfig", args: [asset.token, halted, bandBps!] },
      audit(
        asset,
        halted ? "MARKET_HALTED" : "MARKET_CONFIG_UPDATED",
        `${asset.symbol} market ${halted ? "halted" : "open"}, price band ${bandBps ? formatBps(bandBps) : "off"}`,
      ),
    );
  const cancel = (id: string) =>
    tx.run(
      `Order #${id} cancelled`,
      { address: deployment.secondaryMarket, abi: secondaryMarketAbi as Abi, functionName: "cancelOrder", args: [BigInt(id)] },
      audit(asset, "MARKET_ORDER_CANCELLED", `Supervisor cancelled market order #${id} for ${asset.symbol}`),
    );

  return (
    <Card>
      <CardHeader
        title="Secondary market"
        description={`${asset.tradeCount} trades, ${formatTaka(asset.tradeVolume, { compact: true })} traded`}
        action={
          <Button
            size="sm"
            variant={asset.marketHalted ? "accent" : "danger"}
            loading={tx.busy}
            disabled={bandBps === null}
            onClick={() => void save(!asset.marketHalted).catch(() => {})}
          >
            {asset.marketHalted ? "Resume market" : "Halt market"}
          </Button>
        }
      />
      <div className="space-y-4 p-5">
        <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
          <Field label="Price band around NAV (%, 0 = none)" hint="Orders and fills priced outside the band are refused.">
            <Input inputMode="decimal" value={band} onChange={(e) => setBand(e.target.value)} />
          </Field>
          <Button size="sm" variant="secondary" loading={tx.busy} disabled={bandBps === null} onClick={() => void save(asset.marketHalted).catch(() => {})}>
            Save band
          </Button>
        </div>
        {book.data?.length ? (
          <Table head={["#", "Side", "Maker", "Shares", "Price", ""]}>
            {book.data.map((o) => (
              <tr key={o.id}>
                <Td className="text-slate-500">{o.id}</Td>
                <Td>
                  <Badge tone={o.side === 0 ? "amber" : "teal"}>{o.side === 0 ? "Sell" : "Buy"}</Badge>
                </Td>
                <Td>
                  <AddressTag address={o.maker} />
                </Td>
                <Td className="tabular-nums">{formatShares(o.remaining)}</Td>
                <Td className="tabular-nums">{formatTaka(o.price)}</Td>
                <Td>
                  <Button size="sm" variant="ghost" loading={tx.busy} onClick={() => void cancel(o.id).catch(() => {})}>
                    Cancel
                  </Button>
                </Td>
              </tr>
            ))}
          </Table>
        ) : (
          <p className="text-sm text-slate-500">No open orders.</p>
        )}
      </div>
    </Card>
  );
}

/**
 * Automatic income payouts: the admin lets the paying agent (the platform's service wallet) push
 * income to holders; treasury can trigger a run instead of waiting for the schedule.
 */
export function PayoutsCard({ asset, canToggle }: { asset: Asset; canToggle: boolean }) {
  const tx = useTx();
  const { token } = useSession();
  const status = usePayoutStatus();
  const agent = (status.data?.payingAgent ?? deployment.roles.payingAgent) as `0x${string}`;
  const enabled = useReadContract({
    address: asset.token,
    abi: assetTokenAbi,
    functionName: "hasRole",
    args: [ROLES.PAYING_AGENT, agent],
  });
  const row = status.data?.assets.find((a) => a.token.toLowerCase() === asset.token.toLowerCase());
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<string | null>(null);

  const toggle = () =>
    tx.run(
      enabled.data ? "Automatic payouts turned off" : "Automatic payouts turned on",
      {
        address: asset.token,
        abi: assetTokenAbi as Abi,
        functionName: enabled.data ? "revokeRole" : "grantRole",
        args: [ROLES.PAYING_AGENT, agent],
      },
      audit(asset, enabled.data ? "AUTO_PAYOUT_DISABLED" : "AUTO_PAYOUT_ENABLED", `${asset.symbol} automatic payouts ${enabled.data ? "off" : "on"} (paying agent ${agent})`),
    ).then(() => enabled.refetch());

  const runNow = async () => {
    setRunning(true);
    setResult(null);
    try {
      const run = await apiFetch<NonNullable<PayoutStatus["lastRun"]>>("/payouts/run", { method: "POST", token });
      const mine = run.assets.find((a) => a.token.toLowerCase() === asset.token.toLowerCase());
      setResult(run.error ? `Run failed: ${run.error}` : mine ? `Paid ${mine.accounts} holder(s) ${formatTaka(mine.gross)}` : "Nothing was due.");
      await status.refetch();
    } catch (err) {
      setResult((err as Error).message);
    } finally {
      setRunning(false);
    }
  };

  const every = status.data?.intervalSeconds;
  return (
    <Card>
      <CardHeader
        title="Automatic payouts"
        description={
          every ? `The paying agent pays waiting income every ${Math.round(every / 60)} minutes` : "The paying agent pays waiting income when asked"
        }
        action={enabled.data !== undefined && <Badge tone={enabled.data ? "teal" : "slate"}>{enabled.data ? "On" : "Off"}</Badge>}
      />
      <div className="space-y-4 p-5 text-sm">
        {!status.data ? (
          <Skeleton className="h-16" />
        ) : (
          <>
            <p className="text-slate-600">
              Paying agent <AddressTag address={agent} />. Holders can still claim for themselves at any time; tax is deducted the same way.
            </p>
            {row?.enabled && (
              <p className="text-slate-800">
                Waiting: <span className="font-semibold tabular-nums">{formatTaka(row.due)}</span> for {row.accountsDue} holder(s)
              </p>
            )}
            {status.data.lastRun && (
              <p className="text-xs text-slate-500">
                Last run {formatDate(Math.floor(new Date(status.data.lastRun.finishedAt).getTime() / 1000), true)}
                {status.data.lastRun.error ? ` failed: ${status.data.lastRun.error}` : ""}
              </p>
            )}
          </>
        )}
        {result && <Notice tone="slate">{result}</Notice>}
        <div className="flex flex-wrap gap-2">
          {canToggle && (
            <Button size="sm" variant={enabled.data ? "secondary" : "accent"} loading={tx.busy} disabled={enabled.data === undefined} onClick={() => void toggle().catch(() => {})}>
              {enabled.data ? "Turn off" : "Turn on"}
            </Button>
          )}
          <Button size="sm" variant="secondary" loading={running} disabled={!enabled.data} onClick={() => void runNow()}>
            Pay now
          </Button>
        </div>
      </div>
    </Card>
  );
}

/** After maturity the operator repays every holder at face value from the treasury, in batches. */
export function MaturityCard({ asset }: { asset: Asset }) {
  const tx = useTx();
  const holders = useHolders(asset.token);
  const matured = useReadContract({ address: asset.token, abi: assetTokenAbi, functionName: "isMatured" });
  const maturity = Number(asset.maturityDate);
  const par = BigInt(asset.parValue);
  const outstanding = payoutFor(BigInt(asset.totalSupply), par);
  const payable = (holders.data ?? []).filter((h) => !h.frozen && h.balance !== "0").map((h) => h.account as `0x${string}`);

  const repay = async () => {
    for (let i = 0; i < payable.length; i += 50) {
      const batch = payable.slice(i, i + 50);
      await tx.run(
        `${asset.symbol} principal repaid (${i + batch.length}/${payable.length})`,
        { address: deployment.issuanceDesk, abi: issuanceDeskAbi as Abi, functionName: "redeemAtMaturity", args: [asset.token, batch] },
        audit(asset, "MATURITY_REPAID", `${asset.symbol} repaid at par to ${batch.length} holder(s)`),
      );
    }
  };

  return (
    <Card>
      <CardHeader
        title="Maturity repayment"
        description={`Matures ${formatDate(maturity)} at ${formatTaka(par)} per unit · ${formatTaka(asset.principalRepaid, { compact: true })} repaid so far`}
        action={matured.data ? <Badge tone="violet">Matured</Badge> : <Badge tone="slate">Running</Badge>}
      />
      <div className="space-y-3 p-5 text-sm">
        <p className="text-slate-600">
          Outstanding principal {formatTaka(outstanding, { compact: true })} across {payable.length} holder(s). The treasury pays from its
          approved balance; frozen wallets and frozen shares wait until the transfer agent releases them.
        </p>
        <Button variant="accent" size="sm" loading={tx.busy} disabled={!matured.data || payable.length === 0} onClick={() => void repay().catch(() => {})}>
          Repay all holders
        </Button>
      </div>
    </Card>
  );
}
