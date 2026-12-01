import { useState, useEffect, useCallback } from "react";
import { supabase } from "@/lib/supabase";
import { useSiteRole } from "@/lib/siteRole";
import { formatDateTime } from "@/lib/format";
import { nextCronTime } from "../../../shared/schedule";
import { METALS } from "@/data/metals";
interface Job {
  job: string;
  lastAttempt: string | null;
  finishedAt: string | null;
  lastStatus: string | null;
  lastError: string | null;
  rowsWritten: number | null;
  nextEligible: string | null;
}
interface Snapshot {
  jobs: Job[];
  news: {
    id: string;
    name: string;
    status: string;
    lastSuccess: string | null;
  }[];
  coverage: { metalId: string; rows: number; lastObservation: string }[];
  benchmarks: number;
  schedules: { name: string; schedule: string; active: boolean }[];
  reports: { generatedAt: string; cadence: string; model: string }[];
  benchmarkComparisons?: {
    materialId: string;
    provider: string;
    currency: string;
    unit: string;
    samples: number;
    meanDifference: number;
    meanPercent: number;
    meanAbsolutePercent: number;
  }[];
}
const names: Record<string, string> = {
  "collect-fx": "Валюты",
  "collect-quotes": "Региональные котировки",
  "collect-reference-prices": "World Bank",
  "collect-news": "Новости",
  "collect-trade": "Торговая статистика",
  "collect-market-monitor": "Тендеры и сделки",
  "generate-market-report-daily": "Ежедневный ИИ-обзор",
  "generate-market-report-weekly": "Еженедельный ИИ-обзор",
};
const crons: Record<string, string> = {
  "collect-fx": "alfa-fx-hourly",
  "collect-quotes": "alfa-quotes-30m",
  "collect-reference-prices": "alfa-reference-daily",
  "collect-news": "alfa-news-30m",
  "collect-trade": "alfa-trade-hourly",
  "collect-market-monitor": "alfa-market-monitor-15m",
  "generate-market-report-daily": "alfa-ai-daily",
  "generate-market-report-weekly": "alfa-ai-weekly",
};
export default function SourceControl() {
  const role = useSiteRole();
  const [data, setData] = useState<Snapshot | null>(null),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  const call = useCallback(async (body: Record<string, unknown>) => {
    if (!supabase) throw Error("База не подключена.");
    const r = await supabase.functions.invoke("owner-operations", { body });
    if (r.error) throw Error("Сервис контроля временно недоступен.");
    return r.data;
  }, []);
  const load = useCallback(() => {
    setBusy(true);
    call({ action: "status" })
      .then((snapshot: Snapshot) => {
        if (
          !snapshot ||
          ![
            snapshot.jobs,
            snapshot.news,
            snapshot.coverage,
            snapshot.schedules,
            snapshot.reports,
          ].every(Array.isArray)
        )
          throw Error(
            "Сервис контроля вернул неполные данные. Попробуйте позже.",
          );
        setData(snapshot);
      })
      .catch((e) => setMessage(e.message))
      .finally(() => setBusy(false));
  }, [call]);
  useEffect(() => {
    if (role === "owner") load();
  }, [role, load]);
  if (role !== "owner") return null;
  const sync = async (job: string) => {
    setBusy(true);
    try {
      const r = await call({ action: "sync", job });
      setMessage(r.message);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Запуск не выполнен.");
    } finally {
      setBusy(false);
    }
  };
  const file = async (f: File | undefined) => {
    if (!f) return;
    setBusy(true);
    try {
      if (f.size > 65536) throw Error("Максимальный размер файла — 64 КБ.");
      const r = await call({
        action: "importBenchmarks",
        records: JSON.parse(await f.text()),
      });
      setMessage(r.message);
      load();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Импорт не выполнен.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <section
      aria-label="Контроль источников владельца"
      className="my-6 rounded-2xl border border-ink-800 bg-ink-900/70 p-5"
    >
      <div className="flex flex-wrap justify-between gap-3">
        <h2 className="text-lg font-semibold">Контроль источников</h2>
        <button
          onClick={load}
          disabled={busy}
          className="text-brand-400 disabled:opacity-40"
        >
          Обновить статус
        </button>
      </div>
      <p className="my-3 text-xs text-ink-400">
        Ручной запуск сохраняет серверные интервалы, лицензии и лимиты. Успех
        задания не означает наличие новой котировки: результат и число записей
        показаны отдельно.
      </p>
      {message && (
        <p role="status" className="my-3 text-sm text-ink-300">
          {message}
        </p>
      )}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[700px] text-left text-xs">
          <thead>
            <tr>
              <th>Задание</th>
              <th>Последняя попытка</th>
              <th>Результат / записей</th>
              <th>Следующий плановый запуск</th>
              <th>Действие</th>
            </tr>
          </thead>
          <tbody>
            {Object.entries(names).map(([id, label]) => {
              const job = data?.jobs.find((j) => j.job === id);
              const schedule = data?.schedules.find(
                (s) => s.name === crons[id] && s.active,
              );
              const next = schedule
                ? nextCronTime(
                    schedule.schedule,
                    Math.max(
                      Date.now(),
                      Date.parse(job?.nextEligible ?? "") || 0,
                    ),
                  )
                : null;
              return (
                <tr key={id} className="border-t border-ink-800">
                  <td className="py-3 pr-3">{label}</td>
                  <td>
                    {job?.lastAttempt
                      ? formatDateTime(Date.parse(job.lastAttempt))
                      : "Нет запусков"}
                  </td>
                  <td>
                    {job?.lastStatus ?? "Нет данных"} /{" "}
                    {job?.rowsWritten ?? "—"}
                    {job?.lastError && (
                      <span className="block text-amber-300">
                        {job.lastError}
                      </span>
                    )}
                  </td>
                  <td>{next ? formatDateTime(next) : "Не настроен"}</td>
                  <td>
                    <button
                      className="text-brand-400 disabled:opacity-40"
                      disabled={busy}
                      onClick={() => void sync(id)}
                    >
                      Запустить
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {data && (
        <div className="mt-4 text-xs text-ink-400">
          <p>
            Месячных наблюдений World Bank:{" "}
            {data.coverage.reduce((s, r) => s + r.rows, 0)}. Лицензированных
            эталонов: {data.benchmarks}. Без совпадающих дат и спецификаций
            погрешность не вычисляется.
          </p>
          {data.news.map((n) => (
            <p key={n.id}>
              {n.name}: {n.status} · последняя синхронизация{" "}
              {n.lastSuccess
                ? formatDateTime(Date.parse(n.lastSuccess))
                : "не подтверждена"}
            </p>
          ))}
          {data.reports.map((r) => (
            <p key={r.generatedAt}>
              {r.cadence === "weekly"
                ? "Еженедельный"
                : r.cadence === "daily"
                  ? "Ежедневный"
                  : "Архивный"}{" "}
              отчёт: {formatDateTime(Date.parse(r.generatedAt))} · {r.model}
            </p>
          ))}
          <div className="mt-3 flex flex-wrap gap-3">
            {data.coverage.map((row) => (
              <p key={row.metalId}>
                {METALS.find((m) => m.id === row.metalId)?.nameRu ??
                  row.metalId}
                : {row.rows} наблюдений, последний месяц {row.lastObservation} ·
                World Bank
              </p>
            ))}
          </div>
          <details className="mt-4">
            <summary className="cursor-pointer text-brand-400">
              Проверка отклонений от Argus — 13 материалов
            </summary>
            <p className="my-2">
              Только лицензированные эталоны одной даты, валюты, единицы и
              коммерческой спецификации. Для разных валют нужны подтверждённые
              курсы на дату; такие строки здесь не сравниваются автоматически.
            </p>
            {METALS.map((m) => {
              const rows =
                data.benchmarkComparisons?.filter(
                  (r) => r.materialId === m.id,
                ) ?? [];
              return (
                <p key={m.id} className="my-1">
                  {m.nameRu}:{" "}
                  {rows.length
                    ? rows
                        .map(
                          (r) =>
                            `${r.provider}, ${r.samples} пар; среднее отклонение ${r.meanDifference.toFixed(4)} ${r.currency}/${r.unit} (${r.meanPercent.toFixed(2)}%); средняя абсолютная ошибка ${r.meanAbsolutePercent.toFixed(2)}%`,
                        )
                        .join("; ")
                    : "Нет сопоставимых лицензированных эталонов — погрешность не установлена"}
                </p>
              );
            })}
          </details>
        </div>
      )}
      <details className="mt-5 border-t border-ink-800 pt-3 text-xs">
        <summary className="cursor-pointer text-brand-400">
          Приватные эталоны Argus / Fastmarkets / SMM
        </summary>
        <p className="my-3 text-ink-400">
          Импорт JSON до 100 строк, только при наличии права на хранение. Каждая
          строка: provider, metal_id, observed_on, price, currency, unit,
          region, grade, form, purity, mass_basis, tax_status, delivery_basis,
          country, license_reference, rights_attested: true. Эталоны не
          публикуются, не передаются Groq и не меняют рыночные цены.
        </p>
        <input
          aria-label="Импорт лицензированных эталонов"
          type="file"
          accept=".json,application/json"
          disabled={busy}
          onChange={(e) => void file(e.target.files?.[0])}
        />
      </details>
    </section>
  );
}
