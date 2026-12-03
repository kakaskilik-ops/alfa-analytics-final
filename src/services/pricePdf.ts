import { PDFDocument, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { reportTime, type PriceReportSnapshot } from "./priceReport";

const ink = rgb(0.06, 0.09, 0.11),
  green = rgb(0.03, 0.5, 0.4);
function lines(text: string, font: PDFFont, size: number, width: number) {
  const result: string[] = [];
  let line = "";
  for (const word of [...text]
    .map((c) => (c.charCodeAt(0) < 32 ? " " : c))
    .join("")
    .split(/\s+/)) {
    const next = line ? line + " " + word : word;
    if (line && font.widthOfTextAtSize(next, size) > width) {
      result.push(line);
      line = word;
    } else line = next;
  }
  if (line) result.push(line);
  return result;
}
function paragraph(
  page: PDFPage,
  font: PDFFont,
  text: string,
  x: number,
  y: number,
  width: number,
  size = 8,
) {
  for (const line of lines(text, font, size, width)) {
    page.drawText(line, { x, y, size, font, color: ink });
    y -= size + 4;
  }
  return y;
}
/** Real two-page PDF with an embedded licensed Cyrillic font, not a print-dialog shortcut. */
export async function writePricePdf(
  s: PriceReportSnapshot,
  fontBytes: Uint8Array,
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const font = await doc.embedFont(fontBytes, { subset: true }),
    stamp = new Date(s.capturedAt);
  doc.setTitle("ALFA ANALYTICS — цены на главной и во вкладке Металлы");
  doc.setAuthor("ALFA ANALYTICS");
  doc.setCreationDate(stamp);
  doc.setModificationDate(stamp);
  const width = 841.89,
    height = 595.28,
    margin = 34,
    columns = [160, 110, 125, 125, 253.89],
    tableWidth = width - 2 * margin;
  for (const [name, rows] of [
    ["Главная", s.home],
    ["Металлы", s.metals],
  ] as const) {
    const page = doc.addPage([width, height]);
    page.drawText("ALFA ANALYTICS — " + name, {
      x: margin,
      y: height - 44,
      font,
      size: 18,
      color: green,
    });
    paragraph(
      page,
      font,
      "Снимок: " +
        reportTime(s.capturedAt) +
        ". Расчёт ALFA INDEX: " +
        reportTime(s.calculatedAt) +
        ".",
      margin,
      height - 69,
      tableWidth,
      8.5,
    );
    paragraph(
      page,
      font,
      `Все 13 металлов, USD и RUB. Значения из единого сохранённого расчёта; доступно цен: ${s.available}/13.`,
      margin,
      height - 87,
      tableWidth,
      8.5,
    );
    let y = height - 110;
    page.drawRectangle({
      x: margin,
      y: y - 28,
      width: tableWidth,
      height: 28,
      color: rgb(0.87, 0.94, 0.91),
    });
    const headers = [
      "Металл",
      "USD/кг*",
      "RUB/кг*",
      "Дата исходных данных",
      "База килограмма",
    ];
    let x = margin;
    headers.forEach((h, i) => {
      paragraph(page, font, h, x + 7, y - 17, columns[i] - 14, 8);
      x += columns[i];
    });
    y -= 28;
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i],
        height = 25;
      page.drawRectangle({
        x: margin,
        y: y - height,
        width: tableWidth,
        height,
        color: i % 2 ? rgb(0.96, 0.98, 0.97) : rgb(1, 1, 1),
        borderWidth: 0.25,
        borderColor: rgb(0.83, 0.88, 0.86),
      });
      const values = [
        row.name,
        row.usdText,
        row.rubText,
        row.sourceDate,
        row.basis,
      ];
      x = margin;
      values.forEach((v, j) => {
        paragraph(page, font, v, x + 7, y - 16, columns[j] - 14, 8.3);
        x += columns[j];
      });
      y -= height;
    }
    y -= 16;
    y =
      paragraph(
        page,
        font,
        "* FeMo — кг содержащегося Mo; FeW — кг содержащегося W. Остальные — кг продукта выбранной спецификации. Это разные базы измерения.",
        margin,
        y,
        tableWidth,
        7.5,
      ) - 3;
    y =
      paragraph(
        page,
        font,
        "Налоговый базис и статус каждой оценки приведены в Excel. Неизвестный НДС не означает цену без НДС; при экспорте налог не вычитается.",
        margin,
        y,
        tableWidth,
        7.5,
      ) - 3;
    paragraph(
      page,
      font,
      "Дата выгрузки не обновляет исходную котировку. Источники, диапазоны и методология — в Excel. Наличие расчёта не подтверждает точность относительно Argus.",
      margin,
      y,
      tableWidth,
      7.5,
    );
  }
  return doc.save();
}
