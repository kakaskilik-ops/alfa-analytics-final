import { METALS } from "@/data/metals";
import {
  formatIndexPrice,
  indexValue,
  parseLatestIndexReport,
  type AlfaIndexReport,
} from "./alfaIndex";
import type { WorkbookSheet } from "../../shared/indexWorkbook";

const rangeNames: Record<string, string> = {
  published_range: "Опубликованный диапазон источника",
  model_error_interval: "Модельный интервал ошибки",
  historical_observed_envelope: "Исторический наблюдаемый min–max",
};
const taxNames: Record<string, string> = {
  unknown: "Не подтверждён; НДС не вычитался",
  excluded: "Без НДС — подтверждено источником",
  included: "С НДС",
  not_applicable: "НДС не применяется — подтверждено",
};
export const reportTime = (value: string) =>
  new Date(value).toLocaleString("ru-RU", { timeZone: "Europe/Moscow" }) +
  " МСК";
const displayNumber = (text: string) =>
  text === "Нет данных"
    ? null
    : Number(text.replace(/\s/g, "").replace(",", "."));
const safeUrl = (url: string) => {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && !u.username && !u.password;
  } catch {
    return false;
  }
};

/** A frozen, single saved calculation: both tabs and both currencies are exported atomically. */
export function priceReportSnapshot(
  report: AlfaIndexReport,
  capturedAt = new Date().toISOString(),
) {
  if (
    !parseLatestIndexReport(report) ||
    !Number.isFinite(Date.parse(capturedAt))
  )
    throw Error("Не удалось проверить сохранённый расчёт.");
  const rows = METALS.map((m) => {
    const r = report.metals.find((row) => row.metalId === m.id)!;
    const usdText = formatIndexPrice(indexValue(r, "USD")),
      rubText = formatIndexPrice(indexValue(r, "RUB"), "RUB");
    const priceSources = [
      ...(r.analytical?.inputs.map((p) => ({
        role: "Ценовое основание",
        name: p.publisher,
        date: p.date,
        url: p.sourceUrl,
        note: p.specification,
      })) ?? []),
      ...(r.research?.sourceUrl
        ? [
            {
              role: "Ценовое основание",
              name: r.research.upstream,
              date: r.research.observedOn,
              url: r.research.sourceUrl,
              note: r.research.specification,
            },
          ]
        : []),
      ...r.commercialInputs.map((p) => ({
        role: "Ценовое основание",
        name: p.publisherId,
        date: r.sourceAsOf,
        url: p.url,
        note: "Сопоставимое коммерческое наблюдение",
      })),
      ...(r.rangeEvidence?.sources.map((p) => ({
        role: "Диапазон",
        name: p.name,
        date: [r.rangeEvidence?.start, r.rangeEvidence?.end]
          .filter(Boolean)
          .join(" — "),
        url: p.url,
        note: [
          r.rangeEvidence?.method,
          ...(r.rangeEvidence?.limitations ?? []),
        ].join("\n"),
      })) ?? []),
      ...(r.rubFx
        ? [
            {
              role: "Пересчёт USD → RUB",
              name: r.rubFx.origin,
              date: r.rubFx.date,
              url: r.rubFx.sourceUrl,
              note: `Сохранённый курс ${r.rubFx.rate} RUB/USD; новый курс при экспорте не подставляется.`,
            },
          ]
        : []),
    ].filter((p) => safeUrl(p.url));
    return {
      metalId: m.id,
      name: m.nameRu,
      symbol: m.symbol,
      usdText,
      rubText,
      usd: displayNumber(usdText),
      rub: displayNumber(rubText),
      basis:
        r.massBasis === "contained_mo"
          ? "кг содержащегося Mo"
          : r.massBasis === "contained_w"
            ? "кг содержащегося W"
            : "кг продукта",
      sourceDate: r.sourceAsOf ?? "Нет данных",
      sources: r.independentSources,
      minimum: r.minimum,
      maximum: r.maximum,
      range: rangeNames[r.rangeEvidence?.kind ?? ""] ?? "Не определён",
      tax: taxNames[r.taxStatus] ?? "Не подтверждён",
      status: r.categoryLabel ?? r.confidence,
      specification:
        typeof r.specification === "string"
          ? r.specification
          : JSON.stringify(r.specification),
      algorithm:
        r.analytical?.method ?? r.research?.model.type ?? r.model.method,
      references: priceSources,
    };
  });
  return {
    capturedAt,
    calculatedAt: report.generatedAt,
    revision: report.revision,
    available: rows.filter((r) => r.usd !== null).length,
    home: rows,
    metals: [...rows].sort((a, b) => a.name.localeCompare(b.name, "ru")),
  };
}
export type PriceReportSnapshot = ReturnType<typeof priceReportSnapshot>;
export function priceReportFilename(
  s: PriceReportSnapshot,
  extension: "xlsx" | "pdf",
) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Moscow",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(s.capturedAt));
  const p = Object.fromEntries(parts.map((v) => [v.type, v.value]));
  return `ALFA_prices_home_metals_${p.year}-${p.month}-${p.day}_${p.hour}${p.minute}${p.second}_MSK.${extension}`;
}
export function priceReportSheets(s: PriceReportSnapshot): WorkbookSheet[] {
  const header = [
    "Металл",
    "Символ",
    "Цена USD/кг",
    "Цена RUB/кг",
    "База килограмма",
    "Дата исходных данных",
    "Независимых источников",
    "Мин. диапазона USD/кг",
    "Макс. диапазона USD/кг",
    "Тип диапазона",
    "Налоговый базис",
    "Статус оценки",
    "Спецификация",
    "Алгоритм",
    "Дата расчёта, МСК",
  ];
  const table = (rows: typeof s.home) => [
    header,
    ...rows.map((m) => [
      m.name,
      m.symbol,
      m.usd ?? "Нет данных",
      m.rub ?? "Нет данных",
      m.basis,
      m.sourceDate,
      m.sources,
      m.minimum,
      m.maximum,
      m.range,
      m.tax,
      m.status,
      m.specification,
      m.algorithm,
      reportTime(s.calculatedAt),
    ]),
  ];
  return [
    { name: "Главная", rows: table(s.home) },
    { name: "Металлы", rows: table(s.metals) },
    {
      name: "Сверка вкладок",
      rows: [
        [
          "Металл",
          "Главная USD/кг",
          "Металлы USD/кг",
          "Разница USD",
          "Главная RUB/кг",
          "Металлы RUB/кг",
          "Разница RUB",
          "Результат",
          "База килограмма",
        ],
        ...s.home.map((m) => {
          const b = s.metals.find((b) => b.metalId === m.metalId)!;
          return [
            m.name,
            m.usd ?? "Нет данных",
            b.usd ?? "Нет данных",
            m.usd !== null && b.usd !== null ? m.usd - b.usd : null,
            m.rub ?? "Нет данных",
            b.rub ?? "Нет данных",
            m.rub !== null && b.rub !== null ? m.rub - b.rub : null,
            m.usd === b.usd && m.rub === b.rub ? "Совпадает" : "Расхождение",
            m.basis,
          ];
        }),
      ],
    },
    {
      name: "Источники",
      rows: [
        [
          "Металл",
          "Роль",
          "Источник",
          "Дата / период",
          "Ссылка",
          "Спецификация / ограничения",
        ],
        ...s.home.flatMap((m) =>
          m.references.map((p) => [
            m.name,
            p.role,
            p.name,
            p.date,
            p.url,
            typeof p.note === "string" ? p.note : JSON.stringify(p.note),
          ]),
        ),
      ],
    },
    {
      name: "Об отчёте",
      rows: [
        ["Поле", "Значение"],
        ["Дата снимка", reportTime(s.capturedAt)],
        ["Дата исходного расчёта", reportTime(s.calculatedAt)],
        ["Версия движка", s.revision],
        ["Главная", "https://alfammetal.ru/#market"],
        ["Металлы", "https://alfammetal.ru/#metals"],
        [
          "Источник",
          "Последний сохранённый реальный расчёт ALFA INDEX, общий для обеих вкладок. Ценовые алгоритмы и данные при экспорте не изменяются.",
        ],
        [
          "Количество",
          `${s.available}/13 металлов с расчётной ценой; отсутствующие значения не подставляются.`,
        ],
        [
          "Точность чисел",
          "Цены совпадают с отображением на сайте: до 4 знаков USD и до 2 RUB. RUB взят из сохранённого расчёта.",
        ],
        [
          "База измерения",
          "FeMo — кг содержащегося Mo; FeW — кг содержащегося W. Остальные — кг продукта выбранной спецификации.",
        ],
        [
          "Налоги",
          "Неустановленный налоговый базис не означает цену без НДС. Налог не вычитается без подтверждения.",
        ],
        [
          "Диапазоны",
          "Исторический min–max — описательный коридор, не доверительный интервал текущей стоимости и не bid/ask. Тип каждого диапазона указан отдельно.",
        ],
        [
          "Достоверность",
          "Сохраняются статусы оценок из ALFA INDEX. Наличие расчёта или файла не подтверждает коммерческую точность относительно Argus.",
        ],
        [
          "Даты",
          "Дата исходного наблюдения, дата расчёта и дата выгрузки — разные показатели; выгрузка не обновляет исходную котировку.",
        ],
        [
          "Приватность",
          "Файл формируется в вашем браузере и не размещается в публичном хранилище. Секреты и данные входа в файл не включаются.",
        ],
      ],
    },
  ];
}
