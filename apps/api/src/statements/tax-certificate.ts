/**
 * Certificate of tax deducted at source for one investor and one income year (July to June).
 * Lists every income payment in the year with the gross amount, the tax withheld by the asset
 * token and the net amount paid, grouped by asset. Built from indexed claims only.
 */

export type CertificateClaim = {
  token: string;
  amount: bigint; // gross
  tax: bigint;
  timestamp: number;
  txHash: string;
};

export type CertificateAsset = { token: string; name: string; symbol: string; assetClass: number };

export type CertificatePayment = {
  timestamp: number;
  gross: bigint;
  tax: bigint;
  net: bigint;
  /** Rate applied, in basis points, rounded to the nearest point. */
  rateBps: number;
  txHash: string;
};

export type CertificateLine = CertificateAsset & {
  gross: bigint;
  tax: bigint;
  net: bigint;
  payments: CertificatePayment[];
};

export type TaxCertificate = {
  fiscalYear: string;
  from: number; // unix seconds, inclusive
  to: number; // unix seconds, inclusive
  assets: CertificateLine[];
  totals: { gross: bigint; tax: bigint; net: bigint; payments: number };
};

export function rateBps(gross: bigint, tax: bigint): number {
  if (gross === 0n) return 0;
  return Number((tax * 20_000n + gross) / (2n * gross));
}

export function buildTaxCertificate(input: {
  fiscalYear: string;
  from: number;
  to: number;
  assets: CertificateAsset[];
  claims: CertificateClaim[];
}): TaxCertificate {
  const lines: CertificateLine[] = [];
  for (const asset of input.assets) {
    const payments = input.claims
      .filter((c) => c.token === asset.token && c.timestamp >= input.from && c.timestamp <= input.to)
      .sort((a, b) => a.timestamp - b.timestamp)
      .map((c) => ({
        timestamp: c.timestamp,
        gross: c.amount,
        tax: c.tax,
        net: c.amount - c.tax,
        rateBps: rateBps(c.amount, c.tax),
        txHash: c.txHash,
      }));
    if (!payments.length) continue;
    const sum = (pick: (p: CertificatePayment) => bigint) => payments.reduce((s, p) => s + pick(p), 0n);
    lines.push({ ...asset, gross: sum((p) => p.gross), tax: sum((p) => p.tax), net: sum((p) => p.net), payments });
  }
  const total = (pick: (l: CertificateLine) => bigint) => lines.reduce((s, l) => s + pick(l), 0n);
  return {
    fiscalYear: input.fiscalYear,
    from: input.from,
    to: input.to,
    assets: lines,
    totals: {
      gross: total((l) => l.gross),
      tax: total((l) => l.tax),
      net: total((l) => l.net),
      payments: lines.reduce((n, l) => n + l.payments.length, 0),
    },
  };
}
