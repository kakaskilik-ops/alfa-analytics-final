import { useEffect, useState } from "react";
import Panel from "@/components/common/Panel";
import { useSiteRole } from "@/lib/siteRole";
import { METALS } from "@/data/metals";
import { useLatestIndexReport } from "@/hooks/useLatestIndexReport";
import {
  CENTER_KIND_LABELS,
  fetchCenterRegistry,
  fetchCenterObservations,
  type CenterSource,
  type CenterCoverage,
  type CenterRow,
} from "@/services/dataCenter";
const fmt = (n: number) =>
  new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 6 }).format(n);
const stamp = (s: string | null) =>
  s
    ? new Date(s).toLocaleString("ru-RU", { timeZone: "Europe/Moscow" }) +
      " МСК"
    : "Нет успешной загрузки";
const rights: Record<string, string> = {
  approved_open: "Разрешённый открытый канал",
  approved_private_facts: "Ограниченные численные факты · только владельцу",
  registration_required: "Требуется бесплатная регистрация",
  permission_required: "Нужно разрешение поставщика",
  unconfirmed: "Условия сбора не подтверждены",
  not_applicable: "Подходящий инструмент не подтверждён",
};
const names = new Map(METALS.map((m) => [m.id, m.nameRu]));
export default function DataCenterPanel() {
  const role = useSiteRole();
  return role === "owner" ? <OwnerDataCenter /> : null;
}
function OwnerDataCenter() {
  const { report } = useLatestIndexReport();
  const [sources, setSources] = useState<CenterSource[]>([]),
    [coverage, setCoverage] = useState<CenterCoverage[]>([]),
    [rows, setRows] = useState<CenterRow[]>([]);
  const [state, setState] = useState("loading"),
    [error, setError] = useState(""),
    [filter, setFilter] = useState({
      source: "",
      metal: "",
      mode: "statistics",
    });
  const [connectedOnly, setConnectedOnly] = useState(true),
    [rowLoading, setRowLoading] = useState(false);
  const load = () => {
    setState("loading");
    setError("");
    fetchCenterRegistry()
      .then((r) => {
        setSources(r.sources);
        setCoverage(r.coverage);
        setState("ready");
      })
      .catch(() => {
        setError(
          "ALFA DATA CENTER временно недоступен. Остальные источники работают независимо.",
        );
        setState("error");
      });
  };
  useEffect(() => {
    load();
  }, []);
  useEffect(() => {
    let active = true;
    if (state !== "ready") return;
    setRowLoading(true);
    fetchCenterObservations(filter)
      .then((r) => {
        if (active) setRows(r);
      })
      .catch(() => {
        if (active) {
          setRows([]);
          setError("Наблюдения не загружены. Повторите обновление статуса.");
        }
      })
      .finally(() => {
        if (active) setRowLoading(false);
      });
    return () => {
      active = false;
    };
  }, [filter, state]);
  const connected = sources.filter((s) => s.connected),
    working = connected.filter((s) => s.working);
  const priceSourceIds = new Set(report?.metals.flatMap(m => m.analytical?.inputs.map(r => r.sourceId) ?? []) ?? []);
  return (
    <div data-testid="data-center-panel" className="min-w-0">
      <Panel className="mb-4 p-5 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-semibold text-lg">ALFA DATA CENTER · приватно</h2>
          <button
            className="text-brand-400"
            onClick={load}
            disabled={state === "loading"}
          >
            Обновить статус
          </button>
        </div>
        <p className="mt-2 text-ink-400">
          Реестр исследований, состояние сборщиков и происхождение наблюдений.
          Расчётные оценки доступны владельцу в ALFA INDEX; доступная страница не означает подключённый ценовой источник.
        </p>
        {state === "loading" && <p className="mt-3">Загрузка реестра…</p>}
        {error && (
          <p role="status" className="mt-3 text-amber-300">
            {error}
          </p>
        )}
        {state === "ready" && (
          <>
            <div className="my-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
              {[
                ["Источников в реестре", sources.length],
                [
                  "С данными / работают",
                  `${connected.length} / ${working.length}`,
                ],
                [
                  "Наблюдений в центре",
                  sources.reduce((n, s) => n + Number(s.observations), 0),
                ],
                [
                  "Подтверждённых сделок",
                  sources.reduce((n, s) => n + Number(s.confirmed_trades), 0),
                ],
                ["Автоматический сбор включён", sources.filter(s => s.can_collect && s.adapter_enabled).length],
                ["Использованы для расчётных цен", priceSourceIds.size],
              ].map(([label, value]) => (
                <div key={label} className="rounded border border-ink-700 p-3">
                  <p className="text-xs text-ink-400">{label}</p>
                  <p className="mt-1 text-xl text-brand-400">{value}</p>
                </div>
              ))}
            </div>
            <p className="text-xs text-ink-400">
              Подключение подтверждается сохранёнными наблюдениями. Доступная
              страница или готовый адаптер не засчитываются. Статистика, валюты,
              заявки и исполненные сделки учитываются раздельно.
            </p>
            <details className="mt-4">
              <summary className="cursor-pointer text-brand-400">
                Карта покрытия 13 материалов и достаточность данных
              </summary>
              <div className="mt-3 overflow-x-auto">
                <table className="w-full min-w-[700px] text-xs">
                  <thead>
                    <tr>
                      {[
                        "Материал",
                        "Наблюдения",
                        "Источники",
                        "Торговля",
                        "Производство / запасы",
                        "Сделки",
                        "Готовность цены",
                      ].map((c) => (
                        <th key={c} className="p-2 text-left">
                          {c}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {coverage.map((c) => (
                      <tr key={c.metal_id} className="border-t border-ink-800">
                        <td className="p-2">
                          {names.get(c.metal_id) ?? c.metal_id}
                        </td>
                        <td>{c.observations}</td>
                        <td>{c.sources}</td>
                        <td>{c.trade_statistics}</td>
                        <td>{c.production_statistics}</td>
                        <td>{c.confirmed_trades}</td>
                        <td>
                          {report?.metals.find(m => m.metalId === c.metal_id)?.usdKg != null ? "Расчёт ALFA INDEX · приватно" : "Недостаточно данных для расчёта"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="mt-2 text-xs text-ink-400">
                Торговые стоимости не считаются spot-ценами. Смешанные
                таможенные группы, concentrate/recoverable и чистый металл
                остаются разными спецификациями. Наличие статистики не означает
                достаточность данных для ценового индекса.
              </p>
            </details>
            <details className="mt-4" open>
              <summary className="cursor-pointer text-brand-400">
                Площадки, права и состояние обновления
              </summary>
              <label className="my-3 flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={connectedOnly}
                  onChange={(e) => setConnectedOnly(e.target.checked)}
                />
                Только источники с сохранёнными данными
              </label>
              <div className="max-h-[560px] overflow-auto rounded border border-ink-800">
                {sources
                  .filter((s) => !connectedOnly || s.connected)
                  .map((s) => (
                    <details key={s.id} className="border-b border-ink-800 p-3">
                      <summary className="cursor-pointer break-words">
                        <span className="font-medium">{s.name}</span> ·{" "}
                        {s.connected
                          ? s.working
                            ? "работает"
                            : "данные сохранены; обновление требует проверки"
                          : "не подключён"}{" "}
                        · {s.observations} наблюдений
                      </summary>
                      <div className="mt-2 space-y-1 break-words text-xs text-ink-400">
                        <p>
                          {s.region} · {s.category} ·{" "}
                          {rights[s.rights_status] ?? s.rights_status}
                        </p>
                        <p>Качество: {s.metadata.qualityEvidence}</p>
                        <p>
                          Группа независимости:{" "}
                          {s.independence_group ??
                            "уточняется по происхождению наблюдения"}
                          . Разные сайты не обязательно независимы.
                        </p>
                        <p>
                          Период проверки: не чаще{" "}
                          {Math.round((s.min_interval_seconds / 3600) * 10) /
                            10}{" "}
                          ч. Последний успешный upstream:{" "}
                          {stamp(s.upstream_success_at)}. Обработка в центре:{" "}
                          {stamp(s.last_ingested_at)}.
                        </p>
                        <p>
                          Принято: {s.accepted}; на проверке: {s.quarantined};
                          предложений: {s.offers}; подтверждённых сделок:{" "}
                          {s.confirmed_trades}.
                        </p>
                        {s.error_code && (
                          <p className="text-amber-300">
                            Ошибка обновления: {s.error_code}. Ранее полученные
                            данные сохранены.
                          </p>
                        )}
                        <p>
                          Последняя дата исходных наблюдений: {s.latest_period ?? "не установлена"}.
                          Статус работы отражает успешность загрузки; свежесть цены проверяется отдельно по дате наблюдения.
                        </p>
                        {priceSourceIds.has(s.id) && <p className="text-brand-400">Использован в последнем сохранённом расчёте ALFA INDEX.</p>}
                        <p>
                          {s.metadata.legalReview?.conditions ??
                            s.metadata.legalReview?.note}
                        </p>
                        <a
                          className="text-brand-400"
                          href={s.license_url ?? s.home_url}
                          target="_blank"
                          rel="noreferrer"
                        >
                          Источник / условия использования ↗
                        </a>
                        {s.metadata.registration && (
                          <p>
                            Бесплатный доступ:{" "}
                            <a
                              className="text-brand-400"
                              href={s.metadata.registration.url}
                              target="_blank"
                              rel="noreferrer"
                            >
                              {s.metadata.registration.service} ↗
                            </a>
                            . {s.metadata.registration.instruction}
                          </p>
                        )}
                      </div>
                    </details>
                  ))}
              </div>
            </details>
            <h3 className="mt-5 font-semibold">
              ALFA Tender Intelligence и журнал наблюдений
            </h3>
            <div className="my-3 flex flex-wrap gap-2">
              {[
                {
                  key: "mode",
                  label: "Тип данных центра",
                  options: [
                    ["statistics", "Статистика"],
                    ["tender", "Тендеры и контракты"],
                    ["fx", "Валюты"],
                    ["", "Все типы"],
                  ],
                },
                {
                  key: "metal",
                  label: "Материал центра",
                  options: [
                    ["", "Все материалы"],
                    ...coverage.map((c) => [
                      c.metal_id,
                      names.get(c.metal_id) ?? c.metal_id,
                    ]),
                  ],
                },
                {
                  key: "source",
                  label: "Источник центра",
                  options: [
                    ["", "Все источники"],
                    ...connected.map((s) => [s.id, s.name]),
                  ],
                },
              ].map((f) => (
                <select
                  key={f.key}
                  aria-label={f.label}
                  value={filter[f.key as keyof typeof filter]}
                  onChange={(e) =>
                    setFilter({ ...filter, [f.key]: e.target.value })
                  }
                  className="max-w-full rounded border border-ink-700 bg-ink-950 p-2 text-xs"
                >
                  {f.options.map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              ))}
            </div>
            <p className="mb-3 text-xs text-ink-400">
              Последние 100 записей выбранного среза. Начальные бюджеты,
              присуждённые суммы и обязательства не выдаются за закупочную цену
              металла. Цена единицы не рассчитывается из нераспределённой суммы
              контракта.
            </p>
            {rowLoading ? (
              <p>Загрузка наблюдений…</p>
            ) : !rows.length ? (
              <p className="text-ink-400">
                В выбранном срезе сохранённых наблюдений нет.
              </p>
            ) : (
              <div className="max-h-[600px] space-y-2 overflow-auto">
                {rows.map((r) => (
                  <details
                    key={r.id}
                    className="rounded border border-ink-800 p-3"
                  >
                    <summary className="cursor-pointer break-words text-xs">
                      {r.metal_ids
                        .map((id) => names.get(id) ?? id)
                        .join(", ") || "Валютный контекст"}{" "}
                      · {CENTER_KIND_LABELS[r.kind] ?? r.kind} ·{" "}
                      {r.period_start ?? "Дата не указана"}
                      {r.period_end && r.period_end !== r.period_start
                        ? " — " + r.period_end
                        : ""}{" "}
                      ·{" "}
                      {r.value === null
                        ? "Значение не указано"
                        : fmt(Number(r.value))}{" "}
                      {r.unit ?? r.currency ?? ""}
                    </summary>
                    <div className="mt-2 space-y-1 break-words text-xs text-ink-400">
                      <p>
                        {String(r.record.title ?? r.record.metric)} ·{" "}
                        {String(r.record.region ?? "Регион не указан")}
                      </p>
                      <p>
                        Спецификация:{" "}
                        {String(
                          r.record.specification?.description ??
                            r.record.specification?.grade ??
                            "Не подтверждена",
                        )}
                        ; форма/сфера:{" "}
                        {String(
                          r.record.specification?.scope ??
                            r.record.specification?.form ??
                            "Не подтверждена",
                        )}
                        .
                      </p>
                      <p>
                        НДС:{" "}
                        {r.record.specification?.taxStatus === "not_applicable"
                          ? "не применяется к показателю"
                          : "режим не подтверждён; пересчёт без НДС не выполняется"}
                        . Качество:{" "}
                        {r.quality_status === "accepted"
                          ? "принято как заявленный тип показателя"
                          : "требует проверки"}
                        .
                      </p>
                      <p>
                        Показатель: {r.metric}; получено центром{" "}
                        {stamp(r.received_at)}. Происхождение:{" "}
                        {String(
                          r.record.provenance?.upstreamGroup ?? r.source_id,
                        )}
                        .
                      </p>
                      {r.kind.includes("contract") ||
                      r.kind.includes("tender") ? (
                        <p>
                          Объём: {String(r.record.quantity ?? "не указан")}{" "}
                          {String(r.record.quantityUnit ?? "")}; статус:{" "}
                          {String(r.record.procedureStatus ?? "не указан")};
                          поставка:{" "}
                          {String(r.record.deliveryTerms ?? "не подтверждена")};
                          цена единицы: не подтверждена.
                        </p>
                      ) : null}
                      <a
                        className="text-brand-400"
                        href={r.source_url}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Первоисточник ↗
                      </a>
                    </div>
                  </details>
                ))}
              </div>
            )}
          </>
        )}
      </Panel>
    </div>
  );
}
