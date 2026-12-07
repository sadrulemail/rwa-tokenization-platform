import { buildTaxCertificate, rateBps } from "./tax-certificate";

const tk = (n: number) => BigInt(Math.round(n * 1e6)); // taka, 6 decimals
const A = "0x00000000000000000000000000000000000000a1";
const B = "0x00000000000000000000000000000000000000b2";
// FY 2026-27 in Dhaka: 2026-07-01T00:00+06:00 to 2027-06-30T23:59:59+06:00.
const FROM = 1782842400;
const TO = 1814378399;

describe("tax deduction certificate", () => {
  const certificate = buildTaxCertificate({
    fiscalYear: "2026-27",
    from: FROM,
    to: TO,
    assets: [
      { token: A, name: "Gulshan Lakeview Office Tower", symbol: "GLOT", assetClass: 0 },
      { token: B, name: "Bengal Green Infrastructure Fund", symbol: "BGIF", assetClass: 2 },
      { token: "0xc3", name: "Unclaimed", symbol: "UNC", assetClass: 1 },
    ],
    claims: [
      { token: A, amount: tk(10_000), tax: tk(1_500), timestamp: FROM + 86_400 * 40, txHash: "0x2" },
      { token: A, amount: tk(8_000), tax: tk(1_200), timestamp: FROM + 86_400 * 10, txHash: "0x1" },
      { token: B, amount: tk(4_000), tax: tk(900), timestamp: TO, txHash: "0x3" }, // last second of the year
      { token: A, amount: tk(5_000), tax: tk(750), timestamp: FROM - 1, txHash: "0x0" }, // previous year
      { token: B, amount: tk(1_000), tax: tk(150), timestamp: TO + 1, txHash: "0x4" }, // next year
    ],
  });

  it("groups the year's payments by asset, oldest first", () => {
    expect(certificate.assets.map((a) => a.symbol)).toEqual(["GLOT", "BGIF"]);
    expect(certificate.assets[0]!.payments.map((p) => p.txHash)).toEqual(["0x1", "0x2"]);
  });

  it("adds up gross, tax and net", () => {
    expect(certificate.assets[0]!.gross).toBe(tk(18_000));
    expect(certificate.assets[0]!.tax).toBe(tk(2_700));
    expect(certificate.assets[0]!.net).toBe(tk(15_300));
    expect(certificate.totals).toEqual({ gross: tk(22_000), tax: tk(3_600), net: tk(18_400), payments: 3 });
  });

  it("shows the rate applied to each payment", () => {
    expect(certificate.assets[0]!.payments[0]!.rateBps).toBe(1500);
    expect(certificate.assets[1]!.payments[0]!.rateBps).toBe(2250);
    expect(rateBps(tk(3), tk(1))).toBe(3333);
    expect(rateBps(0n, 0n)).toBe(0);
  });
});
