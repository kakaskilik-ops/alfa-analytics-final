import { useEffect, useState } from "react";
import Panel from "@/components/common/Panel";
import { supabase } from "@/lib/supabase";

type Reference = {
  metal_id: string;
  observed_on: string;
  usd_per_kg: number;
  original_value: number;
  source_url: string;
  received_at: string;
  source_warning: string | null;
};
const fmt = (n: number) =>
  new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 4 }).format(n);
/** Parent is mounted exclusively for the owner. The underlying invoker view also enforces RLS. */
export default function DailyMarketReferences() {
  const [rows, setRows] = useState<Reference[]>([]),
    [error, setError] = useState(false);
  useEffect(() => {
    if (!supabase) return;
    supabase
      .from("market3_daily_references")
      .select(
        "metal_id,observed_on,usd_per_kg,original_value,source_url,received_at,source_warning",
      )
      .order("observed_on", { ascending: false })
      .limit(200)
      .then((r) => {
        setError(!!r.error);
        setRows(r.error || !Array.isArray(r.data) ? [] : (r.data as Reference[]));
      });
  }, []);
  return (
    <div data-testid="daily-market-references">
      <Panel className="mb-4 p-5 text-sm">
        <h3 className="font-semibold">Дневные ориентиры BCRP · Reuters</h3>
        <p className="mt-2 text-xs text-ink-400">
          Официальный справочный ряд Лондона. Тип контракта, марка и НДС не
          уточнены источником. Эти значения не входят в число проверенных
          коммерческих оценок ALFA PRICE INDEX и не изменяют котировки главной
          страницы. Диапазон от–до источником не опубликован.
        </p>
        {error && (
          <p role="status" className="mt-3 text-amber-300">
            Не удалось загрузить дневные ориентиры. Другие данные доступны
            независимо.
          </p>
        )}
        {!error && !rows.length && (
          <p className="mt-3 text-ink-400">
            Дневные наблюдения ещё не получены.
          </p>
        )}
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          {["copper", "zinc"].map((id) => {
            const r = rows.find((v) => v.metal_id === id);
            return (
              r && (
                <div key={id} className="rounded border border-ink-800 p-3">
                  <p>
                    {id === "copper" ? "Медь" : "Цинк"}:{" "}
                    <strong>{fmt(Number(r.usd_per_kg))} USD/кг</strong>
                  </p>
                  <p className="mt-1 text-xs text-ink-400">
                    Наблюдение {r.observed_on} · Лондон · НДС неизвестен
                  </p>
                  <p className="mt-1 text-xs">
                    Оригинал: {fmt(Number(r.original_value))} цента США/фунт.
                    Пересчёт: × 0,01 ÷ 0,45359237.
                  </p>
                  <p className="mt-1 text-xs text-ink-400">
                    Получено{" "}
                    {new Date(r.received_at).toLocaleString("ru-RU", {
                      timeZone: "Europe/Moscow",
                    })}{" "}
                    МСК. Дата получения не заменяет дату наблюдения.
                  </p>
                  <a
                    className="mt-2 inline-block text-xs text-brand-400"
                    href={r.source_url}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    BCRPData, исходный ряд (Reuters)
                  </a>
                </div>
              )
            );
          })}
        </div>
        {rows.some((r) => r.source_warning) && (
          <p className="mt-3 text-xs text-amber-300">
            API источника добавляет служебное PHP-уведомление после JSON.
            Проверенный JSON сохранён вместе с исходным ответом; уведомление
            отмечено в качестве данных. HTML источника не выполняется.
          </p>
        )}
        {!!rows.length && (
          <details className="mt-3">
            <summary className="text-brand-400">
              История дневных ориентиров ({rows.length})
            </summary>
            <div className="mt-2 overflow-x-auto">
              <table className="w-full min-w-[400px] text-xs">
                <thead>
                  <tr>
                    {["Дата", "Материал", "USD/кг", "Источник"].map((s) => (
                      <th className="p-2 text-left" key={s}>
                        {s}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr
                      key={r.metal_id + r.observed_on}
                      className="border-t border-ink-800"
                    >
                      <td className="p-2">{r.observed_on}</td>
                      <td>{r.metal_id === "copper" ? "Медь" : "Цинк"}</td>
                      <td>{fmt(Number(r.usd_per_kg))}</td>
                      <td>
                        <a
                          href={r.source_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-brand-400"
                        >
                          BCRP · Reuters
                        </a>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        )}
      </Panel>
    </div>
  );
}
