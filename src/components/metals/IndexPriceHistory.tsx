import { useEffect, useState } from "react";
import PriceChart from "@/components/charts/PriceChart";
import { supabase } from "@/lib/supabase";
import {
  formatIndexPrice,
  type AlfaIndexMetal,
  type IndexCurrency,
} from "@/services/alfaIndex";
import type { IndexHistory } from "../../../shared/marketEngine4";
export default function IndexPriceHistory({
  row,
  currency,
  generatedAt,
}: {
  row: AlfaIndexMetal;
  currency: IndexCurrency;
  generatedAt: string;
}) {
  const [history, setHistory] = useState<IndexHistory[]>([]),
    [state, setState] = useState("loading");
  useEffect(() => {
    const controller = new AbortController();
    setHistory([]);
    setState("loading");
    if (!supabase) {
      setState("error");
      return;
    }
    void (async () => {
      try {
        const r = await supabase!
          .from("alfa_index_history")
          .select(
            "metal_id,calculated_on,generated_at,series_key,kind,usd_kg,low_usd_kg,high_usd_kg,rub_kg,model_version",
          )
          .eq("metal_id", row.metalId)
          .eq("series_key", row.seriesKey)
          .gte(
            "calculated_on",
            new Date(Date.now() - 90 * 86400000).toISOString().slice(0, 10),
          )
          .order("generated_at", { ascending: false })
          .limit(1000)
          .abortSignal(controller.signal);
        if (controller.signal.aborted) return;
        if (r.error) throw Error("history");
        setHistory(
          (r.data ?? []).filter(
            (h) =>
              h.metal_id === row.metalId &&
              h.series_key === row.seriesKey &&
              Number.isFinite(Date.parse(h.generated_at)),
          ),
        );
        setState("ready");
      } catch {
        if (!controller.signal.aborted) setState("error");
      }
    })();
    return () => controller.abort();
  }, [row.metalId, row.seriesKey, generatedAt]);
  const rows = [
    ...new Map(history.map((h) => [h.generated_at, h])).values(),
  ].sort((a, b) => a.generated_at.localeCompare(b.generated_at));
  const points = rows.flatMap((h) => {
    const n = currency === "RUB" ? h.rub_kg : h.usd_kg;
    return typeof n === "number" && Number.isFinite(n) && n > 0
      ? [{ date: Date.parse(h.generated_at), price: n }]
      : [];
  });
  return (
    <section data-testid="index-detail-history">
      <h3 className="font-semibold">История собственных расчётов</h3>
      {state === "loading" ? (
        <p role="status" className="mt-3 text-ink-400">
          Загрузка истории…
        </p>
      ) : state === "error" ? (
        <p role="status" className="mt-3 text-amber-300">
          Историю не удалось загрузить. Последняя сохранённая цена показана
          выше.
        </p>
      ) : (
        <>
          <PriceChart
            data={points}
            period="3M"
            positive
            animate={false}
            height={220}
            valueFormatter={(n) =>
              `${formatIndexPrice(n, currency)} ${currency}`
            }
            axisFormatter={(n) =>
              new Date(n).toLocaleDateString("ru-RU", {
                day: "2-digit",
                month: "2-digit",
                timeZone: "Europe/Moscow",
              })
            }
          />
          <p className="text-xs text-ink-400">
            Сохранённых расчётов с ценой: {points.length}. Один ценовой профиль;
            версии модели указаны в истории. Пропущенные дни и цены не
            дорисовываются. RUB — сохранённый пересчёт каждого расчёта.
          </p>
          {!!rows.length && (
            <details className="mt-3">
              <summary className="cursor-pointer text-brand-400">
                История и версии модели
              </summary>
              <div className="mt-2 max-h-52 overflow-auto">
                <table className="w-full min-w-[440px] text-left text-xs">
                  <thead>
                    <tr>
                      {[
                        "Дата расчёта, МСК",
                        `Цена ${currency}/кг`,
                        "Версия",
                      ].map((s) => (
                        <th key={s} className="p-2">
                          {s}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {[...rows].reverse().map((h) => (
                      <tr
                        key={h.generated_at}
                        className="border-t border-ink-800"
                      >
                        <td className="p-2">
                          {new Date(h.generated_at).toLocaleString("ru-RU", {
                            timeZone: "Europe/Moscow",
                          })}
                        </td>
                        <td>
                          {formatIndexPrice(
                            currency === "RUB" ? h.rub_kg : h.usd_kg,
                            currency,
                          )}
                        </td>
                        <td>{h.model_version}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          )}
        </>
      )}
    </section>
  );
}
