import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { unzipSync, strFromU8 } from "fflate";
import { PDFDocument } from "pdf-lib";
import { getDocumentProxy, extractText } from "unpdf";
import { unifiedIndexFixture } from "../../tests/helpers/unified-index";
import {
  priceReportSnapshot,
  priceReportSheets,
  priceReportFilename,
} from "../services/priceReport";
import { writePriceWorkbook } from "../services/priceWorkbook";
import { writePricePdf } from "../services/pricePdf";
import { formatIndexPrice } from "../services/alfaIndex";
const { report } = unifiedIndexFixture(),
  captured = "2026-12-03T18:27:35.000Z";
describe("live downloadable price snapshots", () => {
  it("exports the same 13 prices and saved FX as both tabs, exact rendered precision, actual source dates and contained-metal units without mutating pricing", () => {
    const before = JSON.stringify(report),
      s = priceReportSnapshot(report, captured);
    expect(s.home).toHaveLength(13);
    expect(s.metals).toHaveLength(13);
    expect(s.metals.map((m) => m.name)).toEqual(
      [...s.metals.map((m) => m.name)].sort((a, b) => a.localeCompare(b, "ru")),
    );
    for (const m of report.metals) {
      const a = s.home.find((r) => r.metalId === m.metalId)!,
        b = s.metals.find((r) => r.metalId === m.metalId)!;
      expect(a).toEqual(b);
      expect(a.usdText).toBe(formatIndexPrice(m.usdKg));
      expect(a.rubText).toBe(formatIndexPrice(m.rubKg, "RUB"));
      expect(a.sourceDate).toBe(m.sourceAsOf);
    }
    expect(s.home.find((m) => m.metalId === "ferromolybdenum")?.basis).toBe(
      "кг содержащегося Mo",
    );
    expect(s.home.find((m) => m.metalId === "ferrotungsten")?.basis).toBe(
      "кг содержащегося W",
    );
    expect(s.home.every((m) => m.tax.includes("Не подтверждён"))).toBe(true);
    expect(JSON.stringify(report)).toBe(before);
    expect(priceReportFilename(s, "xlsx")).toBe(
      "ALFA_prices_home_metals_2026-12-03_212735_MSK.xlsx",
    );
  });
  it("keeps unavailable USD/RUB values empty instead of sourcing historical SMM or fabricating a new currency conversion", () => {
    const sparse = {
        ...report,
        metals: report.metals.map((m, i) =>
          i === 0
            ? { ...m, usdKg: null, rubKg: null }
            : i === 1
              ? { ...m, rubKg: null }
              : m,
        ),
      },
      s = priceReportSnapshot(sparse, captured);
    expect(s.home[0]).toMatchObject({
      usd: null,
      rub: null,
      usdText: "Нет данных",
      rubText: "Нет данных",
    });
    expect(s.home[1].rubText).toBe("Нет данных");
    expect(s.available).toBe(12);
    expect(() =>
      priceReportSnapshot(
        { ...report, metals: report.metals.slice(1) },
        captured,
      ),
    ).toThrow();
  });
  it("creates a styled XLSX with both tabs, agreement, sources and metadata; external URLs and formula-like text remain inert strings", () => {
    const malicious = {
        ...report,
        metals: report.metals.map((m, i) =>
          i === 0
            ? {
                ...m,
                specification:
                  '=HYPERLINK("https://example.test","TEST_ONLY") <tag>',
              }
            : m,
        ),
      },
      s = priceReportSnapshot(malicious, captured),
      sheets = priceReportSheets(s),
      f = unzipSync(writePriceWorkbook(s));
    expect(sheets.map((s) => s.name)).toEqual([
      "Главная",
      "Металлы",
      "Сверка вкладок",
      "Источники",
      "Об отчёте",
    ]);
    expect(sheets[0].rows).toHaveLength(14);
    expect(sheets[1].rows).toHaveLength(14);
    for (const row of sheets[2].rows.slice(1)) {
      expect(row[3]).toBe(0);
      expect(row[6]).toBe(0);
      expect(row[7]).toBe("Совпадает");
    }
    const x = strFromU8(f["xl/worksheets/sheet1.xml"]);
    expect(x).not.toContain("<f>");
    expect(x).toContain("=HYPERLINK(");
    expect(x).toContain("&lt;tag&gt;");
    expect(x).toContain("<cols>");
    expect(x).toContain('s="1"');
    expect(f["xl/styles.xml"]).toBeTruthy();
    expect(Object.keys(f).some((k) => /vba|externalLink/.test(k))).toBe(false);
    expect(strFromU8(f["xl/worksheets/sheet5.xml"])).toContain("21:27:35");
  });
  it("writes a real 2-page PDF whose embedded Cyrillic names, actual numbers and distinct alloy mass bases extract correctly", async () => {
    const s = priceReportSnapshot(report, captured),
      bytes = await writePricePdf(
        s,
        new Uint8Array(readFileSync("public/fonts/DejaVuSans.ttf")),
      );
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getPageCount()).toBe(2);
    expect(pdf.getTitle()).toContain("ALFA ANALYTICS");
    const proxy = await getDocumentProxy(bytes),
      result = await extractText(proxy, { mergePages: false });
    const pages = Array.isArray(result.text) ? result.text : [result.text];
    expect(pages).toHaveLength(2);
    for (const page of pages) {
      for (const m of s.home) {
        expect(page).toContain(m.name);
        expect(page.replace(/\s/g, "")).toContain(m.usdText.replace(/\s/g, ""));
      }
      expect(page).toContain("содержащегося Mo");
      expect(page).toContain("содержащегося W");
      expect(page).toContain("НДС");
    }
  });
});
