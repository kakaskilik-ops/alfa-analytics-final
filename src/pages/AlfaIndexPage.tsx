import { useCallback, useEffect, useRef, useState } from "react";
import PageHeader from "@/components/layout/PageHeader";
import Panel from "@/components/common/Panel";
import PriceChart from "@/components/charts/PriceChart";
import { useSiteRole } from "@/lib/siteRole";
import { supabase } from "@/lib/supabase";
import { METALS } from "@/data/metals";
import type {
  runMarketEngine4,
  IndexHistory,
} from "../../shared/marketEngine4";
type Report = ReturnType<typeof runMarketEngine4>;
const names = new Map(METALS.map((m) => [m.id, m.nameRu]));
const fmt = (v: number | null | undefined, d = 4) =>
  typeof v === "number" && Number.isFinite(v)
    ? new Intl.NumberFormat("ru-RU", { maximumFractionDigits: d }).format(v)
    : "Нет расчёта";
const kind = (s: string) =>
  s === "reference_forecast"
    ? "Прогноз справочного ряда · эксперимент"
    : s === "commercial_assessment"
      ? "Коммерческая оценка · проверка не завершена"
      : "Недостаточно данных";
const basis = (s: string) =>
  s === "contained_mo"
    ? "кг содержащегося Mo"
    : s === "contained_w"
      ? "кг содержащегося W"
      : "кг продукта";
export default function AlfaIndexPage() {
  const owner = useSiteRole() === "owner";
  return (
    <>
      <PageHeader
        title="ALFA INDEX"
        description="Собственные рыночные оценки"
      />
      {owner ? (
        <OwnerIndex />
      ) : (
        <Panel className="p-5 text-sm">
          <p>
            Проверенные собственные коммерческие оценки ещё не опубликованы.
          </p>
          <p className="mt-2 text-ink-400">
            Предварительные расчёты доступны владельцу. Публикация требует
            проверки точности и прав на исходные данные.
          </p>
        </Panel>
      )}
    </>
  );
}
function OwnerIndex() {
  const requestId = useRef(0);
  const [report, setReport] = useState<Report | null>(null),
    [history, setHistory] = useState<IndexHistory[]>([]),
    [selected, setSelected] = useState("copper"),
    [state, setState] = useState("loading"),
    [error, setError] = useState("");
  const load = useCallback(() => {
    const request = ++requestId.current;
    setState("loading");
    setError("");
    if (!supabase) {
      setState("unconfigured");
      return;
    }
    Promise.all([
      supabase
        .from("alfa_index_reports")
        .select("report")
        .order("generated_at", { ascending: false })
        .limit(1),
      supabase
        .from("alfa_index_history")
        .select(
          "metal_id,calculated_on,generated_at,series_key,kind,usd_kg,low_usd_kg,high_usd_kg,rub_kg,model_version",
        )
        .eq("metal_id", selected)
        .gte(
          "calculated_on",
          new Date(Date.now() - 90 * 86400000).toISOString().slice(0, 10),
        )
        .order("generated_at", { ascending: false })
        .limit(300),
    ]).then(([r, h]) => {
      if (request !== requestId.current) return;
      if (r.error) {
        setError("Сохранённый расчёт пока недоступен. Повторите загрузку.");
        setState("error");
        return;
      }
      const data = r.data?.[0]?.report;
      setReport(
        data?.method === "ALFA-ME-4.0" &&
          data?.scope === "owner_experimental" &&
          Array.isArray(data.metals) &&
          data.metals.length === 13
          ? (data as Report)
          : null,
      );
      setHistory(Array.isArray(h.data) ? (h.data as IndexHistory[]) : []);
      if (h.error)
        setError(
          "Историю расчётов не удалось загрузить. Последний результат доступен отдельно.",
        );
      setState("ready");
    });
  }, [selected]);
  useEffect(() => {
    load();
    const t = setInterval(load, 300000);
    return () => clearInterval(t);
  }, [load]);
  const metal = report?.metals.find((m) => m.metalId === selected),
    dedup = new Map<string, IndexHistory>();
  for (const h of history.filter(
    (h) =>
      h.metal_id === selected &&
      h.series_key === metal?.seriesKey &&
      h.model_version === report?.revision,
  ))
    if (!dedup.has(h.calculated_on)) dedup.set(h.calculated_on, h);
  const points = [...dedup.values()]
    .filter((h) => h.usd_kg !== null)
    .sort((a, b) => a.calculated_on.localeCompare(b.calculated_on))
    .map((h) => ({
      date: Date.parse(h.calculated_on),
      price: Number(h.usd_kg),
    }));
  return (
    <div data-testid="alfa-index-owner" className="min-w-0 space-y-4">
      <Panel className="p-5 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-semibold">
            Лаборатория владельца · предварительные расчёты
          </h2>
          <button
            className="text-brand-400 disabled:opacity-40"
            disabled={state === "loading"}
            onClick={load}
          >
            Проверить последний расчёт
          </button>
        </div>
        <p className="mt-2 text-ink-400">
          Здесь показаны результаты собственных моделей. Экспериментальные
          прогнозы справочных рядов не подтверждают стоимость физического
          металла и не изменяют котировки главной страницы.
        </p>
        {state === "loading" && <p className="mt-3">Загрузка…</p>}
        {!!error && (
          <p role="status" className="mt-3 text-amber-300">
            {error}
          </p>
        )}
        {state === "ready" && !report && (
          <p className="mt-3">
            Первый серверный расчёт ещё не получен. Значения не подставляются из
            исходных котировок.
          </p>
        )}
        {state === "unconfigured" && (
          <p className="mt-3">Подключение данных не настроено.</p>
        )}
        {report && (
          <>
            <p className="my-3">
              Рассчитано предварительно:{" "}
              <strong>{report.experimentalMetals}/13</strong>. Коммерческих
              предварительных: {report.commercialExperimentalMetals}/13.
              Подтверждённых коммерческих:{" "}
              <strong>{report.validatedMetals}/13</strong>.
            </p>
            <p className="text-xs text-ink-400">
              {report.method} ·{" "}
              {new Date(report.generatedAt).toLocaleString("ru-RU", {
                timeZone: "Europe/Moscow",
              })}{" "}
              МСК. Целевая точность 1–5% относительно Argus пока не
              подтверждена.
            </p>
            <div className="mt-4 overflow-x-auto">
              <table
                data-testid="alfa-index-table"
                className="w-full min-w-[1150px] text-xs"
              >
                <thead>
                  <tr>
                    {[
                      "Материал",
                      "Собственная оценка, USD/кг",
                      "Расчётный диапазон",
                      "RUB/кг",
                      "Статус",
                      "Независимых источников",
                      "Налоги и база",
                      "Дата исходного ряда",
                    ].map((s) => (
                      <th className="p-2 text-left" key={s}>
                        {s}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {report.metals.map((m) => (
                    <tr key={m.metalId} className="border-t border-ink-800">
                      <td className="p-2">
                        <button
                          className="text-brand-400"
                          onClick={() => setSelected(m.metalId)}
                        >
                          {names.get(m.metalId)} ({m.symbol})
                        </button>
                      </td>
                      <td>{fmt(m.usdKg)}</td>
                      <td>
                        {m.minimum !== null
                          ? fmt(m.minimum) + " — " + fmt(m.maximum)
                          : "Нет расчёта"}
                      </td>
                      <td>{fmt(m.rubKg, 2)}</td>
                      <td className="max-w-[200px] p-2 text-ink-300">
                        {kind(m.kind)}
                      </td>
                      <td>{m.independentSources}</td>
                      <td>
                        {m.taxStatus === "excluded"
                          ? "Без НДС"
                          : m.taxStatus === "not_applicable"
                            ? "НДС не применяется"
                            : "НДС не подтверждён"}{" "}
                        · {basis(m.massBasis)}
                      </td>
                      <td>{m.sourceAsOf ?? "Нет данных"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Panel>
      {metal && (
        <>
          <Panel className="p-5 text-sm">
            <label>
              Материал ALFA INDEX{" "}
              <select
                aria-label="Материал ALFA INDEX"
                className="ml-2 rounded border border-ink-700 bg-ink-950 p-2"
                value={selected}
                onChange={(e) => setSelected(e.target.value)}
              >
                {report!.metals.map((m) => (
                  <option key={m.metalId} value={m.metalId}>
                    {names.get(m.metalId)}
                  </option>
                ))}
              </select>
            </label>
            <h2 className="mt-4 text-lg font-semibold">
              {names.get(metal.metalId)} · {fmt(metal.usdKg)} USD/
              {basis(metal.massBasis)}
            </h2>
            <p className="mt-2 text-ink-400">
              {kind(metal.kind)}. Расчёт: {metal.calculatedOn}. Основание:{" "}
              {metal.sourceAsOf ?? "недостаточно данных"}.
            </p>
            <p className="mt-2">
              {typeof metal.specification === "string"
                ? metal.specification
                : [
                    metal.specification.grade,
                    metal.specification.form,
                    metal.specification.region,
                    metal.specification.country,
                    metal.specification.delivery,
                    metal.specification.paymentTerms,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
            </p>
            {metal.rubFx && (
              <p className="mt-2 text-xs text-ink-400">
                RUB — справочный пересчёт по {fmt(metal.rubFx.rate)} RUB/USD за{" "}
                {metal.rubFx.date}.{" "}
                <a
                  className="text-brand-400"
                  href={metal.rubFx.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {metal.rubFx.origin}
                </a>
                . Курс не меняет долларовую модель.
              </p>
            )}
            <div className="mt-4 grid gap-3 sm:grid-cols-3">
              {metal.changes.map((c) => (
                <div key={c.days} className="rounded border border-ink-800 p-3">
                  <p>
                    За{" "}
                    {c.days === 1
                      ? "сутки"
                      : c.days === 7
                        ? "неделю"
                        : "30 дней"}
                  </p>
                  <p>
                    {c.percent === null
                      ? "Нет сопоставимого сохранённого расчёта"
                      : fmt(c.percent, 2) +
                        "% (" +
                        fmt(c.absolute) +
                        " USD/кг)"}
                  </p>
                  <p className="text-xs text-ink-400">
                    Сравнение с {c.comparedOn}
                  </p>
                </div>
              ))}
            </div>
            <h3 className="mt-5 font-semibold">
              История сохранённых собственных расчётов
            </h3>
            <PriceChart
              data={points}
              period="3M"
              positive
              animate={false}
              valueFormatter={(n) => fmt(n)}
            />
            <p className="text-xs text-ink-400">
              Сохранённых дат с оценкой: {points.length}. Дни не заполняются
              предыдущими значениями. История разных спецификаций и версий
              модели не смешивается.
            </p>
          </Panel>
          {metal.research && (
            <Panel className="p-5 text-sm">
              <div data-testid="index-research-validation">
                <h3 className="font-semibold">
                  Исследовательская модель · прогноз следующего наблюдения BCRP
                </h3>
                <p className="mt-2 text-amber-300">
                  Это прогноз справочного ряда, а не коммерческая цена на дату
                  расчёта. Дата следующего опубликованного наблюдения
                  неизвестна. Диапазон основан на прошлых ошибках, его
                  вероятность покрытия не подтверждена.
                </p>
                <p className="mt-3">
                  Модель отдельно обучена на{" "}
                  {metal.research.validation.trainingRows} начальных
                  наблюдениях. Ещё 15 использованы для настройки весов;
                  последние 15 — последующая проверка.
                </p>
                <p className="mt-2">
                  Ошибка MAPE на последующих наблюдениях:{" "}
                  {fmt(metal.research.validation.holdoutMape, 3)}%. Простой
                  перенос предыдущей цены:{" "}
                  {fmt(metal.research.validation.naiveMape, 3)}%. Это сравнение
                  с BCRP, не с Argus.
                </p>
                <p className="mt-2 text-amber-300">
                  {metal.research.validation.betterThanNaive
                    ? "На проверочном отрезке модель лучше простого переноса."
                    : "На проверочном отрезке модель хуже простого переноса: кандидат не допускается к публичному коммерческому индексу."}{" "}
                  {metal.research.validation.drift ===
                  "holdout_error_exceeds_calibration"
                    ? "Ошибка проверки выросла относительно настройки. Это диагностический сигнал, не доказательство статистического сдвига."
                    : ""}
                </p>
                <p className="mt-2 text-xs text-ink-400">
                  Вес AR(1): {fmt(metal.research.model.weights.ar * 100, 2)}%;
                  перенос последней точки:{" "}
                  {fmt(metal.research.model.weights.naive * 100, 2)}%. Веса
                  вычислены по ошибкам до проверочного отрезка; ручных поправок
                  под Argus нет.
                </p>
                <p className="mt-2">
                  Последнее изменение исходного ряда:{" "}
                  {fmt(
                    Math.expm1(metal.research.factors[0].lastLogReturn) * 100,
                    3,
                  )}
                  %. Изменение в собственном прогнозе относительно последней
                  точки:{" "}
                  {fmt(
                    Math.expm1(metal.research.factors[0].forecastLogReturn) *
                      100,
                    3,
                  )}
                  %. Это вклад исторической динамики в модель, а не утверждение
                  о причинах рыночных событий.
                </p>
                <h4 className="mt-4 font-semibold">
                  Историческая проверка собственных прогнозов
                </h4>
                <PriceChart
                  data={metal.research.replay.map((p) => ({
                    date: Date.parse(p.date),
                    price: p.predicted,
                  }))}
                  period="1M"
                  positive
                  animate={false}
                  valueFormatter={(n) => fmt(n)}
                />
                <p className="text-xs text-ink-400">
                  Пересчёт по текущей ревизии истории. Это проверочные прогнозы,
                  а не архив ежедневных production-расчётов.
                </p>
                <details className="mt-3">
                  <summary className="text-brand-400">
                    Проверочные значения и первоисточники
                  </summary>
                  <div className="overflow-x-auto">
                    <table className="mt-2 w-full min-w-[500px] text-xs">
                      <thead>
                        <tr>
                          {[
                            "Наблюдение",
                            "Обучение до",
                            "Наш прогноз",
                            "Факт BCRP",
                            "Источник",
                          ].map((s) => (
                            <th className="p-2 text-left" key={s}>
                              {s}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {metal.research.replay.map((r) => (
                          <tr key={r.date}>
                            <td className="p-2">{r.date}</td>
                            <td>{r.trainingEnd}</td>
                            <td>{fmt(r.predicted)}</td>
                            <td>{fmt(r.actual)}</td>
                            <td>
                              <a
                                href={r.sourceUrl}
                                className="text-brand-400"
                                target="_blank"
                                rel="noopener noreferrer"
                              >
                                BCRP / Reuters
                              </a>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>
              </div>
            </Panel>
          )}
          <Panel className="p-5 text-sm">
            <h3 className="font-semibold">Методика и недостающие данные</h3>
            <p className="mt-2">
              {metal.material}. Исключаются: {metal.exclude}.
            </p>
            <p className="mt-2 text-ink-400">
              Коммерческий контур: {metal.model.method}.{" "}
              {metal.model.sourceReliability.weights
                ? "Есть калибровка весов по независимым физическим сделкам."
                : "Адаптивные веса источников не обучены: нет достаточной независимой истории сопоставимых физических сделок."}
            </p>
            <ul className="mt-3 list-disc space-y-2 pl-5">
              {metal.missing.map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ul>
            <p className="mt-3 text-ink-400">
              Производство, запасы и торговля используются как контекст.
              Непроверенные зависимости не превращаются в коэффициенты цены.
              Объяснение математического прогноза не доказывает причины движения
              рынка.
            </p>
            {!!metal.contractEvidence.length && (
              <details className="mt-4">
                <summary className="text-brand-400">
                  Договорные входы и проверка сопоставимости (
                  {metal.contractEvidence.length})
                </summary>
                <p className="mt-2 text-xs text-ink-400">
                  Цены конкретных подписанных договоров. Исполнение,
                  сопоставимость партии, физическая премия и все коммерческие
                  условия не подтверждены. Они не заменяют собственную рыночную
                  оценку.
                </p>
                <div className="mt-2 overflow-x-auto">
                  <table className="w-full min-w-[700px] text-xs">
                    <thead>
                      <tr>
                        {[
                          "Дата договора",
                          "Описание",
                          "Масса договора",
                          "Цена без НДС",
                          "Пересчёт USD/кг",
                          "Первоисточник",
                        ].map((s) => (
                          <th className="p-2 text-left" key={s}>
                            {s}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {metal.contractEvidence.map((c) => (
                        <tr key={c.record_key}>
                          <td className="p-2">{c.period_start}</td>
                          <td>{c.record.specification.description}</td>
                          <td>{fmt(c.record.quantityKg)} кг</td>
                          <td>
                            {fmt(c.value)} {c.unit}
                          </td>
                          <td>
                            {fmt(c.record.normalization.usdPerKg)}
                            {c.record.normalization.fx && (
                              <span className="block text-ink-400">
                                Курс за {c.record.normalization.fx.date}
                              </span>
                            )}
                          </td>
                          <td>
                            <a
                              href={c.source_url}
                              className="text-brand-400"
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              Полный договор Prozorro
                            </a>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            )}
            <p className="mt-2">
              Сопоставимых проверенных эталонов Argus: {metal.benchmark.matched}
              . Отклонение:{" "}
              {metal.benchmark.deviationPct === null
                ? "не установлено"
                : fmt(metal.benchmark.deviationPct, 2) + "%"}
              . Одна сверка не подтверждает историческую точность.
            </p>
          </Panel>
        </>
      )}
    </div>
  );
}
