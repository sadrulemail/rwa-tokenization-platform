"use client";

import { type OnchainAuditAction, TRANSFER_CODES } from "@rwa/contracts";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { type Abi, BaseError, ContractFunctionRevertedError, type Hex, UserRejectedRequestError } from "viem";
import { usePublicClient, useWriteContract } from "wagmi";

import { apiFetch } from "./api";
import { toAuditText } from "./format";
import { translate, translateDynamic } from "./i18n";
import { useSession } from "./session";
import { useToast } from "@/components/toaster";

/** Contract errors with a message in both languages ("error.<name>" in the dictionaries). */
const KNOWN_ERRORS = new Set([
  "NotVerified",
  "AssetNotActive",
  "SelfApproval",
  "SlippageExceeded",
  "NothingToClaim",
  "AccountFrozen",
  "InsufficientUnlocked",
  "NotPending",
  "NoShareholders",
  "AccessControlUnauthorizedAccount",
  "ERC20InsufficientAllowance",
  "ERC20InsufficientBalance",
  "EnforcedPause",
  "WithholdingTooHigh",
  "TaxCollectorNotSet",
  "InvalidTaxCategory",
  "AssetMatured",
  "NotMatured",
  "NothingToRedeem",
  "RedemptionsClosed",
  "NoticePeriodRunning",
  "StaleValuation",
  "NavChangeTooLarge",
  "ReserveCheckFailed",
  "PriceOutsideBand",
  "TradingHalted",
  "OrderNotOpen",
  "OrderExpired",
  "SelfTrade",
  "ExceedsOrder",
  "InsufficientShares",
  "InvalidExpiry",
  "NotMaker",
  "InsufficientFrozen",
  "InvalidPolicy",
]);

/** Turns a viem error into one sentence for the user, in the interface language. */
export function readableError(error: unknown): string {
  if (error instanceof BaseError) {
    if (error.walk((e) => e instanceof UserRejectedRequestError)) return translate("error.cancelled");
    const revert = error.walk((e) => e instanceof ContractFunctionRevertedError);
    if (revert instanceof ContractFunctionRevertedError) {
      const name = revert.data?.errorName;
      if (name === "TransferRejected") {
        const code = Number(revert.data?.args?.[0]);
        return translateDynamic(`transfer.${code}`, TRANSFER_CODES[code] ?? translate("error.transferRejected"));
      }
      if (name && KNOWN_ERRORS.has(name)) return translateDynamic(`error.${name}`, name);
      if (name) return name.replace(/([a-z])([A-Z])/g, "$1 $2");
      if (revert.reason) return revert.reason;
    }
    return error.shortMessage;
  }
  return error instanceof Error ? error.message : String(error);
}

type WriteParams = {
  address: `0x${string}`;
  abi: Abi;
  functionName: string;
  args?: readonly unknown[];
};

export type AuditNote = { action: OnchainAuditAction; entityType: string; entityId?: string; summary: string };

/**
 * Sends a contract call from the connected wallet, waits for the receipt, records the action in
 * the audit trail and refreshes the dashboards once the indexer has caught up.
 */
export function useTx() {
  const { writeContractAsync } = useWriteContract();
  const client = usePublicClient();
  const { token } = useSession();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [pending, setPending] = useState<string | null>(null);

  async function run(label: string, params: WriteParams, audit?: AuditNote) {
    setPending(label);
    try {
      const hash: Hex = await writeContractAsync(params as never);
      const receipt = await client!.waitForTransactionReceipt({ hash });
      if (receipt.status !== "success") throw new Error(translate("error.reverted"));
      if (audit && token) {
        const body = { ...audit, summary: toAuditText(audit.summary), txHash: hash };
        await apiFetch("/audit/onchain", { method: "POST", token, body }).catch(() => {
          toast.push({ tone: "warning", title: translate("common.savedOnChain"), body: translate("common.auditFailed") });
        });
      }
      toast.push({ tone: "success", title: label, body: translate("common.confirmed") });
      setTimeout(() => void queryClient.invalidateQueries(), 1_200);
      return receipt;
    } catch (error) {
      toast.push({ tone: "error", title: translate("common.failed", { label }), body: readableError(error) });
      throw error;
    } finally {
      setPending(null);
    }
  }

  return { run, pending, busy: pending !== null };
}
