import { useEffect, useState } from "react";
import {
  fetchMarketEngineReport,
  type MarketEngineReport,
} from "@/services/marketEngine";
export default function MarketEngineStatus() {
  const [report, setReport] = useState<MarketEngineReport | null>(null);
  useEffect(() => {
    let active = true;
    const load = () => {
      fetchMarketEngineReport()
        .then((r) => {
          if (active) setReport(r);
        })
        .catch(() => {});
    };
    load();
    const timer = setInterval(load, 300000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);
  if (!report) return null;
  const stale = Date.now() - Date.parse(report.generatedAt) > 3 * 3600000;
  return (
    <details
      className="rounded-xl border border-ink-700 bg-ink-950/50 p-3 text-xs text-ink-300"
      data-testid="market-engine-status"
    >
      <summary className="cursor-pointer text-brand-400">
        ALFA-MA-2 · расчётные оценки: {report.calculatedMetalCount}/13 ·{" "}
        {stale ? "обновление задерживается" : "фоновый анализ"}
      </summary>
      <p className="mt-2">
        Расчёт: {new Date(report.generatedAt).toLocaleString("ru-RU")} · бюджет
        данных: 0 ₽. Историческая точность относительно Argus не установлена.
      </p>
      <p className="mt-2">
        Статистика торговли, валюты, месячные средние и позиции фьючерсов
        используются как контекст. Неподтверждённые котировки не публикуются.
      </p>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        {report.metals.map((m) => (
          <div key={m.metalId} className="rounded border border-ink-800 p-2">
            <span className="font-semibold">{m.profile.symbol}</span> ·{" "}
            {m.assessments.length
              ? "Есть расчётная оценка"
              : "Недостаточно коммерческих свидетельств"}
            <p className="mt-1 text-ink-400">{m.profile.material}</p>
            <p className="text-ink-400">
              Месячных рядов: {m.context.monthly.length}; торговых показателей:{" "}
              {m.context.trade.length}; рыночных сигналов:{" "}
              {m.context.signals.length}.
            </p>
            {m.context.surveys?.slice(0, 1).map((s) => (
              <p key={s.id} className="mt-1 break-words text-ink-300">
                NBS: {new Intl.NumberFormat("ru-RU").format(s.originalCnyTon)}{" "}
                CNY/т · {s.grade} · {s.periodStart} — {s.periodEnd}. Средняя за
                период; цена без НДС не подтверждена.{" "}
                <a
                  href={s.sourceUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="text-brand-400"
                >
                  Источник ↗
                </a>
              </p>
            ))}
            {m.context.orderBooks?.slice(0, 4).map((b) => (
              <p key={b.id} className="mt-1 break-words text-ink-300">
                LME {b.product} · {b.grade} · погашение {b.promptDate} ·{" "}
                {b.venue}: Bid {b.bidUsdTon ?? "нет"} / Ask{" "}
                {b.askUsdTon ?? "нет"} USD/т. Фьючерс, задержка 15 мин;{" "}
                {new Date(b.observedAt).toLocaleString("ru-RU", {
                  timeZone: "UTC",
                })}{" "}
                UTC. Заявки, не сделки.{" "}
                <a
                  href={b.specificationUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="text-brand-400"
                >
                  Спецификация ↗
                </a>
              </p>
            ))}
          </div>
        ))}
      </div>
      {report.sourceHealth?.map((s) => (
        <p key={s.source_id} className="mt-2 text-ink-400">
          {s.source_id}:{" "}
          {s.error_code
            ? "источник недоступен; предыдущие данные сохранены"
            : s.last_success_at
              ? "последняя проверка успешна"
              : "ожидается первая проверка"}
        </p>
      ))}
    </details>
  );
}
