"use client";

import { ConnectButton } from "@rainbow-me/rainbowkit";
import {
  assetTokenAbi,
  getDeployment,
  identityRegistryAbi,
  issuanceDeskAbi,
  mockStablecoinAbi,
  TRANSFER_CODES,
} from "@rwa/contracts";
import Link from "next/link";
import { useMemo, useState } from "react";
import { type Abi, isAddress, zeroAddress } from "viem";
import { useAccount, useReadContract, useReadContracts } from "wagmi";

import type { Asset } from "@/lib/api";
import { CHAIN_ID } from "@/lib/env";
import { formatBps, formatShares, formatTaka, parseAmount, payoutFor, SHARES, sharesFor, TAKA } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { useSession } from "@/lib/session";
import { useTx } from "@/lib/tx";
import { Button, Card, Field, Input, Notice, Tabs } from "./ui";

const deployment = getDeployment(CHAIN_ID);
const SLIPPAGE_BPS = 100n; // investor accepts up to 1% NAV movement before approval

type Tab = "subscribe" | "redeem" | "transfer" | "income";

export function InvestPanel({ asset }: { asset: Asset }) {
  const { t, tx: text } = useI18n();
  const { address } = useAccount();
  const { status, isStaff } = useSession();
  const [tab, setTab] = useState<Tab>("subscribe");
  const tx = useTx();
  const token = asset.token;
  const nav = BigInt(asset.navPerShare);

  const reads = useReadContracts({
    allowFailure: false,
    query: { enabled: !!address, refetchInterval: 4_000 },
    contracts: address
      ? [
          { address: deployment.settlementToken, abi: mockStablecoinAbi, functionName: "balanceOf", args: [address] },
          { address: deployment.settlementToken, abi: mockStablecoinAbi, functionName: "allowance", args: [address, deployment.issuanceDesk] },
          { address: token, abi: assetTokenAbi, functionName: "balanceOf", args: [address] },
          { address: token, abi: assetTokenAbi, functionName: "freeBalanceOf", args: [address] },
          { address: token, abi: assetTokenAbi, functionName: "claimableIncome", args: [address] },
          { address: deployment.identityRegistry, abi: identityRegistryAbi, functionName: "isVerified", args: [address] },
          { address: token, abi: assetTokenAbi, functionName: "previewClaim", args: [address] },
          { address: token, abi: assetTokenAbi, functionName: "withholdingRateOf", args: [address] },
        ]
      : [],
  });
  const [cashBalance = 0n, allowance = 0n, shareBalance = 0n, freeShares = 0n, claimable = 0n, verified = false, preview, rateBps = 0] =
    (reads.data ?? []) as [bigint, bigint, bigint, bigint, bigint, boolean, readonly [bigint, bigint, bigint] | undefined, number];
  const [, claimTax = 0n, claimNet = claimable] = preview ?? [];

  const [payment, setPayment] = useState("");
  const [redeemShares, setRedeemShares] = useState("");
  const [recipient, setRecipient] = useState("");
  const [transferShares, setTransferShares] = useState("");

  const paymentUnits = parseAmount(payment, TAKA);
  const expectedShares = paymentUnits ? sharesFor(paymentUnits, nav) : 0n;
  const redeemUnits = parseAmount(redeemShares, SHARES);
  const expectedPayout = redeemUnits ? payoutFor(redeemUnits, nav) : 0n;
  const transferUnits = parseAmount(transferShares, SHARES);

  // Pre-flight: would a mint of these shares to me pass the asset's compliance rules?
  const mintCheck = useReadContract({
    address: token,
    abi: assetTokenAbi,
    functionName: "transferStatus",
    args: [zeroAddress, address ?? zeroAddress, expectedShares > 0n ? expectedShares : 1n],
    query: { enabled: !!address && verified },
  });
  const transferCheck = useReadContract({
    address: token,
    abi: assetTokenAbi,
    functionName: "transferStatus",
    args: [address ?? zeroAddress, isAddress(recipient) ? recipient : zeroAddress, transferUnits ?? 0n],
    query: { enabled: !!address && isAddress(recipient) && !!transferUnits },
  });

  const blocked = useMemo(() => {
    if (asset.status !== 0) return t("invest.closed");
    if (asset.paused) return t("invest.paused");
    return null;
  }, [asset.status, asset.paused, t]);

  if (status !== "authenticated") {
    return (
      <Card className="p-5">
        <p className="font-semibold text-slate-900">{t("invest.title", { symbol: asset.symbol })}</p>
        <p className="mt-1 text-sm text-slate-500">{t("invest.connect")}</p>
        <div className="mt-4">
          <ConnectButton label={t("wallet.connect")} />
        </div>
      </Card>
    );
  }
  if (isStaff) {
    return (
      <Card className="p-5">
        <p className="font-semibold text-slate-900">{t("invest.staffTitle")}</p>
        <p className="mt-1 text-sm text-slate-500">
          {t("invest.staffBody")}{" "}
          <Link href="/admin/assets" className="font-medium text-teal-700 underline">
            {t("nav.operations")}
          </Link>
        </p>
      </Card>
    );
  }

  const audit = (action: string, summary: string) => ({ action, entityType: "ASSET", entityId: asset.symbol, summary });

  const subscribe = async () => {
    if (!paymentUnits) return;
    if (allowance < paymentUnits) {
      await tx.run(t("invest.txApprove"), {
        address: deployment.settlementToken,
        abi: mockStablecoinAbi as Abi,
        functionName: "approve",
        args: [deployment.issuanceDesk, paymentUnits],
      });
    }
    const minShares = (expectedShares * (10_000n - SLIPPAGE_BPS)) / 10_000n;
    await tx.run(
      t("invest.txSubscribe"),
      {
        address: deployment.issuanceDesk,
        abi: issuanceDeskAbi as Abi,
        functionName: "requestSubscription",
        args: [token, paymentUnits, minShares],
      },
      audit("SUBSCRIPTION_REQUESTED", `Requested ${asset.symbol} for ${formatTaka(paymentUnits)}`),
    );
    setPayment("");
  };

  const redeem = async () => {
    if (!redeemUnits) return;
    const minPayout = (expectedPayout * (10_000n - SLIPPAGE_BPS)) / 10_000n;
    await tx.run(
      t("invest.txRedeem"),
      {
        address: deployment.issuanceDesk,
        abi: issuanceDeskAbi as Abi,
        functionName: "requestRedemption",
        args: [token, redeemUnits, minPayout],
      },
      audit("REDEMPTION_REQUESTED", `Requested redemption of ${formatShares(redeemUnits)} ${asset.symbol}`),
    );
    setRedeemShares("");
  };

  const transfer = async () => {
    if (!transferUnits || !isAddress(recipient)) return;
    await tx.run(
      t("invest.txTransfer"),
      { address: token, abi: assetTokenAbi as Abi, functionName: "transfer", args: [recipient, transferUnits] },
      audit("SHARES_TRANSFERRED", `Transferred ${formatShares(transferUnits)} ${asset.symbol} to ${recipient}`),
    );
    setTransferShares("");
  };

  const claim = () =>
    tx.run(
      t("invest.txClaim"),
      { address: token, abi: assetTokenAbi as Abi, functionName: "claimIncome" },
      audit(
        "INCOME_CLAIMED",
        `Claimed ${formatTaka(claimable)} from ${asset.symbol}, ${formatTaka(claimTax)} tax deducted at source`,
      ),
    );

  const mintCode = Number(mintCheck.data ?? 0);
  const transferCode = transferCheck.data === undefined ? null : Number(transferCheck.data);

  return (
    <Card>
      <div className="border-b border-slate-100 p-4">
        <Tabs<Tab>
          value={tab}
          onChange={setTab}
          items={[
            { id: "subscribe", label: t("invest.tabSubscribe") },
            { id: "redeem", label: t("invest.tabRedeem") },
            { id: "transfer", label: t("invest.tabTransfer") },
            { id: "income", label: t("invest.tabIncome") },
          ]}
        />
      </div>
      <div className="space-y-4 p-5">
        <div className="grid grid-cols-2 gap-3 rounded-xl bg-slate-50 p-3 text-sm">
          <div>
            <p className="text-xs text-slate-500">{t("invest.yourShares", { symbol: asset.symbol })}</p>
            <p className="font-semibold tabular-nums">{formatShares(shareBalance)}</p>
            {shareBalance !== freeShares && (
              <p className="text-xs text-amber-700">{t("invest.locked", { n: formatShares(shareBalance - freeShares) })}</p>
            )}
          </div>
          <div>
            <p className="text-xs text-slate-500">{t("invest.cash")}</p>
            <p className="font-semibold tabular-nums">{formatTaka(cashBalance)}</p>
          </div>
        </div>

        {!verified && (
          <Notice tone="amber" title={t("invest.notVerifiedTitle")}>
            {t("invest.notVerifiedBody")}{" "}
            <Link href="/onboarding" className="font-semibold underline">
              {t("invest.verifyLink")}
            </Link>
          </Notice>
        )}
        {blocked && <Notice tone="rose">{blocked}</Notice>}

        {tab === "subscribe" && (
          <>
            <Field label={t("invest.amount")} hint={t("invest.amountHint", { nav: formatTaka(nav) })}>
              <Input inputMode="decimal" placeholder="10,000" value={payment} onChange={(e) => setPayment(e.target.value)} />
            </Field>
            {paymentUnits && (
              <p className="text-sm text-slate-600">
                {t("invest.about", { shares: formatShares(expectedShares), symbol: asset.symbol })}
              </p>
            )}
            {verified && paymentUnits && mintCode !== 0 && (
              <Notice tone="rose" title={t("invest.wouldReject")}>
                {text(`transfer.${mintCode}`, TRANSFER_CODES[mintCode] ?? "")}
              </Notice>
            )}
            <Button
              className="w-full"
              variant="accent"
              loading={tx.busy}
              disabled={!verified || !!blocked || !paymentUnits || paymentUnits > cashBalance || mintCode !== 0}
              onClick={() => void subscribe().catch(() => {})}
            >
              {paymentUnits && allowance < paymentUnits ? t("invest.approveAndRequest") : t("invest.request")}
            </Button>
          </>
        )}

        {tab === "redeem" && (
          <>
            <Field label={t("invest.redeemLabel", { n: formatShares(freeShares) })} hint={t("invest.redeemHint")}>
              <Input inputMode="decimal" placeholder="100" value={redeemShares} onChange={(e) => setRedeemShares(e.target.value)} />
            </Field>
            {redeemUnits && (
              <p className="text-sm text-slate-600">{t("invest.payout", { amount: formatTaka(expectedPayout) })}</p>
            )}
            <Button
              className="w-full"
              loading={tx.busy}
              disabled={!!blocked || !redeemUnits || redeemUnits > freeShares}
              onClick={() => void redeem().catch(() => {})}
            >
              {t("invest.requestRedeem")}
            </Button>
          </>
        )}

        {tab === "transfer" && (
          <>
            <Field label={t("invest.recipient")} hint={t("invest.recipientHint")}>
              <Input placeholder="0x…" value={recipient} onChange={(e) => setRecipient(e.target.value.trim())} />
            </Field>
            <Field label={t("invest.shares")}>
              <Input inputMode="decimal" placeholder="50" value={transferShares} onChange={(e) => setTransferShares(e.target.value)} />
            </Field>
            {transferCode !== null && (
              <Notice tone={transferCode === 0 ? "teal" : "rose"}>
                {transferCode === 0 ? t("invest.allowed") : text(`transfer.${transferCode}`, TRANSFER_CODES[transferCode] ?? "")}
              </Notice>
            )}
            <Button
              className="w-full"
              loading={tx.busy}
              disabled={transferCode !== 0}
              onClick={() => void transfer().catch(() => {})}
            >
              {t("invest.transfer")}
            </Button>
          </>
        )}

        {tab === "income" && (
          <>
            <div className="rounded-xl border border-teal-200 bg-teal-50 p-4">
              <p className="text-sm text-teal-800">{t("invest.claimable")}</p>
              <dl className="mt-2 space-y-1 text-sm tabular-nums">
                <div className="flex justify-between gap-3">
                  <dt className="text-teal-800">{t("invest.gross")}</dt>
                  <dd className="text-teal-950">{formatTaka(claimable)}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-teal-800">{t("invest.tax", { rate: formatBps(rateBps) })}</dt>
                  <dd className="text-teal-950">{claimTax > 0n ? "−" : ""}{formatTaka(claimTax)}</dd>
                </div>
                <div className="flex justify-between gap-3 border-t border-teal-200 pt-1 text-base font-semibold">
                  <dt className="text-teal-900">{t("invest.net")}</dt>
                  <dd className="text-teal-950">{formatTaka(claimNet)}</dd>
                </div>
              </dl>
              <p className="mt-2 text-xs text-teal-800">{t("invest.claimNote")}</p>
            </div>
            <Button className="w-full" variant="accent" loading={tx.busy} disabled={claimable === 0n} onClick={() => void claim().catch(() => {})}>
              {t("invest.claim", { amount: formatTaka(claimNet) })}
            </Button>
          </>
        )}
      </div>
    </Card>
  );
}
