import { countryByNumeric, REQUEST_KINDS, TAX_CATEGORIES } from "@rwa/contracts";
import { zeroAddress } from "viem";

import type { Activity } from "./api";
import { countryName, digits, formatBps, formatDate, formatLanguage, formatShares, formatTaka, shortAddress, walletLabel } from "./format";
import { translate as t, translateDynamic as tx } from "./i18n";

const who = (address?: unknown) => {
  const a = typeof address === "string" ? address : "";
  return walletLabel(a) ?? shortAddress(a);
};

const country = (numeric: string) => {
  const c = countryByNumeric(Number(numeric));
  return c ? countryName(c.alpha2, c.name) : numeric;
};

/** One readable line per indexed on-chain event, in the interface language. */
export function describeActivity(a: Activity): string {
  const d = a.data as Record<string, string>;
  const sym = a.symbol ?? "";
  switch (a.event) {
    case "Transfer":
      if (d.from === zeroAddress) return t("ev.issued", { n: formatShares(d.value), sym, to: who(d.to) });
      if (d.to === zeroAddress) return t("ev.redeemed", { n: formatShares(d.value), sym, from: who(d.from) });
      return t("ev.transferred", { from: who(d.from), n: formatShares(d.value), sym, to: who(d.to) });
    case "ValuationUpdated":
      return t("ev.valuation", { sym, nav: formatTaka(d.navPerShare), value: formatTaka(d.assetValue, { compact: true }) });
    case "IncomeDeposited":
      return t("ev.incomeDeposited", { amount: formatTaka(d.amount), sym });
    case "IncomeClaimed": {
      // A holder claims for themselves; any other sender is the paying agent paying automatically.
      const auto = !!a.sender && a.sender.toLowerCase() !== String(d.account).toLowerCase();
      const vars = { who: who(d.account), amount: formatTaka(d.amount), sym, tax: formatTaka(d.tax) };
      if (d.tax && d.tax !== "0") return t(auto ? "ev.incomeAutoPaidTax" : "ev.incomeClaimedTax", vars);
      return t(auto ? "ev.incomeAutoPaid" : "ev.incomeClaimed", vars);
    }
    case "AddressFrozen":
      return t(String(d.frozen) === "true" ? "ev.frozen" : "ev.unfrozen", { who: who(d.account), sym });
    case "SharesLocked":
      return t("ev.locked", { n: formatShares(d.amount), sym, who: who(d.holder) });
    case "SharesUnlocked":
      return t("ev.unlocked", { n: formatShares(d.amount), sym, who: who(d.holder) });
    case "ForcedTransfer":
      return t("ev.forced", { n: formatShares(d.amount), sym, from: who(d.from), to: who(d.to) });
    case "WalletRecovered":
      return t("ev.recovered", { sym, from: who(d.lostWallet), to: who(d.newWallet) });
    case "Paused":
      return t("ev.paused", { sym });
    case "Unpaused":
      return t("ev.unpaused", { sym });
    case "AssetCreated":
      return t("ev.created", { name: d.name ?? "", sym: d.symbol ?? sym });
    case "AssetStatusChanged":
      return t("ev.statusChanged", { sym });
    case "InvestorRegistered": {
      const tier = tx(`tier.${d.tier}`, String(d.tier));
      return t("ev.registered", {
        who: who(d.wallet),
        tier: formatLanguage() === "en" ? tier.toLowerCase() : tier,
        country: country(d.country ?? ""),
      });
    }
    case "InvestorUpdated":
      return t("ev.renewed", { who: who(d.wallet), date: formatDate(d.expiresAt) });
    case "InvestorRevoked":
      return t("ev.revoked", { who: who(d.wallet) });
    case "TaxCategorySet": {
      const category = TAX_CATEGORIES[Number(d.category)];
      const label = category ? (formatLanguage() === "bn" ? category.labelBn : category.label) : String(d.category);
      return t("ev.taxCategory", { who: who(d.wallet), category: label });
    }
    case "RequestCreated": {
      const kind = tx(`requestKind.${d.kind}`, REQUEST_KINDS[Number(d.kind)] ?? String(d.kind));
      const amount = Number(d.kind) === 0 ? formatTaka(d.amount) : `${formatShares(d.amount)} ${sym}`;
      return t("ev.requestCreated", { kind, id: digits(String(d.id)), who: who(d.requestedBy), amount });
    }
    case "RequestApproved":
      return t("ev.requestApproved", { id: digits(String(d.id)), who: who(d.approver) });
    case "RequestRejected":
      return t("ev.requestRejected", { id: digits(String(d.id)), reason: d.reason ?? "" });
    case "RequestCancelled":
      return t("ev.requestCancelled", { id: digits(String(d.id)) });
    case "RulesUpdated":
      return t("ev.rules");
    case "CountryRestrictionUpdated":
      return t(String(d.blocked) === "true" ? "ev.countryRestricted" : "ev.countryAllowed", { country: country(d.country ?? "") });
    case "WithholdingRatesUpdated":
      return t("ev.withholding", { sym });
    case "TaxCollectorUpdated":
      return t("ev.taxCollector", { sym });
    case "IncomePaid":
      return t("ev.incomePaid", { n: digits(String(d.accounts)), sym, amount: formatTaka(d.gross) });
    case "TokensFrozen":
      return t("ev.tokensFrozen", { n: formatShares(d.amount), sym, who: who(d.account) });
    case "TokensUnfrozen":
      return t("ev.tokensUnfrozen", { n: formatShares(d.amount), sym, who: who(d.account) });
    case "ValuationPolicyUpdated":
      return t("ev.valuationPolicy", { sym });
    case "RedemptionFeeCharged":
      return t("ev.redemptionFee", { amount: formatTaka(d.fee), id: digits(String(d.id)) });
    case "RedemptionPolicyUpdated":
      return t("ev.redemptionPolicy", { sym });
    case "MaturityRedeemed":
      return t("ev.maturity", { who: who(d.holder), amount: formatTaka(d.payout), n: formatShares(d.shares), sym });
    case "ReserveAttested":
      return t("ev.reserveAttested", { amount: formatTaka(d.reserves, { compact: true }), sym });
    case "ReservePolicyUpdated":
      return t("ev.reservePolicy", { sym });
    case "OrderPlaced":
      return t("ev.orderPlaced", {
        who: who(d.maker),
        side: tx(`side.${d.side}`, String(d.side)).toLowerCase(),
        n: formatShares(d.shares),
        sym,
        price: formatTaka(d.price),
      });
    case "OrderCancelled":
      return t("ev.orderCancelled", { id: digits(String(d.id)) });
    case "Trade":
      return t("ev.trade", { buyer: who(d.buyer), n: formatShares(d.shares), sym, seller: who(d.seller), price: formatTaka(d.price) });
    case "MarketConfigUpdated":
      return t("ev.marketConfig", { sym });
    case "FeeUpdated":
      return t("ev.marketFee", { pct: formatBps(Number(d.feeBps)) });
    default:
      return a.event.replace(/([a-z])([A-Z])/g, "$1 $2");
  }
}

export const ACTIVITY_TONE: Record<string, "teal" | "blue" | "amber" | "rose" | "slate" | "violet"> = {
  Transfer: "blue",
  ValuationUpdated: "violet",
  IncomeDeposited: "teal",
  IncomeClaimed: "teal",
  AddressFrozen: "rose",
  ForcedTransfer: "rose",
  WalletRecovered: "amber",
  Paused: "rose",
  InvestorRegistered: "teal",
  InvestorRevoked: "rose",
  TaxCategorySet: "violet",
  RequestCreated: "amber",
  RequestApproved: "teal",
  RequestRejected: "rose",
  AssetCreated: "violet",
  WithholdingRatesUpdated: "violet",
  TaxCollectorUpdated: "amber",
  IncomePaid: "teal",
  TokensFrozen: "rose",
  TokensUnfrozen: "amber",
  MaturityRedeemed: "violet",
  RedemptionFeeCharged: "amber",
  ReserveAttested: "teal",
  OrderPlaced: "blue",
  OrderCancelled: "slate",
  Trade: "blue",
  MarketConfigUpdated: "amber",
};
