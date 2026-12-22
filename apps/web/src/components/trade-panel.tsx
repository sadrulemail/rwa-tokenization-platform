"use client";

import {
  assetTokenAbi,
  getDeployment,
  mockStablecoinAbi,
  type OnchainAuditAction,
  secondaryMarketAbi,
  TRANSFER_CODES,
} from "@rwa/contracts";
import { useState } from "react";
import { type Abi, formatUnits, zeroAddress } from "viem";
import { useAccount, useBlock, useReadContract, useReadContracts } from "wagmi";

import type { Asset, BookOrder } from "@/lib/api";
import { CHAIN_ID } from "@/lib/env";
import { formatBps, formatShares, formatTaka, parseAmount, payoutFor, SHARES, TAKA } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { useOrderBook } from "@/lib/queries";
import { useTx } from "@/lib/tx";
import { Button, Field, Input, Notice, Select } from "./ui";

const deployment = getDeployment(CHAIN_ID);
const SELL = 0;
const BUY = 1;

/**
 * Investor-to-investor trading on the secondary market: take an order from the book, place a
 * new one, or cancel one's own. Shares and taka settle in the same transaction, and the share
 * token applies the asset's transfer rules to every fill.
 */
export function TradePanel({
  asset,
  freeShares,
  cashBalance,
  disabled,
}: {
  asset: Asset;
  freeShares: bigint;
  cashBalance: bigint;
  /** Set when the investor cannot trade at all (not verified, asset closed, matured). */
  disabled: boolean;
}) {
  const { t, tx: text } = useI18n();
  const { address } = useAccount();
  const tx = useTx();
  const book = useOrderBook(asset.token);
  const block = useBlock({ query: { refetchInterval: 15_000 } });
  const me = address?.toLowerCase();
  const market = deployment.secondaryMarket;
  const nav = BigInt(asset.navPerShare);
  const band = asset.marketBandBps;

  const reads = useReadContracts({
    allowFailure: false,
    query: { enabled: !!address, refetchInterval: 4_000 },
    contracts: address
      ? [
          { address: market, abi: secondaryMarketAbi, functionName: "feeBps" },
          { address: asset.token, abi: assetTokenAbi, functionName: "allowance", args: [address, market] },
          { address: deployment.settlementToken, abi: mockStablecoinAbi, functionName: "allowance", args: [address, market] },
        ]
      : [],
  });
  const [feeBps = 0, shareAllowance = 0n, cashAllowance = 0n] = (reads.data ?? []) as [number, bigint, bigint];

  const orders = book.data ?? [];
  const others = orders.filter((o) => o.maker !== me);
  const mine = orders.filter((o) => o.maker === me);
  const asks = others.filter((o) => o.side === SELL);
  const bids = others.filter((o) => o.side === BUY);
  // Sell orders keep the shares in the maker's wallet, so the market's allowance must cover all of them.
  const openSells = mine.filter((o) => o.side === SELL).reduce((s, o) => s + BigInt(o.remaining), 0n);

  // Taking an order from the book.
  const [selected, setSelected] = useState<BookOrder | null>(null);
  const [fillQty, setFillQty] = useState("");
  const fillUnits = parseAmount(fillQty, SHARES);
  const fillValue = selected && fillUnits ? payoutFor(fillUnits, BigInt(selected.price)) : 0n;
  const fillFee = (fillValue * BigInt(feeBps)) / 10_000n;
  const taking = selected?.side === SELL ? "buy" : "sell";
  const fillMax = selected
    ? taking === "buy"
      ? BigInt(selected.remaining)
      : BigInt(selected.remaining) < freeShares
        ? BigInt(selected.remaining)
        : freeShares
    : 0n;
  const fillCheck = useReadContract({
    address: asset.token,
    abi: assetTokenAbi,
    functionName: "transferStatus",
    args: selected
      ? taking === "buy"
        ? [selected.maker as `0x${string}`, address ?? zeroAddress, fillUnits ?? 1n]
        : [address ?? zeroAddress, selected.maker as `0x${string}`, fillUnits ?? 1n]
      : [zeroAddress, zeroAddress, 0n],
    query: { enabled: !!selected && !!address && !!fillUnits },
  });
  const fillCode = fillCheck.data === undefined ? null : Number(fillCheck.data);

  // Placing a new order.
  const [side, setSide] = useState(SELL);
  const [qty, setQty] = useState("");
  const [price, setPrice] = useState("");
  const [days, setDays] = useState("30");
  const qtyUnits = parseAmount(qty, SHARES);
  const priceUnits = parseAmount(price, TAKA);
  const orderValue = qtyUnits && priceUnits ? payoutFor(qtyUnits, priceUnits) : 0n;
  const lifetime = Number(days);
  const minPrice = band ? (nav * BigInt(10_000 - band)) / 10_000n : 0n;
  const maxPrice = band ? (nav * BigInt(10_000 + band)) / 10_000n : 0n;
  const outsideBand = !!priceUnits && !!band && (priceUnits < minPrice || priceUnits > maxPrice);
  const orderOk =
    !!qtyUnits &&
    !!priceUnits &&
    orderValue > 0n &&
    Number.isInteger(lifetime) &&
    lifetime >= 1 &&
    lifetime <= 180 &&
    !outsideBand &&
    (side === SELL ? qtyUnits <= freeShares : orderValue <= cashBalance);

  const audit = (action: OnchainAuditAction, summary: string) => ({ action, entityType: "ASSET", entityId: asset.symbol, summary });

  const approveShares = async (needed: bigint) => {
    if (shareAllowance >= needed) return;
    await tx.run(t("trade.txApproveShares"), {
      address: asset.token,
      abi: assetTokenAbi as Abi,
      functionName: "approve",
      args: [market, needed],
    });
  };
  const approveCash = async (needed: bigint) => {
    if (cashAllowance >= needed) return;
    await tx.run(t("invest.txApprove"), {
      address: deployment.settlementToken,
      abi: mockStablecoinAbi as Abi,
      functionName: "approve",
      args: [market, needed],
    });
  };

  const fill = async () => {
    if (!selected || !fillUnits) return;
    if (taking === "buy") await approveCash(fillValue);
    else await approveShares(openSells + fillUnits);
    await tx.run(
      t("trade.txFill"),
      { address: market, abi: secondaryMarketAbi as Abi, functionName: "fill", args: [BigInt(selected.id), fillUnits] },
      audit(
        taking === "buy" ? "MARKET_BUY" : "MARKET_SELL",
        `${taking === "buy" ? "Bought" : "Sold"} ${formatShares(fillUnits)} ${asset.symbol} at ${formatTaka(selected.price)} (order #${selected.id})`,
      ),
    );
    setSelected(null);
    setFillQty("");
  };

  const place = async () => {
    if (!qtyUnits || !priceUnits || !block.data) return;
    const expiresAt = block.data.timestamp + BigInt(lifetime * 86_400);
    if (side === SELL) await approveShares(openSells + qtyUnits);
    else await approveCash(orderValue);
    await tx.run(
      t("trade.txPlace"),
      {
        address: market,
        abi: secondaryMarketAbi as Abi,
        functionName: side === SELL ? "placeSellOrder" : "placeBuyOrder",
        args: [asset.token, qtyUnits, priceUnits, expiresAt],
      },
      audit(
        "MARKET_ORDER_PLACED",
        `${side === SELL ? "Sell" : "Buy"} order for ${formatShares(qtyUnits)} ${asset.symbol} at ${formatTaka(priceUnits)}`,
      ),
    );
    setQty("");
    setPrice("");
  };

  const cancel = (o: BookOrder) =>
    tx.run(
      t("trade.txCancel"),
      { address: market, abi: secondaryMarketAbi as Abi, functionName: "cancelOrder", args: [BigInt(o.id)] },
      audit("MARKET_ORDER_CANCELLED", `Cancelled market order #${o.id} for ${asset.symbol}`),
    );

  if (asset.marketHalted) return <Notice tone="rose">{t("market.halted")}</Notice>;

  return (
    <div className="space-y-4">
      <p className="text-xs text-slate-500">
        {[band ? t("market.band", { pct: formatBps(band, 0) }) : null, feeBps ? t("market.fee", { pct: formatBps(feeBps) }) : null]
          .filter(Boolean)
          .join(" ")}
      </p>

      <div>
        <p className="mb-2 text-sm font-medium text-slate-800">{t("trade.book")}</p>
        {asks.length + bids.length === 0 ? (
          <p className="rounded-xl bg-slate-50 p-3 text-sm text-slate-500">{t("market.noOrders")}</p>
        ) : (
          <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 text-sm">
            {[...asks, ...bids].map((o) => (
              <li key={o.id} className="flex items-center justify-between gap-3 px-3 py-2">
                <span className={o.side === SELL ? "text-slate-700" : "text-teal-800"}>
                  {t(o.side === SELL ? "trade.offer" : "trade.bid", { n: formatShares(o.remaining), price: formatTaka(o.price) })}
                </span>
                <Button
                  size="sm"
                  variant={selected?.id === o.id ? "primary" : "secondary"}
                  disabled={disabled || (o.side === BUY && freeShares === 0n)}
                  onClick={() => {
                    setSelected(o);
                    setFillQty("");
                  }}
                >
                  {o.side === SELL ? t("trade.buy") : t("trade.sell")}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {selected && (
        <div className="space-y-3 rounded-xl border border-teal-200 bg-teal-50/40 p-3">
          <Field label={t(taking === "buy" ? "trade.sharesToBuy" : "trade.sharesToSell", { n: formatShares(fillMax) })}>
            <Input inputMode="decimal" placeholder="100" value={fillQty} onChange={(e) => setFillQty(e.target.value)} />
          </Field>
          {!!fillUnits && (
            <p className="text-sm text-slate-700">
              {taking === "buy"
                ? t("trade.youPay", { amount: formatTaka(fillValue) })
                : t("trade.youReceive", { amount: formatTaka(fillValue - fillFee), fee: formatTaka(fillFee) })}
            </p>
          )}
          {fillCode !== null && fillCode !== 0 && <Notice tone="rose">{text(`transfer.${fillCode}`, TRANSFER_CODES[fillCode] ?? "")}</Notice>}
          <Button
            className="w-full"
            variant="accent"
            loading={tx.busy}
            disabled={
              disabled ||
              !fillUnits ||
              fillUnits > fillMax ||
              fillCode !== 0 ||
              (taking === "buy" && fillValue > cashBalance)
            }
            onClick={() => void fill().catch(() => {})}
          >
            {t(taking === "buy" ? "trade.confirmBuy" : "trade.confirmSell", {
              n: fillUnits ? formatShares(fillUnits) : "",
              symbol: asset.symbol,
            })}
          </Button>
        </div>
      )}

      <div className="space-y-3 border-t border-slate-100 pt-4">
        <p className="text-sm font-medium text-slate-800">{t("trade.place")}</p>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("trade.side")}>
            <Select value={side} onChange={(e) => setSide(Number(e.target.value))}>
              <option value={SELL}>{t("trade.sideSell")}</option>
              <option value={BUY}>{t("trade.sideBuy")}</option>
            </Select>
          </Field>
          <Field label={t("invest.shares")}>
            <Input inputMode="decimal" placeholder="100" value={qty} onChange={(e) => setQty(e.target.value)} />
          </Field>
          <Field
            label={t("trade.price")}
            hint={
              band
                ? t("trade.priceBand", { nav: formatTaka(nav), min: formatTaka(minPrice), max: formatTaka(maxPrice) })
                : t("trade.priceHint", { nav: formatTaka(nav) })
            }
          >
            <Input inputMode="decimal" placeholder={Number(formatUnits(nav, TAKA)).toFixed(2)} value={price} onChange={(e) => setPrice(e.target.value)} />
          </Field>
          <Field label={t("trade.days")}>
            <Input inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} />
          </Field>
        </div>
        {outsideBand && <Notice tone="rose">{t("trade.outsideBand")}</Notice>}
        {orderValue > 0n && !outsideBand && (
          <p className="text-xs text-slate-500">
            {side === SELL ? t("trade.sellNote") : t("trade.escrow", { amount: formatTaka(orderValue) })}
          </p>
        )}
        <Button className="w-full" loading={tx.busy} disabled={disabled || !orderOk || !block.data} onClick={() => void place().catch(() => {})}>
          {side === SELL ? t("trade.placeSell") : t("trade.placeBuy")}
        </Button>
      </div>

      {mine.length > 0 && (
        <div className="space-y-2 border-t border-slate-100 pt-4">
          <p className="text-sm font-medium text-slate-800">{t("trade.mine")}</p>
          <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 text-sm">
            {mine.map((o) => (
              <li key={o.id} className="flex items-center justify-between gap-3 px-3 py-2">
                <span>{t(o.side === SELL ? "trade.offer" : "trade.bid", { n: formatShares(o.remaining), price: formatTaka(o.price) })}</span>
                <Button size="sm" variant="secondary" loading={tx.busy} onClick={() => void cancel(o).catch(() => {})}>
                  {t("common.cancel")}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
