"use client";

import { useInfiniteQuery, useQuery } from "@tanstack/react-query";

import {
  type Activity,
  apiFetch,
  type Asset,
  type AuditEntry,
  type AuditVerification,
  type BookOrder,
  type Dashboard,
  type DeskRequest,
  type Distribution,
  type Holder,
  type KycApplication,
  type PayoutStatus,
  type Portfolio,
  type RegisterEntry,
  type ReserveAttestation,
  type ShareTransfer,
  type Statement,
  type Summary,
  type TaxCertificate,
  type Trade,
  type Valuation,
} from "./api";
import { useSession } from "./session";

const LIVE = { refetchInterval: 5_000 };

export const useSummary = () =>
  useQuery({ queryKey: ["summary"], queryFn: () => apiFetch<Summary>("/market/summary"), ...LIVE });

export const useAssets = () =>
  useQuery({ queryKey: ["assets"], queryFn: () => apiFetch<Asset[]>("/market/assets"), ...LIVE });

export const useAsset = (token?: string) =>
  useQuery({
    queryKey: ["asset", token],
    queryFn: () => apiFetch<Asset>(`/market/assets/${token}`),
    enabled: !!token,
    ...LIVE,
  });

export const useValuations = (token?: string) =>
  useQuery({
    queryKey: ["valuations", token],
    queryFn: () => apiFetch<Valuation[]>(`/market/assets/${token}/valuations`),
    enabled: !!token,
  });

export const useDistributions = (token?: string) =>
  useQuery({
    queryKey: ["distributions", token],
    queryFn: () => apiFetch<Distribution[]>(`/market/assets/${token}/distributions`),
    enabled: !!token,
  });

export const useTransfers = (token?: string) =>
  useQuery({
    queryKey: ["transfers", token],
    queryFn: () => apiFetch<ShareTransfer[]>(`/market/assets/${token}/transfers?limit=100`),
    enabled: !!token,
    ...LIVE,
  });

export const useReserves = (token?: string) =>
  useQuery({
    queryKey: ["reserves", token],
    queryFn: () => apiFetch<ReserveAttestation[]>(`/market/assets/${token}/reserves`),
    enabled: !!token,
    ...LIVE,
  });

export const useOrderBook = (token?: string) =>
  useQuery({
    queryKey: ["orders", token],
    queryFn: () => apiFetch<BookOrder[]>(`/market/assets/${token}/orders`),
    enabled: !!token,
    ...LIVE,
  });

export const useTrades = (token?: string) =>
  useQuery({
    queryKey: ["trades", token],
    queryFn: () => apiFetch<Trade[]>(`/market/assets/${token}/trades?limit=50`),
    enabled: !!token,
    ...LIVE,
  });

export const useActivity = (params: { token?: string; account?: string; limit?: number } = {}) => {
  const search = new URLSearchParams();
  if (params.token) search.set("token", params.token);
  if (params.account) search.set("account", params.account);
  search.set("limit", String(params.limit ?? 50));
  return useQuery({
    queryKey: ["activity", params],
    queryFn: () => apiFetch<Activity[]>(`/market/activity?${search}`),
    ...LIVE,
  });
};

function usePrivate<T>(key: unknown[], path: string, enabled = true) {
  const { token } = useSession();
  return useQuery({
    queryKey: ["private", ...key, token],
    queryFn: () => apiFetch<T>(path, { token }),
    enabled: !!token && enabled,
    ...LIVE,
  });
}

export const usePortfolio = () => usePrivate<Portfolio>(["portfolio"], "/portfolio");
export const useRequests = (status?: number) =>
  usePrivate<DeskRequest[]>(["requests", status], `/market/requests${status === undefined ? "" : `?status=${status}`}`);
export const useHolders = (token?: string) =>
  usePrivate<Holder[]>(["holders", token], `/market/assets/${token}/holders`, !!token);
export const useDashboard = () => usePrivate<Dashboard>(["dashboard"], "/dashboard");
export const usePayoutStatus = (enabled = true) => usePrivate<PayoutStatus>(["payouts"], "/payouts", enabled);
export const useKycApplications = (status?: string) =>
  usePrivate<KycApplication[]>(["kyc", status], `/compliance/applications${status ? `?status=${status}` : ""}`);
export const useKycApplication = (id?: string) =>
  usePrivate<KycApplication>(["kyc-app", id], `/compliance/applications/${id}`, !!id);
export const useOwnKyc = () => usePrivate<KycApplication | null>(["kyc-own"], "/kyc/me");
export const useAuditVerification = () => usePrivate<AuditVerification>(["audit-verify"], "/audit/verify");
export const useAuditActions = () => usePrivate<string[]>(["audit-actions"], "/audit/actions");
export const useRegister = (enabled = true) =>
  usePrivate<RegisterEntry[]>(["register"], "/compliance/investors", enabled);

/**
 * Certificate of tax deducted at source for an income year. Not polled: past years do not change,
 * and each staff view of another investor's certificate is written to the audit trail.
 */
export function useTaxCertificate(params: { fy: string; wallet?: string }) {
  const { token } = useSession();
  const search = new URLSearchParams({ fy: params.fy });
  if (params.wallet) search.set("wallet", params.wallet);
  return useQuery({
    queryKey: ["private", "tax-certificate", params, token],
    queryFn: () => apiFetch<TaxCertificate>(`/statements/tax-certificate?${search}`, { token }),
    enabled: !!token && !!params.fy,
    staleTime: 60_000,
  });
}

export type AuditFilters = { action?: string; from?: string; to?: string };

/** Audit entries, newest first, 100 per page; `fetchNextPage` loads older entries. */
export function useAudit(filters: AuditFilters) {
  const { token } = useSession();
  return useInfiniteQuery({
    queryKey: ["private", "audit", filters, token],
    enabled: !!token,
    initialPageParam: "",
    queryFn: ({ pageParam }) => {
      const search = new URLSearchParams({ limit: "100" });
      for (const [k, v] of Object.entries(filters)) if (v) search.set(k, v);
      if (pageParam) search.set("before", pageParam);
      return apiFetch<AuditEntry[]>(`/audit?${search}`, { token });
    },
    getNextPageParam: (last) => (last.length === 100 ? last[last.length - 1]!.id : undefined),
    refetchInterval: 15_000,
  });
}

/** Account statement for a period; staff pass the investor's wallet. */
export function useStatement(params: { from: string; to: string; wallet?: string }) {
  const search = new URLSearchParams({ from: params.from, to: params.to });
  if (params.wallet) search.set("wallet", params.wallet);
  return usePrivate<Statement>(["statement", params], `/statements?${search}`, !!params.from && !!params.to);
}
