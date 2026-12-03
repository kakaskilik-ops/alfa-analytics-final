import { useCallback, useEffect, useRef, useState } from "react";
import PageHeader from "@/components/layout/PageHeader";
import Panel from "@/components/common/Panel";
import AlfaIndexMetalDialog from "@/components/metals/AlfaIndexMetalDialog";
import type { Metal } from "@/types/market";
import { useSiteRole } from "@/lib/siteRole";
import { supabase } from "@/lib/supabase";
import { METALS } from "@/data/metals";
import MarketEngineStatus from "@/components/market/MarketEngineStatus";
import IndexBenchmarkValidation from "@/components/market/IndexBenchmarkValidation";
import { downloadPrivateFile } from "@/lib/privateDownload";
import { indexWorkbookSheets, writeWorkbook } from "../../shared/indexWorkbook";
import type { IndexValidation } from "../../shared/indexValidation";
import { useLatestIndexReport } from "@/hooks/useLatestIndexReport";
const names = new Map(METALS.map((m) => [m.id, m.nameRu]));
const fmt = (v: number | null | undefined, d = 4) =>
  typeof v === "number" && Number.isFinite(v)
    ? new Intl.NumberFormat("ru-RU", { maximumFractionDigits: d }).format(v)
    : "Нет данных";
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
type IndexAutomation = {
  checkedAt: string;
  state: {
    enabled: boolean;
    minIntervalSeconds: number;
    lastStartedAt: string | null;
    nextAllowedAt: string | null;
    leaseUntil: string | null;
  } | null;
  runs: {
    started_at: string;
    finished_at: string | null;
    status: string;
    rows_written: number;
    error_code: string | null;
  }[];
  latestReport: {
    savedAt: string;
    calculatedAt: string;
    revision: string;
    calculatedMetals: number;
  } | null;
};
const localTime = (s?: string | null) =>
  s && Number.isFinite(Date.parse(s))
    ? new Date(s).toLocaleString("ru-RU", { timeZone: "Europe/Moscow" }) +
      " МСК"
    : "Нет данных";
function OwnerIndex() {
  const {
    report,
    status: reportStatus,
    error: reportError,
    reload: reloadReport,
  } = useLatestIndexReport();
  const requestId = useRef(0);
  const [validation, setValidation] = useState<IndexValidation | null>(null);
  const [automation, setAutomation] = useState<IndexAutomation | null>(null),
    [selected, setSelected] = useState<Metal | null>(null),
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
    supabase.functions
      .invoke("owner-operations", { body: { action: "indexStatus" } })
      .then((a) => {
        if (request !== requestId.current) return;
        setAutomation(
          !a.error && a.data && Array.isArray(a.data.runs)
            ? (a.data as IndexAutomation)
            : null,
        );
        setState("ready");
      })
      .catch(() => {
        if (request === requestId.current) {
          setError("Журнал расчётов временно недоступен.");
          setState("error");
        }
      });
  }, []);
  useEffect(() => {
    load();
    const t = setInterval(load, 300000);
    return () => clearInterval(t);
  }, [load, report?.generatedAt]);
  return (
    <div data-testid="alfa-index-owner" className="min-w-0 space-y-4">
      <Panel className="p-5 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-semibold">
            Лаборатория владельца · предварительные расчёты
          </h2>
          {report && (
            <button
              className="text-brand-400"
              onClick={() =>
                downloadPrivateFile(
                  writeWorkbook(
                    indexWorkbookSheets(
                      report,
                      Object.fromEntries(names),
                      validation,
                    ),
                  ).buffer as ArrayBuffer,
                  `ALFA_INDEX_${report.observedOn}.xlsx`,
                  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                )
              }
            >
              Скачать Excel · 13 металлов
            </button>
          )}
          <button
            className="text-brand-400 disabled:opacity-40"
            disabled={state === "loading"}
            onClick={() => {
              void reloadReport();
              load();
            }}
          >
            Проверить последний расчёт
          </button>
        </div>
        <p className="mt-2 text-ink-400">
          Собственные расчёты на основе ценовых наблюдений. Для предварительной
          оценки не требуются три физические сделки. Спецификации и налоговый
          базис сохраняются; предварительные результаты доступны только вам.
          Региональные ориентиры и стоимость конкретных изделий разделены.
          Подтверждённая средняя цена мирового рынка пока не установлена.
        </p>
        {state === "loading" && <p className="mt-3">Загрузка…</p>}
        {!!(error || reportError) && (
          <p role="status" className="mt-3 text-amber-300">
            {error || reportError}
          </p>
        )}
        {state === "ready" && reportStatus === "ready" && !report && (
          <p className="mt-3">
            Первый серверный расчёт ещё не получен. Значения не подставляются из
            исходных котировок.
          </p>
        )}
        {state === "unconfigured" && (
          <p className="mt-3">Подключение данных не настроено.</p>
        )}
        <IndexBenchmarkValidation onValidation={setValidation} />
        {report && (
          <>
            <p className="my-3">
              Рассчитано предварительно:{" "}
              <strong>{report.experimentalMetals}/13</strong>. Расчётных
              аналитических: {report.analyticalMetals ?? 0}/13. С повышенной
              неопределённостью: {report.preliminaryMetals ?? 0}/13.
              Подтверждённых коммерческих:{" "}
              <strong>{report.validatedMetals}/13</strong>.
            </p>
            <p className="text-xs text-ink-400">
              {report.method} ·{" "}
              {new Date(report.generatedAt).toLocaleString("ru-RU", {
                timeZone: "Europe/Moscow",
              })}{" "}
              МСК. Целевая точность 3–5% относительно Argus пока не
              подтверждена.
            </p>
            <div className="mt-4 overflow-x-auto">
              <table
                data-testid="alfa-index-table"
                className="w-full min-w-[850px] text-xs"
              >
                <thead>
                  <tr>
                    {[
                      "Металл",
                      "Цена USD/кг",
                      "Расчётный диапазон",
                      "Цена RUB/кг",
                      "Количество независимых источников",
                      "Дата исходных данных",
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
                          onClick={() =>
                            setSelected(
                              METALS.find((row) => row.id === m.metalId) ??
                                null,
                            )
                          }
                        >
                          {names.get(m.metalId)} ({m.symbol})
                        </button>
                      </td>
                      <td>{fmt(m.usdKg)}</td>
                      <td>
                        {m.minimum !== null
                          ? fmt(m.minimum) + " — " + fmt(m.maximum)
                          : m.usdKg !== null
                            ? "Границы не определены"
                            : "Нет данных"}
                      </td>
                      <td>{fmt(m.rubKg, 2)}</td>
                      <td className="p-2">{m.independentSources}</td>
                      <td className="p-2">{m.sourceAsOf ?? "Нет данных"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Panel>
      <Panel className="p-5 text-sm" data-testid="index-automation-status">
        <h3 className="font-semibold">Автоматический расчёт</h3>
        <p className="mt-2 text-ink-400">
          План: ежедневно в 21:50 МСК. Фактический результат проверяется по
          журналу расчётов.
        </p>
        {automation ? (
          <>
            <p className="mt-2">
              Задание: {automation.state?.enabled ? "включено" : "выключено"}.
              Последний успешный расчёт:{" "}
              {localTime(
                automation.runs.find((r) => r.status === "success")
                  ?.finished_at,
              )}
              .
            </p>
            <p className="mt-2">
              Последний запрос:{" "}
              {automation.runs[0]
                ? ({
                    success: "успешно",
                    partial: "частично",
                    started: "выполняется",
                    skipped: "пропущен",
                    error: "ошибка",
                  }[automation.runs[0].status] ?? automation.runs[0].status)
                : "не зафиксирован"}{" "}
              · {localTime(automation.runs[0]?.started_at)}.
            </p>
            {automation.runs[0]?.status === "skipped" && (
              <p className="mt-2 text-amber-300">
                Расчёт не выполнялся: действует интервал, задание выключено либо
                уже выполняется. Следующий разрешённый запуск:{" "}
                {localTime(automation.state?.nextAllowedAt)}. Пропущенный запрос
                не считается успешным пересчётом.
              </p>
            )}
            <p className="mt-2 text-xs text-ink-400">
              Последний отчёт сохранён:{" "}
              {localTime(automation.latestReport?.savedAt)}. Отдельное
              сохранение отчёта при выпуске не подтверждает плановый запуск этой
              версии.
            </p>
          </>
        ) : (
          <p className="mt-2 text-ink-400">
            Статус журнала временно недоступен. Сохранённые результаты показаны
            отдельно.
          </p>
        )}
      </Panel>
      <MarketEngineStatus />
      {selected && report && (
        <AlfaIndexMetalDialog
          metal={selected}
          report={report}
          currency="USD"
          error={reportError}
          onClose={() => setSelected(null)}
        />
      )}
    </div>
  );
}
