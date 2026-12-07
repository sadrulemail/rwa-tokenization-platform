import { csvCell, isoTime, reportFileName, toCsv, units } from "./csv";

describe("CSV export", () => {
  it("quotes cells with commas, quotes and line breaks", () => {
    expect(csvCell("plain")).toBe("plain");
    expect(csvCell("a,b")).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell("line\nbreak")).toBe('"line\nbreak"');
    expect(csvCell(null)).toBe("");
    expect(csvCell(12n)).toBe("12");
    expect(csvCell(false)).toBe("false");
  });

  it("neutralises text that a spreadsheet would run as a formula", () => {
    expect(csvCell("=HYPERLINK(\"http://x\")")).toBe("\"'=HYPERLINK(\"\"http://x\"\")\"");
    expect(csvCell("+1+2")).toBe("'+1+2");
    expect(csvCell("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(csvCell("-2+3")).toBe("'-2+3");
  });

  it("keeps negative numbers as numbers", () => {
    expect(csvCell("-12.5")).toBe("-12.5");
    expect(csvCell(-3)).toBe("-3");
  });

  it("builds a document with CRLF rows", () => {
    expect(toCsv(["a", "b"], [[1, "x,y"]])).toBe('a,b\r\n1,"x,y"\r\n');
  });

  it("formats token units and timestamps", () => {
    expect(units("1250500000", 6)).toBe("1250.5");
    expect(units(10n ** 18n, 18)).toBe("1");
    expect(units(null, 6)).toBe("");
    expect(isoTime("1762300800")).toBe("2025-11-05T06:00:00+06:00");
    expect(isoTime(1782842400)).toBe("2026-07-01T00:00:00+06:00"); // midnight in Dhaka
  });

  it("makes safe file names", () => {
    expect(reportFileName("cap-table", "HB/VR")).toMatch(/^cap-table_HB-VR_\d{4}-\d{2}-\d{2}\.csv$/);
    expect(reportFileName("register", undefined, "2026-01-01-to-2026-06-30")).toBe("register_2026-01-01-to-2026-06-30.csv");
  });
});
