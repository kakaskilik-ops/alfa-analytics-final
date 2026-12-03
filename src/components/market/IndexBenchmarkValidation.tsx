import { useCallback, useEffect, useState } from "react";
import Panel from "@/components/common/Panel";
import { supabase } from "@/lib/supabase";
import { METALS } from "@/data/metals";
import {
  BENCHMARK_COLUMNS,
  parseIndexBenchmarks,
  type IndexBenchmark,
  type IndexValidation,
} from "../../../shared/indexValidation";
import { parseBenchmarkCsv } from "../../../shared/indexWorkbook";
import { downloadPrivateFile } from "@/lib/privateDownload";
const reasons: Record<string, string> = {
  no_frozen_report_before_benchmark_import_on_same_date:
    "Нет сохранённого до импорта расчёта за ту же дату",
  no_calculated_price: "Нет расчётной цены",
  incomplete_benchmark_specification_or_tax_basis:
    "В эталоне не подтверждены налоги, партия, оплата или спецификация",
  index_physical_specification_or_tax_basis_unconfirmed:
    "У расчётного ряда не подтверждён полный физический базис или налоги",
  different_grade_form_region_delivery_lot_payment_or_mass_basis:
    "Различаются марка, форма, регион, поставка, партия, оплата или массовый базис",
  conflicting_benchmarks_for_same_profile_date:
    "Противоречащие эталоны одной даты и спецификации",
};
export default function IndexBenchmarkValidation({
  onValidation,
}: {
  onValidation: (v: IndexValidation) => void;
}) {
  const [validation, setValidation] = useState<IndexValidation | null>(null),
    [raw, setRaw] = useState<unknown[] | null>(null),
    [preview, setPreview] = useState<IndexBenchmark[]>([]),
    [attested, setAttested] = useState(false),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  const load = useCallback(async () => {
    if (!supabase) return;
    const r = await supabase.functions.invoke("owner-operations", {
      body: { action: "indexValidation" },
    });
    if (
      r.error ||
      !r.data ||
      !Array.isArray(r.data.windows) ||
      !Array.isArray(r.data.pairs)
    ) {
      setMessage(
        "Сверка истории временно недоступна. Сохранённые расчёты продолжают отображаться.",
      );
      return;
    }
    setValidation(r.data);
    onValidation(r.data);
  }, [onValidation]);
  useEffect(() => {
    void load();
  }, [load]);
  const file = async (f?: File) => {
    setRaw(null);
    setPreview([]);
    setAttested(false);
    setMessage("");
    if (!f) return;
    try {
      if (f.size > 65536) throw Error("Максимум 64 КБ и 25 строк за импорт.");
      const content = await f.text(),
        rows = f.name.toLowerCase().endsWith(".json")
          ? JSON.parse(content)
          : parseBenchmarkCsv(content);
      const parsed = parseIndexBenchmarks(
        rows,
        true,
        new Date().toLocaleDateString("en-CA", { timeZone: "Europe/Moscow" }),
      );
      setRaw(rows);
      setPreview(parsed);
    } catch {
      setMessage(
        "Файл не прошёл проверку. Используйте шаблон CSV: даты YYYY-MM-DD, положительные числа, обязательные спецификации и ссылку на документ/лицензию.",
      );
    }
  };
  const save = async () => {
    if (!supabase || !raw || !attested || busy) return;
    setBusy(true);
    try {
      const r = await supabase.functions.invoke("owner-operations", {
        body: {
          action: "importIndexBenchmarks",
          records: raw,
          rightsAttested: attested,
        },
      });
      if (r.error || typeof r.data?.imported !== "number") throw Error();
      setMessage(
        `Сохранено новых эталонов: ${r.data.imported}. Совпадающие записи не дублируются. Цены движка не изменены.`,
      );
      setRaw(null);
      setPreview([]);
      setAttested(false);
      await load();
    } catch {
      setMessage(
        "Эталоны не сохранены. Проверьте сессию владельца, формат и повторите позже.",
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel
      className="min-w-0 p-5 text-sm"
      data-testid="index-benchmark-validation"
    >
      <div className="flex flex-wrap justify-between gap-3">
        <h3 className="font-semibold">Сверка ALFA INDEX с эталонами Argus</h3>
        <button
          className="text-brand-400 disabled:opacity-40"
          disabled={busy}
          onClick={() => void load()}
        >
          Проверить историю 30 / 60 / 90 дней
        </button>
      </div>
      <p className="my-3 text-xs text-ink-400">
        Используются только реальные сохранённые расчёты за ту же дату,
        выполненные до загрузки эталона, при полном совпадении физической
        спецификации, партии, оплаты и налогов. Эталоны не входят в обучение и
        расчёт цен. Импорт владельцем не подтверждает независимую проверку
        документа; точность 3–5% пока не установлена.
      </p>
      {message && (
        <p role="status" className="my-3 text-amber-300">
          {message}
        </p>
      )}
      {validation && (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-left text-xs">
            <thead>
              <tr>
                {[
                  "Окно",
                  "Дней расчётов",
                  "Сопоставимых пар",
                  "MAPE",
                  "Статус",
                ].map((s) => (
                  <th className="p-2" key={s}>
                    {s}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {validation.windows.map((w) => (
                <tr key={w.days} className="border-t border-ink-800">
                  <td className="p-2">{w.days} дней</td>
                  <td>{w.savedCalculationDays}</td>
                  <td>{w.samples}</td>
                  <td>
                    {w.mape === null
                      ? "Не установлена"
                      : w.mape.toFixed(2) + "%"}
                  </td>
                  <td>
                    {w.samples
                      ? "Описательная сверка эталонов владельца"
                      : "Недостаточно сопоставимой истории"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!!validation?.pairs.length && (
        <details className="my-3">
          <summary className="cursor-pointer text-brand-400">
            Результаты и причины несопоставимости ({validation.pairs.length})
          </summary>
          {validation.pairs.map((p) => (
            <p key={p.benchmarkId} className="my-2 text-xs">
              {METALS.find((m) => m.id === p.metalId)?.nameRu ?? p.metalId} ·{" "}
              {p.observedOn}:{" "}
              {p.matched
                ? `${p.deviationPct!.toFixed(2)}% — совпадающая спецификация`
                : (reasons[p.reason ?? ""] ?? "Сравнение не установлено")}
            </p>
          ))}
        </details>
      )}
      <details className="mt-4 border-t border-ink-800 pt-3">
        <summary className="cursor-pointer text-brand-400">
          Загрузить приватные эталоны — CSV из Excel или JSON
        </summary>
        <p className="my-3 text-xs text-ink-400">
          До 25 строк / 64 КБ. Не загружайте документ без права на хранение и
          собственную сверку. Дата — YYYY-MM-DD; price или price_min/price_max;
          grade содержит марку и чистоту. Валюты: USD/EUR/CNY/RUB; единицы:
          kg/ton/lb; массовая база: product/contained_mo/contained_w; налоги:
          excluded/included/not_applicable/unknown. Для валюты кроме USD
          обязательны курс в USD, его дата (не позднее котировки, отставание до
          четырёх дней) и источник. Пустые партия и оплата сохраняются как
          неизвестные и исключают строгую сверку.
        </p>
        <p className="mb-3 text-xs text-ink-400">
          Коды металлов: {METALS.map((m) => `${m.symbol}=${m.id}`).join(", ")}.
        </p>
        <button
          className="mb-3 block text-brand-400"
          onClick={() =>
            downloadPrivateFile(
              "\uFEFF" + BENCHMARK_COLUMNS.join(";") + "\r\n",
              "ALFA_Argus_template.csv",
              "text/csv;charset=utf-8",
            )
          }
        >
          Скачать пустой шаблон CSV
        </button>
        <input
          aria-label="Эталоны ALFA INDEX CSV или JSON"
          type="file"
          accept=".csv,.json,text/csv,application/json"
          disabled={busy}
          onChange={(e) => void file(e.target.files?.[0])}
        />
        {!!preview.length && (
          <>
            <div className="my-3 overflow-x-auto">
              <table className="w-full min-w-[500px] text-left text-xs">
                <thead>
                  <tr>
                    <th>Материал</th>
                    <th>Дата</th>
                    <th>Ряд</th>
                    <th>USD/кг</th>
                    <th>Налоги</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.map((p, i) => (
                    <tr key={i}>
                      <td>{p.metalId}</td>
                      <td>{p.observedOn}</td>
                      <td>{p.seriesName}</td>
                      <td>{p.usdKg.toFixed(4)}</td>
                      <td>{p.spec.taxStatus}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <label className="my-3 flex items-start gap-2 text-xs">
              <input
                type="checkbox"
                checked={attested}
                onChange={(e) => setAttested(e.target.checked)}
              />
              У меня есть право хранить эти эталоны и использовать их для
              приватной проверки расчётов.
            </label>
            <button
              className="text-brand-400 disabled:opacity-40"
              disabled={!attested || busy}
              onClick={() => void save()}
            >
              Сохранить эталоны приватно
            </button>
          </>
        )}
      </details>
    </Panel>
  );
}
