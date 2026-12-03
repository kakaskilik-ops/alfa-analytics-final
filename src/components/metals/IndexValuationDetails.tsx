import Panel from "@/components/common/Panel";
import PriceChart from "@/components/charts/PriceChart";
import { METALS } from "@/data/metals";
import { ESTIMATE_LABELS } from "../../../shared/adaptiveIndex";
import type { AlfaIndexMetal } from "@/services/alfaIndex";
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
export default function IndexValuationDetails({
  metal,
}: {
  metal: AlfaIndexMetal;
}) {
  return (
    <div className="space-y-4">
      {metal && (
        <>
          {!!metal.producerEvidence?.length && (
            <Panel
              className="p-5 text-sm"
              data-testid="index-producer-evidence"
            >
              <h3 className="font-semibold">
                Дополнительные ценовые основания производителей
              </h3>
              <p className="mt-2 text-ink-400">
                Региональные предложения для вашего личного анализа. Они
                сохраняют собственную спецификацию и не усредняются с выбранным
                рядом ALFA INDEX. Предложение производителя не подтверждает
                точность мировой оценки.
              </p>
              {metal.producerEvidence.map((p) => (
                <div
                  key={p.profile}
                  className="mt-4 border-t border-ink-800 pt-3"
                >
                  <p>
                    {p.publisher === "hindustan-zinc-vedanta"
                      ? "Hindustan Zinc Limited"
                      : "BALCO / Vedanta Ltd."}{" "}
                    · {p.sourceAsOf} · {p.specification.region}
                  </p>
                  <p className="mt-1 font-semibold">
                    {fmt(p.originalValue, 0)} INR/т · справочно {fmt(p.usdKg)}{" "}
                    USD/кг
                  </p>
                  <p>
                    {p.specification.grade} · {p.specification.form} ·{" "}
                    {p.specification.taxStatus === "excluded"
                      ? "Без GST; прочие сборы не включены"
                      : "Налоговый режим не указан"}
                  </p>
                  <p className="mt-1 text-xs text-ink-400">
                    Курс INR/USD: {fmt(p.normalization.rate, 8)} за{" "}
                    {p.normalization.date}. Диапазон от–до источником не
                    опубликован. Возраст документа: {p.ageDays} дн.
                  </p>
                  <p className="mt-1 text-xs text-ink-400">
                    Это прайс-лист, не совершённая сделка. Условия скидок и
                    доставки — в первичном документе. Ничего не пересчитано в
                    другой регион или сорт.
                  </p>
                  <a
                    className="mt-2 inline-block text-brand-400"
                    href={p.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Прайс-лист производителя (PDF)
                  </a>
                  {" · "}
                  <a
                    className="text-brand-400"
                    href={p.licenseUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Условия некоммерческого использования и атрибуция
                  </a>
                </div>
              ))}
            </Panel>
          )}
          <Panel className="p-5 text-sm">
            <h2 className="mt-4 text-lg font-semibold">
              {names.get(metal.metalId)} · {fmt(metal.usdKg)} USD/
              {basis(metal.massBasis)}
            </h2>
            <p className="mt-2 text-ink-400">
              {metal.categoryLabel ?? kind(metal.kind)}. Расчёт:{" "}
              {metal.calculatedOn}. Основание:{" "}
              {metal.sourceAsOf ?? "недостаточно данных"}.
              {metal.sourceAsOf &&
                ` Возраст основания: ${Math.round(
                  (Date.parse(metal.calculatedOn) -
                    Date.parse(metal.sourceAsOf)) /
                    86400000,
                )} дней; дата расчёта не делает старое наблюдение сегодняшней сделкой.`}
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
          </Panel>
          {metal.productCost && (
            <Panel className="p-5 text-sm" data-testid="index-product-cost">
              <h3 className="font-semibold">
                Стоимость конкретного изделия — исключена из оценки оптового
                рынка
              </h3>
              <p className="mt-2">
                {fmt(metal.productCost.price)} USD/кг ·{" "}
                {metal.productCost.specification}. Дата основания:{" "}
                {metal.productCost.sourceAsOf}.
                {metal.productCost.taxStatus === "excluded"
                  ? " Без НДС."
                  : " НДС не установлен."}
              </p>
              <p className="mt-2 text-amber-300">
                Малая партия, форма изделия либо неустановленная марка не
                позволяют считать эту стоимость среднерыночной ценой металла.
                Исходный договор и прежние расчёты сохранены.
              </p>
              {metal.productCost.inputs.map((r) => (
                <p className="mt-2 text-xs" key={r.id}>
                  <a
                    href={r.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-brand-400"
                  >
                    Исходный договор · {r.date}
                  </a>
                  {r.conditionalFx && (
                    <>
                      {" "}
                      · Условный валютный пересчёт при неизменной цене в UAH.
                      Исторический USD-эквивалент: {fmt(r.historicalUsdKg)}.
                    </>
                  )}
                  {r.fx && (
                    <>
                      {" "}
                      Курс: {fmt(r.fx.rate, 6)} USD/{r.fx.from} за {r.fx.date}.
                    </>
                  )}
                </p>
              ))}
            </Panel>
          )}
          {metal.analytical && (
            <Panel className="p-5 text-sm">
              <div data-testid="index-adaptive-valuation">
                <h3 className="font-semibold">
                  {ESTIMATE_LABELS[metal.analytical.category]}
                </h3>
                <p className="mt-2">
                  Метод: {metal.analytical.method}. Наблюдений в выбранном
                  контуре: {metal.analytical.observationCount}; независимых
                  издателей: {metal.analytical.independentSources}.
                </p>
                <p className="mt-2 text-amber-300">
                  {metal.minimum === null
                    ? "Численный диапазон неопределённости не установлен. Это не означает нулевую ошибку."
                    : `Расчётный диапазон: ${fmt(metal.minimum)} — ${fmt(
                        metal.maximum,
                      )} USD/кг; гарантированная вероятность покрытия не заявляется.`}
                </p>
                <ul className="mt-3 list-disc space-y-2 pl-5">
                  {metal.analytical.limitations.map((s, i) => (
                    <li key={i}>{s}</li>
                  ))}
                </ul>
                <p className="mt-3 text-xs text-ink-400">
                  Веса издателей:{" "}
                  {metal.analytical.sourceWeights
                    .map((w) => `${w.publisher} — ${fmt(w.weight * 100, 2)}%`)
                    .join("; ")}
                  . При одном издателе вес 100% обозначает единственное ценовое
                  основание, а не 100% достоверность. Равные веса без калибровки
                  — нейтральное начало, не оценка качества.
                </p>
                <div className="mt-3 space-y-2">
                  {metal.analytical.inputs.map((r) => (
                    <p key={r.id} className="text-xs">
                      <a
                        href={r.sourceUrl}
                        className="text-brand-400"
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {r.sourceId} · {r.date}
                      </a>{" "}
                      — {fmt(r.price)} USD/кг; {r.specification}.{" "}
                      {r.taxStatus === "excluded"
                        ? "Без НДС."
                        : "НДС не установлен."}
                      {r.conditionalFx && (
                        <>
                          {" "}
                          Исторический USD-эквивалент: {fmt(r.historicalUsdKg)};
                          текущий пересчёт условен при неизменной цене в
                          исходной валюте.
                        </>
                      )}
                      {r.fx && (
                        <>
                          {" "}
                          Пересчёт по {fmt(r.fx.rate, 6)} USD/
                          {r.fx.from ?? "ед. валюты"}
                          на {r.fx.date}:{" "}
                          <a
                            className="text-brand-400"
                            href={r.fx.sourceUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            справочный курс
                          </a>
                          .
                        </>
                      )}
                    </p>
                  ))}
                </div>
                {metal.analytical.timeModel && (
                  <>
                    <p className="mt-4">
                      Горизонт: {metal.analytical.timeModel.horizon}{" "}
                      {metal.analytical.timeModel.frequency === "day"
                        ? "календарных дней"
                        : "месяцев"}
                      ; целевой период {metal.analytical.timeModel.targetDate}.{" "}
                      {metal.analytical.timeModel.frequency === "month"
                        ? "Прогноз средней цены месяца, не дневной спот."
                        : "Модельная текущая стоимость исходного справочного базиса."}
                    </p>
                    <p className="mt-2">
                      Настройка:{" "}
                      {metal.analytical.timeModel.validation.calibrationRows}{" "}
                      наблюдений, закончилась{" "}
                      {metal.analytical.timeModel.validation.calibrationEnd}.
                      Отдельная последующая проверка:{" "}
                      {metal.analytical.timeModel.validation.holdoutRows}{" "}
                      наблюдений с{" "}
                      {metal.analytical.timeModel.validation.holdoutStart}. Веса
                      и выбор алгоритма зафиксированы до этой проверки.
                    </p>
                    <p className="mt-2">
                      MAPE выбранной модели:{" "}
                      {fmt(
                        metal.analytical.timeModel.validation.holdoutMape,
                        3,
                      )}
                      %; перенос последней цены на том же горизонте:{" "}
                      {fmt(
                        metal.analytical.timeModel.validation.baselineMape,
                        3,
                      )}
                      %. Это ошибка относительно ряда источника, не Argus.
                    </p>
                    {metal.analytical.timeModel.validation.acceptanceRows >
                      0 && (
                      <p className="mt-2 text-xs text-ink-400">
                        Между настройкой и финальным контролем: отдельный допуск
                        на{" "}
                        {metal.analytical.timeModel.validation.acceptanceRows}{" "}
                        наблюдениях, до{" "}
                        {metal.analytical.timeModel.validation.acceptanceEnd}.
                        Предложен{" "}
                        {metal.analytical.timeModel.validation.proposedMethod};{" "}
                        {metal.analytical.timeModel.validation
                          .methodUpdateAccepted
                          ? "допуск пройден либо выбран базовый перенос"
                          : "улучшение не подтверждено, сохранён базовый перенос"}
                        . Последний контрольный отрезок не используется для
                        допуска метода.
                      </p>
                    )}
                    <p className="mt-2 text-xs text-ink-400">
                      На независимом проверочном отрезке эмпирический диапазон
                      покрыл{" "}
                      {fmt(
                        metal.analytical.timeModel.validation.intervalCoverage *
                          100,
                        1,
                      )}
                      % наблюдений. Это измеренное покрытие, а не обещанный
                      уровень доверия.
                    </p>
                    <p className="mt-2 text-amber-300">
                      {metal.analytical.timeModel.validation.betterThanBaseline
                        ? "На проверочном отрезке модель лучше простого переноса."
                        : "На проверочном отрезке улучшение относительно простого переноса не подтверждено."}{" "}
                      Публичная коммерческая валидация не пройдена.
                    </p>
                    <div className="mt-3 overflow-x-auto">
                      <table className="min-w-[450px] w-full text-xs">
                        <thead>
                          <tr>
                            <th className="p-2 text-left">Кандидат</th>
                            <th>Ошибка выбора (log MSE)</th>
                            <th>MAPE последующей проверки</th>
                          </tr>
                        </thead>
                        <tbody>
                          {metal.analytical.timeModel.validation.candidates.map(
                            (c) => (
                              <tr key={c.method}>
                                <td className="p-2">{c.method}</td>
                                <td>{fmt(c.selectionMse, 8)}</td>
                                <td>{fmt(c.holdoutMape, 3)}%</td>
                              </tr>
                            ),
                          )}
                        </tbody>
                      </table>
                    </div>
                    <p className="mt-2 text-xs text-ink-400">
                      Веса ансамбля по прошлым ошибкам:{" "}
                      {Object.entries(metal.analytical.timeModel.weights)
                        .map(([k, v]) => `${k} ${fmt(v * 100, 2)}%`)
                        .join("; ")}
                      . Выбран: {metal.analytical.timeModel.selectedMethod}.
                      Аргус и ваши исторические контрольные цифры при обучении
                      не используются.
                    </p>
                    <PriceChart
                      data={metal.analytical.timeModel.replay.map((p) => ({
                        date: Date.parse(p.date),
                        price: p.predicted,
                      }))}
                      period={
                        metal.analytical.timeModel.frequency === "month"
                          ? "1Y"
                          : "1M"
                      }
                      positive
                      animate={false}
                      valueFormatter={(n) => fmt(n)}
                    />
                    <details className="mt-3">
                      <summary className="text-brand-400">
                        Историческая проверка и первоисточники
                      </summary>
                      <div className="overflow-x-auto">
                        <table className="min-w-[500px] w-full text-xs">
                          <thead>
                            <tr>
                              <th>Дата</th>
                              <th>Обучение до</th>
                              <th>Наш расчёт</th>
                              <th>Факт источника</th>
                              <th>Источник</th>
                            </tr>
                          </thead>
                          <tbody>
                            {metal.analytical.timeModel.replay.map((p) => (
                              <tr key={p.date}>
                                <td className="p-2">{p.date}</td>
                                <td>{p.trainingEnd}</td>
                                <td>{fmt(p.predicted)}</td>
                                <td>{fmt(p.actual)}</td>
                                <td>
                                  <a
                                    href={p.sourceUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="text-brand-400"
                                  >
                                    Первоисточник
                                  </a>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </details>
                  </>
                )}
              </div>
            </Panel>
          )}
          {!metal.analytical && metal.research && (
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
            <h3 className="font-semibold">
              Методика и данные для уточнения оценки
            </h3>
            <p className="mt-2">
              {metal.material}. Исключаются: {metal.exclude}.
            </p>
            <p className="mt-2 text-ink-400">
              Строгий контур проверки: {metal.model.method}. Предварительный
              расчёт от этой проверки не зависит.{" "}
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
            {!!metal.factorStudies?.length && (
              <details className="mt-4">
                <summary className="text-brand-400">
                  Проверка влияния торговли, производства и запасов (
                  {metal.factorStudies.length})
                </summary>
                <div className="mt-3 space-y-3">
                  {metal.factorStudies.map((f) => (
                    <div
                      key={f.feature}
                      className="rounded border border-ink-800 p-3 text-xs"
                    >
                      <p className="break-words">{f.feature}</p>
                      <p className="mt-1">
                        Совмещённых месяцев: {f.alignedMonths}; лаг информации:{" "}
                        {f.lagMonths} месяца. Коэффициент:{" "}
                        {fmt(f.coefficient, 5)}. Скорректированный p-value:{" "}
                        {fmt(f.adjustedPValue, 4)}.
                      </p>
                      <p>
                        MAPE проверки: {fmt(f.holdoutMape, 3)}%; перенос цены:{" "}
                        {fmt(f.baselineMape, 3)}%.{" "}
                        {f.appliedToPrice
                          ? "Применён в модели."
                          : "Поправка в цену не внесена: предсказательное влияние не подтверждено для текущего расчёта."}
                      </p>
                      <a
                        href={String(f.sourceUrl)}
                        className="text-brand-400"
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Данные фактора
                      </a>
                    </div>
                  ))}
                </div>
              </details>
            )}
            {!!metal.contractEvidence.length && (
              <details className="mt-4">
                <summary className="text-brand-400">
                  Договорные входы и проверка сопоставимости (
                  {metal.contractEvidence.length})
                </summary>
                <p className="mt-2 text-xs text-ink-400">
                  Цены конкретных подписанных договоров. Исполнение,
                  сопоставимость партии, физическая премия и все коммерческие
                  условия не подтверждены. Пригодные записи могут служить
                  основанием предварительной оценки конкретной формы металла.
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
