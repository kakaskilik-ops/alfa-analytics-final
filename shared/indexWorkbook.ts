import { zipSync, strToU8 } from "fflate";
import type { runMarketEngine4 } from "./marketEngine4.ts";
import type { IndexValidation } from "./indexValidation.ts";
type Cell = string | number | boolean | null | undefined;
export type WorkbookSheet = { name: string; rows: Cell[][] };
const escape = (v: string) =>
  [...v]
    .filter(
      (c) => c.charCodeAt(0) >= 32 || [9, 10, 13].includes(c.charCodeAt(0)),
    )
    .join("")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
function column(n: number): string {
  let s = "";
  for (n++; n > 0; n = Math.floor((n - 1) / 26))
    s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}
/** Values are inline strings or finite numeric cells. No formulas, macros, remote links or CSV injection. */
export function writeWorkbook(sheets: WorkbookSheet[]): Uint8Array {
  if (
    !sheets.length ||
    sheets.length > 10 ||
    sheets.some(
      (s) =>
        !s.name ||
        s.name.length > 31 ||
        [...s.name].some((c) => "[]*?:/\\".includes(c)) ||
        s.rows.length > 10000,
    )
  )
    throw Error("index_workbook_limits");
  const files: Record<string, Uint8Array> = {};
  const xml = (s: string) =>
    strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' + s);
  files["[Content_Types].xml"] = xml(
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      sheets
        .map(
          (_, i) =>
            `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
        )
        .join("") +
      "</Types>",
  );
  files["_rels/.rels"] = xml(
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
  );
  files["xl/workbook.xml"] = xml(
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' +
      sheets
        .map(
          (s, i) =>
            `<sheet name="${escape(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`,
        )
        .join("") +
      "</sheets></workbook>",
  );
  files["xl/_rels/workbook.xml.rels"] = xml(
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      sheets
        .map(
          (_, i) =>
            `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
        )
        .join("") +
      "</Relationships>",
  );
  sheets.forEach((s, i) => {
    files[`xl/worksheets/sheet${i + 1}.xml`] = xml(
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetData>' +
        s.rows
          .map(
            (row, r) =>
              `<row r="${r + 1}">` +
              row
                .map((v, c) => {
                  const ref = `${column(c)}${r + 1}`;
                  return v === null || v === undefined
                    ? `<c r="${ref}"/>`
                    : typeof v === "number" && Number.isFinite(v)
                      ? `<c r="${ref}"><v>${v}</v></c>`
                      : `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${escape(String(v))}</t></is></c>`;
                })
                .join("") +
              "</row>",
          )
          .join("") +
        "</sheetData></worksheet>",
    );
  });
  return zipSync(files, { level: 6 });
}
/** Bounded RFC4180 reader. Preserve strings; field-specific validation occurs on both client and server. */
export function parseBenchmarkCsv(input: string): Record<string, string>[] {
  if (new TextEncoder().encode(input).length > 65536)
    throw Error("Файл должен быть не больше 64 КБ.");
  const source = input.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n"),
    first = source.split("\n")[0];
  const delimiter = first.includes(";") ? ";" : ",";
  const rows: string[][] = [],
    row: string[] = [];
  let cell = "",
    quoted = false,
    closed = false;
  for (let i = 0; i <= source.length; i++) {
    const c = source[i];
    if (quoted) {
      if (c === undefined) throw Error("Незакрытые кавычки CSV.");
      if (c === '"' && source[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') {
        quoted = false;
        closed = true;
      } else cell += c;
    } else if (c === delimiter || c === "\n" || c === undefined) {
      row.push(cell);
      cell = "";
      closed = false;
      if (row.length > 32) throw Error("Слишком много столбцов.");
      if (c !== delimiter) {
        if (row.some((v) => v.trim())) rows.push([...row]);
        row.length = 0;
        if (rows.length > 26)
          throw Error("За один импорт допускается до 25 эталонов.");
      }
    } else if (c === '"' && cell === "" && !closed) quoted = true;
    else {
      if (closed || c === '"' || (c.charCodeAt(0) < 32 && c !== "\t"))
        throw Error("Некорректный CSV.");
      cell += c;
    }
  }
  const headers = rows.shift()?.map((v) => v.trim());
  if (
    !headers?.length ||
    headers.some((h) => !h) ||
    new Set(headers).size !== headers.length ||
    !rows.length ||
    rows.some((r) => r.length !== headers.length)
  )
    throw Error("Проверьте заголовки и число столбцов CSV.");
  return rows.map((r) => Object.fromEntries(headers.map((h, i) => [h, r[i]])));
}
type Report = ReturnType<typeof runMarketEngine4>;
export function indexWorkbookSheets(
  report: Report,
  names: Record<string, string>,
  validation?: IndexValidation | null,
): WorkbookSheet[] {
  return [
    {
      name: "13 металлов",
      rows: [
        [
          "Металл",
          "ALFA INDEX USD/кг",
          "RUB/кг",
          "Без НДС USD/кг",
          "Без НДС RUB/кг",
          "Налоговый базис",
          "Минимум USD/кг",
          "Максимум USD/кг",
          "Дата исходных данных",
          "Возраст исходных данных, дней",
          "Дата расчёта",
          "Независимых источников",
          "Спецификация",
          "Массовый базис",
          "Алгоритм",
          "Достоверность",
          "Источники",
          "Argus USD/кг",
          "Отклонение от Argus, %",
          "Причина отсутствия сравнения",
        ],
        ...report.metals.map((m) => {
          const matched = validation?.pairs.find(
              (p) =>
                p.metalId === m.metalId &&
                p.observedOn === m.calculatedOn &&
                p.matched,
            ),
            net = ["excluded", "not_applicable"].includes(m.taxStatus),
            urls = [
              ...new Set([
                ...(m.analytical?.inputs.map((p) => p.sourceUrl) ?? []),
                ...(m.research?.sourceUrl ? [m.research.sourceUrl] : []),
                ...m.commercialInputs.map((p) => p.url),
              ]),
            ];
          return [
            names[m.metalId] ?? m.symbol,
            m.usdKg,
            m.rubKg,
            net ? m.usdKg : null,
            net ? m.rubKg : null,
            m.taxStatus,
            m.minimum,
            m.maximum,
            m.sourceAsOf,
            m.sourceAsOf
              ? Math.floor(
                  (Date.parse(m.calculatedOn) - Date.parse(m.sourceAsOf)) /
                    86400000,
                )
              : null,
            m.calculatedOn,
            m.independentSources,
            typeof m.specification === "string"
              ? m.specification
              : JSON.stringify(m.specification),
            m.massBasis,
            m.analytical?.method ?? m.research?.model.type ?? m.model.method,
            m.categoryLabel + "; " + m.confidence,
            urls.join("\n"),
            matched?.benchmarkUsdKg ?? null,
            matched?.deviationPct ?? null,
            matched
              ? "Совпадающий эталон владельца; независимая проверка документа не выполнена"
              : "Нет сопоставимого эталона и/или подтверждённой физической спецификации",
          ];
        }),
      ],
    },
    {
      name: "Первичные региональные цены",
      rows: [
        [
          "Металл",
          "Дата",
          "Источник",
          "Исходная цена",
          "Валюта и единица",
          "USD/кг",
          "НДС",
          "Спецификация",
          "Независимая проверка",
          "Издатель и правообладатель",
          "Условия использования",
          "Правовой источник",
          "Дата курса INR → USD",
          "Курс INR → USD",
        ],
        ...report.metals.flatMap((m) =>
          m.producerEvidence.map((p) => [
            names[m.metalId] ?? m.symbol,
            p.sourceAsOf,
            p.sourceUrl,
            p.originalValue,
            "INR/ton",
            p.usdKg,
            p.specification.taxStatus,
            JSON.stringify(p.specification),
            "Нет; отдельный региональный профиль",
            p.publisher === "hindustan-zinc-vedanta"
              ? "Hindustan Zinc Limited (Vedanta group)"
              : "Bharat Aluminium Company / Vedanta Ltd.",
            "Только личное некоммерческое исследование владельца с указанием правообладателя; публичная/коммерческая перепубликация не разрешена",
            p.licenseUrl,
            p.normalization.date,
            p.normalization.rate,
          ]),
        ),
      ],
    },
    {
      name: "Проверка 30-60-90",
      rows: [
        [
          "Окно, дней",
          "Дней реальных расчётов",
          "Сопоставимых пар",
          "MAPE, %",
          "Смещение, %",
          "MAE, USD/кг",
          "Статус",
        ],
        ...(
          validation?.windows ??
          [30, 60, 90].map((days) => ({
            days,
            savedCalculationDays: null,
            samples: 0,
            mape: null,
            biasPct: null,
            maeUsdKg: null,
            status: "Проверка истории ещё не загружена",
          }))
        ).map((w) => [
          w.days,
          w.savedCalculationDays,
          w.samples,
          w.mape,
          w.biasPct,
          w.maeUsdKg,
          w.status,
        ]),
      ],
    },
    {
      name: "Ограничения",
      rows: [
        ["Материал", "Недостающие основания / ограничения"],
        ...report.metals.map((m) => [
          names[m.metalId] ?? m.symbol,
          [...m.missing, ...(m.analytical?.limitations ?? [])].join("\n"),
        ]),
        [
          "НДС",
          "Пустая цена без НДС означает, что исходный налоговый базис не подтверждён. Ставка не предполагается.",
        ],
        [
          "Точность",
          "3–5% относительно Argus не установлены. Импорт владельцем не является независимой проверкой первичного документа.",
        ],
        [
          "История",
          "Только сохранённые до импорта эталона расчёты; исторические оценки задним числом не создаются.",
        ],
        [
          "Данные",
          "Предварительные оценки не являются подтверждёнными коммерческими котировками. Все сведения доступны только владельцу.",
        ],
      ],
    },
  ];
}
