import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { writeWorkbook } from "../../shared/indexWorkbook";
import { priceReportSheets, type PriceReportSnapshot } from "./priceReport";

/** Apply readable formatting only to this new export; existing workbooks are unchanged. */
export function writePriceWorkbook(snapshot: PriceReportSnapshot): Uint8Array {
  const sheets = priceReportSheets(snapshot),
    files = unzipSync(writeWorkbook(sheets));
  const widths = [
    [24, 10, 19, 21, 29, 21, 20, 24, 24, 40, 43, 48, 80, 48, 29],
    [24, 10, 19, 21, 29, 21, 20, 24, 24, 40, 43, 48, 80, 48, 29],
    [24, 22, 22, 18, 24, 24, 18, 20, 30],
    [24, 25, 48, 44, 82, 100],
    [43, 140],
  ];
  const numeric = [
    { usd: [2, 7, 8], rub: [3] },
    { usd: [2, 7, 8], rub: [3] },
    { usd: [1, 2, 3], rub: [4, 5, 6] },
    { usd: [], rub: [] },
    { usd: [], rub: [] },
  ];
  const columnIndex = (s: string) =>
    [...s].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
  sheets.forEach((s, i) => {
    const path = `xl/worksheets/sheet${i + 1}.xml`;
    let xml = strFromU8(files[path]);
    xml = xml.replace(
      "<sheetData>",
      "<cols>" +
        widths[i]
          .map(
            (w, j) =>
              `<col min="${j + 1}" max="${j + 1}" width="${w}" customWidth="1"/>`,
          )
          .join("") +
        "</cols><sheetData>",
    );
    xml = xml.replace(
      /<row r="(\d+)">([\s\S]*?)<\/row>/g,
      (_, n: string, body: string) => {
        const row = Number(n),
          height = row === 1 ? 38 : i === 3 ? 72 : i === 4 ? 46 : 42;
        return (
          `<row r="${row}" ht="${height}" customHeight="1">` +
          body.replace(/<c r="([A-Z]+\d+)"/g, (_cell, ref: string) => {
            const col = columnIndex(ref.replace(/\d/g, "")),
              style =
                row === 1
                  ? 1
                  : numeric[i].usd.includes(col)
                    ? 2
                    : numeric[i].rub.includes(col)
                      ? 3
                      : 4;
            return `<c r="${ref}" s="${style}"`;
          }) +
          "</row>"
        );
      },
    );
    xml = xml.replace(
      "</worksheet>",
      `<autoFilter ref="A1:${String.fromCharCode(64 + s.rows[0].length)}${s.rows.length}"/><pageMargins left="0.3" right="0.3" top="0.4" bottom="0.4" header="0.2" footer="0.2"/><pageSetup orientation="landscape" paperSize="8" fitToWidth="1" fitToHeight="0"/></worksheet>`,
    );
    files[path] = strToU8(xml);
  });
  files["xl/styles.xml"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="2"><numFmt numFmtId="164" formatCode="#,##0.0000"/><numFmt numFmtId="165" formatCode="#,##0.00"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/><color rgb="FF10161B"/></font><font><b/><sz val="11"/><name val="Calibri"/><color rgb="FFFFFFFF"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF087F68"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="5"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment vertical="top"/></xf><xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment vertical="top"/></xf><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
  );
  const rel = "xl/_rels/workbook.xml.rels";
  files[rel] = strToU8(
    strFromU8(files[rel]).replace(
      "</Relationships>",
      '<Relationship Id="rIdPriceStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>',
    ),
  );
  const types = "[Content_Types].xml";
  files[types] = strToU8(
    strFromU8(files[types]).replace(
      "</Types>",
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>',
    ),
  );
  return zipSync(files, { level: 6 });
}
