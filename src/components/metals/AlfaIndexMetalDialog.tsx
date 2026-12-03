import { createPortal } from "react-dom";
import { useEffect, useId, useRef } from "react";
import IndexPriceHistory from "./IndexPriceHistory";
import IndexValuationDetails from "./IndexValuationDetails";
import { X } from "lucide-react";
import { formatDateTime } from "@/lib/format";
import {
  formatIndexPrice,
  indexValue,
  type AlfaIndexReport,
  type IndexCurrency,
} from "@/services/alfaIndex";
import type { Metal } from "@/types/market";

const tax: Record<string, string> = {
  unknown: "Налоговый базис не подтверждён",
  excluded: "Без НДС — исключение налога подтверждено источником",
  included: "С НДС",
  not_applicable: "НДС не применяется по подтверждённому базису",
};
const unit = (value?: string) =>
  value === "contained_mo"
    ? "кг содержащегося Mo"
    : value === "contained_w"
      ? "кг содержащегося W"
      : "кг продукта";
const safeUrl = (value: string) => {
  try {
    const u = new URL(value);
    return u.protocol === "https:" && !u.username && !u.password;
  } catch {
    return false;
  }
};
export default function AlfaIndexMetalDialog({
  metal,
  report,
  currency,
  error,
  onClose,
}: {
  metal: Metal;
  report: AlfaIndexReport | null;
  currency: IndexCurrency;
  error: string;
  onClose: () => void;
}) {
  const titleId = useId(),
    ref = useRef<HTMLDivElement>(null),
    row = report?.metals.find((m) => m.metalId === metal.id);
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null,
      root = document.getElementById("root"),
      inert = root?.inert ?? false,
      overflow = document.body.style.overflow;
    if (root) root.inert = true;
    document.body.style.overflow = "hidden";
    ref.current?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeRef.current();
      if (e.key === "Tab") {
        const items = [
            ...(ref.current?.querySelectorAll<HTMLElement>(
              "button:not([disabled]),a[href],input,select",
            ) ?? []),
          ],
          first = items[0],
          last = items[items.length - 1];
        if (
          e.shiftKey &&
          (document.activeElement === first ||
            document.activeElement === ref.current)
        ) {
          e.preventDefault();
          last?.focus();
        } else if (
          !e.shiftKey &&
          (document.activeElement === last ||
            document.activeElement === ref.current)
        ) {
          e.preventDefault();
          first?.focus();
        }
      }
    };
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("keydown", key);
      document.body.style.overflow = overflow;
      if (root) root.inert = inert;
      previous?.focus();
    };
  }, []);
  const sources = [
    ...(row?.analytical?.inputs.map((p) => ({
      name: p.publisher,
      url: p.sourceUrl,
      date: p.date,
    })) ?? []),
    ...(row?.research?.sourceUrl
      ? [
          {
            name: row.research.upstream,
            url: row.research.sourceUrl,
            date: row.research.observedOn,
          },
        ]
      : []),
    ...(row?.commercialInputs.map((p) => ({
      name: p.publisherId,
      url: p.url,
      date: row.sourceAsOf,
    })) ?? []),
  ];
  const unique = [
    ...new Map(
      sources
        .filter((s) => safeUrl(s.url))
        .map((s) => [`${s.url}|${s.date}`, s]),
    ).values(),
  ];
  const details = [
    [
      "Статус достоверности",
      row?.categoryLabel ?? "Недостаточно данных для расчёта",
    ],
    ["Единица измерения", `${currency}/${unit(row?.massBasis)}`],
    ["Налоговый базис", tax[row?.taxStatus ?? "unknown"]],
    ["Дата исходных данных", row?.sourceAsOf ?? "Нет данных"],
    [
      "Дата расчёта",
      report ? formatDateTime(Date.parse(report.generatedAt)) : "Нет данных",
    ],
    [
      "Спецификация",
      typeof row?.specification === "string"
        ? row.specification
        : row?.specification
          ? Object.entries(row.specification)
              .map(([k, v]) => `${k}: ${v ?? "не установлено"}`)
              .join("; ")
          : "Нет данных",
    ],
    [
      "Регион",
      row?.analytical?.region ??
        row?.research?.region ??
        (typeof row?.specification === "object"
          ? row.specification.region
          : undefined) ??
        "Не установлен",
    ],
    [
      "Математический алгоритм",
      row?.usdKg !== null && row?.usdKg !== undefined
        ? (row.analytical?.method ??
          row.research?.model.type ??
          row.model.method)
        : "Расчёт не получен",
    ],
    ["Независимых источников", String(row?.independentSources ?? 0)],
    [
      "Точность относительно Argus",
      row?.benchmark.deviationPct === null ||
      row?.benchmark.deviationPct === undefined
        ? "Не установлена"
        : `${formatIndexPrice(row.benchmark.deviationPct)}% — только сопоставимый эталон`,
    ],
  ];
  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 backdrop-blur-sm sm:items-center sm:p-6"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={ref}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="max-h-[92dvh] w-full max-w-4xl overflow-y-auto rounded-t-2xl border border-ink-700 bg-ink-900 shadow-2xl sm:rounded-2xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-ink-800 p-5">
          <div>
            <h2 id={titleId} className="text-xl font-semibold text-ink-100">
              {metal.nameRu}
            </h2>
            <p className="mt-1 text-sm text-ink-400">
              {metal.symbol} · ALFA INDEX
            </p>
          </div>
          <button
            type="button"
            aria-label="Закрыть карточку"
            onClick={onClose}
            className="rounded-lg p-2 text-ink-300 hover:bg-ink-800 focus-visible:outline focus-visible:outline-brand-400"
          >
            <X size={20} />
          </button>
        </div>
        <div className="space-y-5 p-5 text-sm">
          <p
            data-testid="index-detail-price"
            className="text-3xl font-semibold tabular-nums text-ink-100"
          >
            {formatIndexPrice(indexValue(row, currency), currency)}
            {indexValue(row, currency) !== null && (
              <span className="ml-2 text-base font-normal text-ink-400">
                {currency}/{unit(row?.massBasis)}
              </span>
            )}
          </p>
          {error && (
            <p role="status" className="text-amber-300">
              {error}
            </p>
          )}
          {row?.usdKg !== null && row?.usdKg !== undefined && (
            <p className="text-ink-400">
              Расчётный диапазон: {formatIndexPrice(row.minimum)} —{" "}
              {formatIndexPrice(row.maximum)} USD/{unit(row.massBasis)}.{" "}
              {row.analytical?.uncertainty ?? row.confidence}
            </p>
          )}
          {row?.rangeEvidence && (
            <section
              data-testid="index-range-method"
              className="rounded-xl border border-ink-800 p-4"
            >
              <h3 className="font-semibold">Основание расчётного диапазона</h3>
              <p className="mt-2">
                {row.rangeEvidence.kind === "historical_observed_envelope"
                  ? "Исторический наблюдаемый коридор"
                  : row.rangeEvidence.kind === "published_range"
                    ? "Опубликованный диапазон источника"
                    : "Модельный интервал"}
              </p>
              <p className="mt-2 text-ink-300">{row.rangeEvidence.method}</p>
              <p className="mt-2 text-ink-400">
                Период: {row.rangeEvidence.start ?? "не установлен"} —{" "}
                {row.rangeEvidence.end ?? "не установлен"}. Наблюдений:{" "}
                {row.rangeEvidence.observations ?? "не установлено"}.
              </p>
              {row.rangeEvidence.sources
                .filter((s) => safeUrl(s.url))
                .map((s) => (
                  <a
                    key={s.url}
                    href={s.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-2 block break-words text-brand-400"
                  >
                    {s.name}
                  </a>
                ))}
              {row.rangeEvidence.limitations.map((s, i) => (
                <p key={i} className="mt-2 text-xs text-ink-400">
                  {s}
                </p>
              ))}
            </section>
          )}
          {row && (
            <IndexPriceHistory
              row={row}
              currency={currency}
              generatedAt={report!.generatedAt}
            />
          )}
          <dl className="space-y-3">
            {details.map(([label, value]) => (
              <div
                key={label}
                className="grid gap-1 border-b border-ink-800/70 pb-3 sm:grid-cols-[170px_1fr]"
              >
                <dt className="text-ink-400">{label}</dt>
                <dd className="min-w-0 break-words text-ink-200">{value}</dd>
              </div>
            ))}
          </dl>
          {currency === "RUB" && row?.rubFx && (
            <p className="text-xs text-ink-400">
              Курс из сохранённого расчёта: {formatIndexPrice(row.rubFx.rate)}{" "}
              RUB за USD · {row.rubFx.date} · {row.rubFx.origin}
            </p>
          )}
          <div>
            <h3 className="mb-2 font-semibold">Источники расчёта</h3>
            {unique.length ? (
              unique.map((s) => (
                <p key={`${s.url}|${s.date}`} className="my-2 break-words">
                  <a
                    href={s.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-brand-400"
                  >
                    {s.name}
                  </a>{" "}
                  · {s.date ?? "Дата не установлена"}
                </p>
              ))
            ) : (
              <p className="text-ink-400">Достаточных ценовых оснований нет.</p>
            )}
          </div>
          <div>
            <h3 className="mb-2 font-semibold">Методология и ограничения</h3>
            <ul className="space-y-2 text-xs text-ink-400">
              {[
                ...(row?.analytical?.limitations ?? []),
                ...(row?.missing ?? []),
              ].map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ul>
          </div>
          {row && report && (
            <details>
              <summary className="cursor-pointer text-brand-400">
                Расширенная методология и проверки
              </summary>
              <div className="mt-4">
                <IndexValuationDetails metal={row} />
              </div>
            </details>
          )}
          <a href="#alfa-index" className="inline-block text-brand-400">
            Подробная аналитика ALFA INDEX
          </a>
        </div>
      </div>
    </div>,
    document.body,
  );
}
