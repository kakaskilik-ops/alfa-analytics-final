import { useMemo, useState } from "react";
import PageHeader from "@/components/layout/PageHeader";
import Panel from "@/components/common/Panel";
import { useAsyncData } from "@/hooks/useAsyncData";
import { fetchTenders, filterTenders } from "@/services/tenders";
import { METALS } from "@/data/metals";
import { tableCsv, downloadCsv } from "@/services/export";

const amount = (v: number | null) => v === null ? "Не опубликовано" : new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 4 }).format(v);
const date = (v: string | null) => v ? new Date(v).toLocaleDateString("ru-RU", { timeZone: "UTC" }) : "Дата не указана";
export default function TendersPage() {
  const [includeUnreviewed, setIncludeUnreviewed] = useState(false);
  const [metal, setMetal] = useState(""), [country, setCountry] = useState(""), [stage, setStage] = useState(""), [direction, setDirection] = useState(""), [search, setSearch] = useState("");
  const { state, reload } = useAsyncData(fetchTenders, "tenders", true);
  const all = state.status === "ready" ? state.data.rows.filter(r => includeUnreviewed || r.quality !== "quarantined") : [];
  const rows = useMemo(() => filterTenders(all, { metal, country, stage, direction, search }), [all, metal, country, stage, direction, search]);
  const countries = [...new Set(all.map(r => r.country))].sort();
  const stages = [...new Map(all.map(r => [r.stage, r.stageLabel])).entries()];
  const selectClass = "min-w-0 rounded-lg border border-ink-700 bg-ink-950 px-3 py-2 text-sm text-ink-100";
  function csv() {
    downloadCsv(`alfa-tenders-${new Date().toISOString().slice(0, 10)}.csv`, tableCsv(["Металлы", "Закупка", "Страна", "Тип", "Этап", "Дата", "Сумма", "Валюта", "База суммы", "Количество", "Единица", "Цена единицы", "Единица цены", "НДС", "Спецификация", "Источник"],
      rows.map(r => [r.metalIds.map(id => METALS.find(m => m.id === id)?.nameRu || id).join(", "), r.title, r.country, r.direction, r.stageLabel, r.date, r.amount, r.currency, r.amountBasis, r.quantity, r.quantityUnit, r.unitPrice, r.unitPriceUnit, r.taxBasis, r.specification, r.sourceUrl])));
  }
  return <>
    <PageHeader title="Тендеры" description="Закупки, продажи и результаты промышленных процедур из доступных официальных реестров." />
    <Panel className="p-4 sm:p-5">
      <label className="mb-4 flex items-center gap-2 text-xs text-ink-400"><input type="checkbox" checked={includeUnreviewed} onChange={e => setIncludeUnreviewed(e.target.checked)} />Включить непроверенные процедуры и связанные товары</label>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <label className="grid gap-1 text-xs text-ink-400">Металл<select aria-label="Металл тендера" className={selectClass} value={metal} onChange={e => setMetal(e.target.value)}><option value="">Все 13 металлов</option>{METALS.map(m => <option key={m.id} value={m.id}>{m.nameRu}</option>)}</select></label>
        <label className="grid gap-1 text-xs text-ink-400">Страна реестра / покупателя<select aria-label="Страна тендера" className={selectClass} value={country} onChange={e => setCountry(e.target.value)}><option value="">Все доступные страны</option>{countries.map(c => <option key={c}>{c}</option>)}</select></label>
        <label className="grid gap-1 text-xs text-ink-400">Этап<select aria-label="Этап тендера" className={selectClass} value={stage} onChange={e => setStage(e.target.value)}><option value="">Все этапы</option>{stages.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
        <label className="grid gap-1 text-xs text-ink-400">Направление<select aria-label="Направление тендера" className={selectClass} value={direction} onChange={e => setDirection(e.target.value)}><option value="">Все направления</option><option value="purchase">Закупка</option><option value="sale">Продажа</option><option value="unknown">Не указано источником</option></select></label>
        <label className="grid gap-1 text-xs text-ink-400">Поиск<input className={selectClass} placeholder="Материал, заказчик, поставщик" value={search} onChange={e => setSearch(e.target.value)} /></label>
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-xs text-ink-400">
        <span>Записей: {rows.length} · Реестров: {new Set(all.map(r => r.sourceId)).size} · Стран: {countries.filter(c => c !== "Не указана").length}</span>
        <div className="flex gap-4"><button className="text-brand-400" onClick={reload}>Обновить</button><button className="text-brand-400 disabled:opacity-40" disabled={!rows.length} onClick={csv}>Скачать CSV</button></div>
      </div>
    </Panel>
    {state.status === "loading" && <p className="py-5 text-ink-400" role="status">Загрузка официальных записей…</p>}
    {state.status === "error" && <p className="py-5 text-red-400" role="alert">{state.message}</p>}
    {state.status === "ready" && <>
      {state.data.warnings.map(w => <p key={w} className="mt-3 text-xs text-amber-300">{w}</p>)}
      {state.data.truncated && <p className="mt-3 text-xs text-ink-400">Показана последняя доступная выборка реестров. Фильтры применяются к загруженным записям.</p>}
      {!rows.length && <Panel className="mt-4 p-6 text-sm text-ink-400">По выбранным условиям опубликованных записей нет. Отсутствующие процедуры и цены не создаются.</Panel>}
      <div className="mt-4 grid gap-3 lg:grid-cols-2">{rows.map(r => <Panel key={r.id} className="p-4">
        {r.quality === "quarantined" && <p className="mb-2 text-xs text-amber-300">На проверке: покупка промышленного металла и пригодность цены не подтверждены.</p>}
        <div className="mb-2 flex flex-wrap justify-between gap-2 text-xs text-ink-400"><span>{r.country} · {date(r.date)}</span><span>{r.stageLabel}</span></div>
        <a href={r.sourceUrl} target="_blank" rel="noopener noreferrer" className="block text-sm font-medium leading-6 text-ink-100 hover:text-brand-400">{r.title}</a>
        <div className="mt-2 text-xs text-brand-400">{r.metalIds.map(id => METALS.find(m => m.id === id)?.nameRu || id).join(" · ")}</div>
        <p className="mt-3 text-sm">{r.amountLabel}: {amount(r.amount)} {r.amount !== null ? r.currency : ""}</p>
        <p className="mt-1 text-xs text-ink-400">{r.amountBasis}</p>
        <details className="mt-3 text-xs text-ink-400"><summary className="cursor-pointer text-brand-400">Документ и условия</summary>
          <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-2 break-words">
            <dt>Заказчик</dt><dd>{r.buyer || "Не указан"}</dd><dt>Поставщик</dt><dd>{r.supplier || "Не указан"}</dd>
            <dt>Количество</dt><dd>{amount(r.quantity)} {r.quantity !== null ? r.quantityUnit : ""}</dd>
            <dt>Цена единицы</dt><dd>{r.unitPrice !== null ? `${amount(r.unitPrice)} ${r.unitPriceUnit || ""}` : "Не подтверждена отдельной товарной позицией"}</dd>
            <dt>Налоги</dt><dd>{r.taxBasis}</dd><dt>Спецификация</dt><dd>{r.specification || "Не опубликована"}</dd>
            <dt>База страны</dt><dd>{r.countryBasis === "delivery" ? "Место поставки" : r.countryBasis === "buyer" ? "Юрисдикция покупателя" : "Юрисдикция реестра"}</dd>
            <dt>Реестр</dt><dd><a className="text-brand-400" href={r.sourceUrl} target="_blank" rel="noopener noreferrer">{r.sourceId} ↗</a></dd>
          </dl>
        </details>
      </Panel>)}</div>
    </>}
  </>;
}
