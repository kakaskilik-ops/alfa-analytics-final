import { useEffect, useState } from "react";
import Panel from "@/components/common/Panel";
import { useSiteRole } from "@/lib/siteRole";
import { supabase } from "@/lib/supabase";
import { METALS } from "@/data/metals";
import DailyMarketReferences from "./DailyMarketReferences";
import type { runMarketEngine3 } from "../../../shared/marketEngine3";
type Report = ReturnType<typeof runMarketEngine3>;
const fmt = (x: number | null | undefined, d = 2) =>
  typeof x === "number" && Number.isFinite(x)
    ? new Intl.NumberFormat("ru-RU", { maximumFractionDigits: d }).format(x)
    : "Нет достаточных данных";
const names = new Map(METALS.map((m) => [m.id, m.nameRu]));
export default function ExperimentalPriceIndex() {
  return useSiteRole() === "owner" ? <OwnerIndex /> : null;
}
function OwnerIndex() {
  const [report, setReport] = useState<Report | null>(null),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true),
    [selected, setSelected] = useState("copper");
  const load = () => {
    setLoading(true);
    setError("");
    if (!supabase) {
      setLoading(false);
      return;
    }
    supabase
      .from("market3_reports")
      .select("report")
      .order("generated_at", { ascending: false })
      .limit(1)
      .then((r) => {
        if (r.error) {
          setError(
            "Экспериментальный индекс временно недоступен. Остальные разделы работают независимо.",
          );
          setReport(null);
        } else {
          const data = r.data?.[0]?.report;
          if (
            data?.method === "ALFA-ME-3.0" &&
            data?.scope === "owner_experimental" &&
            Array.isArray(data.metals) &&
            data.metals.length === 13
          )
            setReport(data as Report);
          else setReport(null);
        }
        setLoading(false);
      });
  };
  useEffect(() => {
    load();
  }, []);
  const metal = report?.metals.find((m) => m.metalId === selected),
    history = metal?.history;
  return (
    <div data-testid="experimental-price-index" className="min-w-0">
      <Panel className="mb-4 p-5 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">
            ALFA PRICE INDEX · лаборатория владельца
          </h2>
          <button className="text-brand-400" onClick={load} disabled={loading}>
            Проверить последний расчёт
          </button>
        </div>
        <p className="mt-2 text-ink-400">
          Экспериментальные оценки 13 материалов. Они не изменяют котировки
          главной страницы. Диапазон входных наблюдений не означает
          гарантированный доверительный интервал.
        </p>
        {loading && <p className="mt-3">Загрузка результатов…</p>}
        {error && (
          <p role="status" className="mt-3 text-amber-300">
            {error}
          </p>
        )}
        {!loading && !error && !report && (
          <p role="status" className="mt-3 text-ink-400">
            Первый серверный расчёт ещё не сохранён. Цены не подставляются из
            исторических ориентиров.
          </p>
        )}
        {report && (
          <>
            <p className="my-3 text-xs text-ink-400">
              {report.method} ·{" "}
              {new Date(report.generatedAt).toLocaleString("ru-RU", {
                timeZone: "Europe/Moscow",
              })}{" "}
              МСК. Экспериментальные оценки: {report.experimentalMetals}/13.
              Независимо проверенные: {report.validatedMetals}/13. Бюджет
              данных: 0.
            </p>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[850px] text-xs">
                <thead>
                  <tr>
                    {[
                      "Материал",
                      "Оценка, USD/кг без НДС",
                      "Диапазон",
                      "Независимые входы",
                      "Метод",
                      "Отклонение от Argus",
                    ].map((s) => (
                      <th key={s} className="p-2 text-left">
                        {s}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {report.metals.map((m) => {
                    const series = m.series.filter((s) => s.price !== null);
                    return (
                      <tr key={m.metalId} className="border-t border-ink-800">
                        <td className="p-2">
                          <button
                            className="text-brand-400"
                            onClick={() => setSelected(m.metalId)}
                          >
                            {names.get(m.metalId)} ({m.symbol})
                          </button>
                        </td>
                        <td>
                          {m.experimentalPrice === null
                            ? "Недостаточно коммерческих свидетельств"
                            : fmt(m.experimentalPrice)}
                        </td>
                        <td>
                          {series.length === 1
                            ? fmt(series[0].minimum) +
                              " — " +
                              fmt(series[0].maximum)
                            : "Не рассчитывается"}
                        </td>
                        <td>
                          {series.length === 1
                            ? series[0].independentObservations
                            : 0}
                        </td>
                        <td>{m.method.method}</td>
                        <td>
                          {m.benchmark.deviationPct === null
                            ? "Сопоставимый эталон не подтверждён"
                            : fmt(m.benchmark.deviationPct) + "%"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <label className="my-4 block text-ink-300">
              Материал лаборатории{" "}
              <select
                aria-label="Материал лаборатории"
                className="ml-2 rounded border border-ink-700 bg-ink-950 p-2"
                value={selected}
                onChange={(e) => setSelected(e.target.value)}
              >
                {report.metals.map((m) => (
                  <option key={m.metalId} value={m.metalId}>
                    {names.get(m.metalId)}
                  </option>
                ))}
              </select>
            </label>
            {metal && (
              <div className="space-y-3 break-words">
                <p>
                  {metal.material}. Исключаются: {metal.exclude}.
                </p>
                <p className="text-ink-400">
                  Пригодных исходных коммерческих записей:{" "}
                  {metal.receivedCommercial}. Неизвестные налоги, единицы,
                  состав сплава, сроки и условия поставки не дополняются
                  предположениями. Рыночные наблюдения разных спецификаций
                  рассчитываются раздельно.
                </p>
                {metal.series.map((s) => (
                  <details key={s.key}>
                    <summary className="text-brand-400">
                      {s.spec.grade}, {s.spec.form}, {s.observedOn}:{" "}
                      {fmt(s.price)} USD/кг
                    </summary>
                    <p>
                      {s.reason}; независимых наблюдений:{" "}
                      {s.independentObservations}; метод: {s.estimator}.
                    </p>
                    {s.uncertainty && (
                      <p>
                        Ширина фактического диапазона входов:{" "}
                        {fmt(s.uncertainty.relativeWidth * 100)}%; эффективное
                        число наблюдений:{" "}
                        {fmt(s.uncertainty.effectiveObservations)}. Вероятность
                        покрытия диапазона не установлена.
                      </p>
                    )}
                    {s.inputs.map((i) => (
                      <p key={i.id}>
                        <a
                          href={i.url}
                          target="_blank"
                          rel="noreferrer"
                          className="text-brand-400"
                        >
                          {i.sourceId}, {i.observedOn}
                        </a>{" "}
                        · {fmt(i.value)} USD/кг · {i.kind}
                      </p>
                    ))}
                  </details>
                ))}
                <h3 className="font-semibold">
                  Историческое тестирование — отдельная задача
                </h3>
                <p className="text-xs text-ink-400">
                  Ниже проверяется месячный справочный ряд World Bank. Его
                  ошибка не является точностью коммерческой цены или точностью
                  относительно Argus. Использованы последовательно отложенные
                  месяцы; исторические версии публикаций недоступны, поэтому
                  тест не воспроизводит информацию каждого прошлого дня.
                </p>
                {history?.status === "tested_monthly_benchmark" ? (
                  <>
                    <p>
                      Проверено {history.holdoutMonths} месяцев. MAPE модели:{" "}
                      {fmt(history.mapePct)}%; перенос предыдущего месяца:{" "}
                      {fmt(history.naiveMapePct)}%. Улучшение MSE:{" "}
                      {fmt((history.skillVsNaive ?? 0) * 100)}%.
                    </p>
                    <p className="text-xs text-ink-400">
                      Формула изменения логарифма: Δlog(Pₜ) ={" "}
                      {fmt(history.coefficients?.intercept, 6)} +{" "}
                      {fmt(history.coefficients?.slope, 6)} × Δlog(Pₜ₋₁).
                      Причинная связь и точность коммерческой оценки не
                      установлены.
                    </p>
                    {history.coefficientTest && (
                      <p className="text-xs text-ink-400">
                        Newey–West, лаг 3 месяца: скорректированное p ≈{" "}
                        {fmt(history.coefficientTest.adjustedPValue, 6)}.
                        {history.coefficientTest.significantAtFamilyFivePercent
                          ? " Обнаружена статистическая ассоциация в месячном справочном ряду."
                          : " Статистическая ассоциация после поправки на 13 проверок не подтверждена."}{" "}
                        Нормальная аппроксимация; это не проверка относительно
                        Argus.
                      </p>
                    )}
                    <details>
                      <summary className="text-brand-400">
                        Все проверочные месяцы и первоисточники
                      </summary>
                      <div className="overflow-x-auto">
                        <table className="mt-2 min-w-[500px] text-xs">
                          <thead>
                            <tr>
                              <th>Месяц</th>
                              <th>Факт, USD/кг</th>
                              <th>Расчёт</th>
                              <th>Наивный прогноз</th>
                              <th>Обучение до</th>
                            </tr>
                          </thead>
                          <tbody>
                            {history.tests?.map((t) => (
                              <tr key={t.period}>
                                <td>
                                  <a
                                    href={t.sourceUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="text-brand-400"
                                  >
                                    {t.period}
                                  </a>
                                </td>
                                <td>{fmt(t.actual)}</td>
                                <td>{fmt(t.predicted)}</td>
                                <td>{fmt(t.naive)}</td>
                                <td>{t.trainingThrough}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </details>
                  </>
                ) : (
                  <p className="text-ink-400">
                    Для этого продукта нет достаточной сопоставимой месячной
                    истории: {history?.points ?? 0} наблюдений. Металл не
                    подменяется оксидом, концентратом или ферросплавом.
                  </p>
                )}
                <details>
                  <summary className="text-brand-400">
                    Проверка зависимостей от производства, запасов и торговли
                  </summary>
                  <p className="mt-2 text-xs text-ink-400">
                    Используются месячные изменения и лаг один месяц, отдельно
                    по каждому источнику и продукту. Минимум — 36 совпадающих
                    месяцев. Корреляция не доказывает причинность и не
                    применяется как поправка к сегодняшней цене.
                  </p>
                  {metal.relationships.length ? (
                    metal.relationships.map((r, i) => (
                      <p key={i} className="mt-2 text-xs">
                        {r.feature}: {r.alignedMonths} совпадающих месяцев;{" "}
                        {r.coefficient === null
                          ? "недостаточно данных для коэффициента"
                          : "исследовательский коэффициент " +
                            fmt(r.coefficient, 5)}
                        . Зависимость не подтверждена независимым коммерческим
                        тестом.
                      </p>
                    ))
                  ) : (
                    <p className="mt-2 text-ink-400">
                      Подходящих синхронных рядов пока нет.
                    </p>
                  )}
                </details>
              </div>
            )}
          </>
        )}
      </Panel>
      <DailyMarketReferences />
    </div>
  );
}
