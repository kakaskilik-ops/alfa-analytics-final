import { useState } from "react";
import Panel from "@/components/common/Panel";
import type { MonitorRow } from "@/services/monitor";
import { sourceDay } from "../../../shared/monitor";
import { tableCsv, downloadCsv } from "@/services/export";
export default function MonitorCalendar({ rows }: { rows: MonitorRow[] }) {
  const [month, setMonth] = useState("");
  const entries = rows
    .flatMap((r) =>
      [
        [r.data.publishedOn, "Публикация / обновление"],
        [r.data.decisionOn, "Решение по закупке"],
        [r.data.signedOn, "Подписание по данным источника"],
      ].flatMap(([value, kind]) => {
        const date = sourceDay(value);
        return date && (!month || date.startsWith(month))
          ? [{ row: r, date, kind }]
          : [];
      }),
    )
    .sort(
      (a, b) =>
        b.date.localeCompare(a.date) || a.row.id.localeCompare(b.row.id),
    );
  return (
    <Panel className="p-4">
      <h3 className="font-semibold">Календарь подтверждённых событий</h3>
      <p className="my-2 text-xs text-ink-400">
        Даты публикаций, решений и подписаний из полученных документов. Будущие
        отраслевые события без опубликованной даты не добавляются. Присуждение
        не означает исполненную поставку.
      </p>
      <div className="my-3 flex flex-wrap items-end gap-4 text-xs">
        <label>
          Месяц календаря
          <input
            aria-label="Месяц календаря"
            type="month"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            className="mt-1 block rounded border border-ink-700 bg-ink-950 p-2"
          />
        </label>
        <button className="text-brand-400" onClick={() => setMonth("")}>
          Все даты
        </button>
        <button
          className="text-brand-400 disabled:opacity-40"
          disabled={!entries.length}
          onClick={() =>
            downloadCsv(
              "alfa-event-calendar.csv",
              tableCsv(
                [
                  "Дата",
                  "Тип события",
                  "Документ",
                  "Регион",
                  "Страна",
                  "Источник",
                ],
                entries.map((e) => [
                  e.date,
                  e.kind,
                  e.row.title || e.row.data.title,
                  e.row.data.region,
                  e.row.data.country,
                  e.row.data.sourceUrl,
                ]),
              ),
            )
          }
        >
          Экспорт календаря CSV
        </button>
      </div>
      <p className="mb-3 text-xs text-ink-400">
        Дат в отфильтрованной выборке: {entries.length}.
      </p>
      {!entries.length ? (
        <p className="text-sm text-ink-400">
          Подтверждённых дат по выбранным фильтрам нет.
        </p>
      ) : (
        <ol className="space-y-3">
          {entries.slice(0, 100).map((e) => (
            <li
              key={e.row.id + e.kind}
              className="border-t border-ink-800 pt-3 text-xs"
            >
              <p className="text-ink-400">
                <time dateTime={e.date}>{e.date}</time> · {e.kind} ·{" "}
                {e.row.data.region}
              </p>
              <a
                className="mt-1 block break-words text-brand-400"
                href={e.row.data.sourceUrl}
                target="_blank"
                rel="noreferrer"
              >
                {e.row.title || e.row.data.title}
              </a>
            </li>
          ))}
        </ol>
      )}
      {entries.length > 100 && (
        <p className="mt-3 text-xs text-ink-400">
          Показано сто дат; сузьте месяц или выгрузите всю отфильтрованную
          выборку.
        </p>
      )}
    </Panel>
  );
}
