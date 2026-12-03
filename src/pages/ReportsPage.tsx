import { useEffect, useRef, useState } from "react";
import { Download, FileSpreadsheet, FileText, RefreshCw } from "lucide-react";
import PageHeader from "@/components/layout/PageHeader";
import Panel from "@/components/common/Panel";
import { useSiteRole } from "@/lib/siteRole";
import { useLatestIndexReport } from "@/hooks/useLatestIndexReport";
import { fetchLatestIndexReport } from "@/services/alfaIndexReports";
import {
  priceReportSnapshot,
  priceReportFilename,
  reportTime,
} from "@/services/priceReport";
import { downloadPrivateFile } from "@/lib/privateDownload";

export default function ReportsPage() {
  const owner = useSiteRole() === "owner";
  return (
    <>
      <PageHeader
        title="Скачать отчёты"
        description="Цены с главной и из раздела «Металлы»"
      />
      {owner ? (
        <OwnerReports />
      ) : (
        <Panel className="p-5 text-sm">
          Отчёты с приватными ценами доступны только владельцу.
        </Panel>
      )}
    </>
  );
}
function OwnerReports() {
  const { report, status, error, reload } = useLatestIndexReport();
  const [busy, setBusy] = useState<"xlsx" | "pdf" | null>(null),
    [message, setMessage] = useState(""),
    [failed, setFailed] = useState(false);
  const active = useRef(false),
    pending = useRef<AbortController | null>(null);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      pending.current?.abort();
    };
  }, []);
  async function save(format: "xlsx" | "pdf") {
    if (pending.current || !report) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(format);
    setMessage("");
    setFailed(false);
    try {
      const latest = await fetchLatestIndexReport(controller.signal);
      if (!latest) throw Error("no_saved_report");
      const snapshot = priceReportSnapshot(latest);
      let bytes: Uint8Array;
      if (format === "xlsx") {
        const { writePriceWorkbook } = await import("@/services/priceWorkbook");
        bytes = writePriceWorkbook(snapshot);
      } else {
        const { writePricePdf } = await import("@/services/pricePdf");
        const response = await fetch("/fonts/DejaVuSans.ttf", {
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(15000),
          ]),
        });
        if (!response.ok) throw Error("font_unavailable");
        const font = new Uint8Array(await response.arrayBuffer());
        if (
          font.length < 10000 ||
          font.length > 2000000 ||
          font[0] !== 0 ||
          font[1] !== 1 ||
          font[2] !== 0 ||
          font[3] !== 0
        )
          throw Error("invalid_font");
        bytes = await writePricePdf(snapshot, font);
      }
      if (!active.current || controller.signal.aborted) return;
      downloadPrivateFile(
        bytes.slice().buffer as ArrayBuffer,
        priceReportFilename(snapshot, format),
        format === "xlsx"
          ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          : "application/pdf",
      );
      setMessage(
        `Файл ${format === "xlsx" ? "Excel" : "PDF"} готов. Снимок: ${reportTime(snapshot.capturedAt)}. Исходный расчёт: ${reportTime(snapshot.calculatedAt)}.`,
      );
      void reload();
    } catch {
      if (active.current && !controller.signal.aborted) {
        setFailed(true);
        setMessage(
          "Не удалось подготовить файл. Проверьте подключение и повторите скачивание. Если PDF недоступен, можно скачать Excel.",
        );
      }
    } finally {
      if (pending.current === controller) pending.current = null;
      if (active.current) setBusy(null);
    }
  }
  const ready = status === "ready" && !!report && !busy;
  const buttons = [
    {
      format: "xlsx" as const,
      name: "Скачать Excel",
      Icon: FileSpreadsheet,
      text: "Листы «Главная» и «Металлы», сверка цен, диапазоны, даты и ссылки на источники.",
    },
    {
      format: "pdf" as const,
      name: "Скачать PDF",
      Icon: FileText,
      text: "Две таблицы для просмотра и печати: 13 металлов, цены USD/RUB, даты и база измерения.",
    },
  ];
  return (
    <div data-testid="price-reports-owner" className="space-y-5">
      <Panel className="p-5 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-semibold text-ink-100">
            Актуальный снимок ALFA INDEX
          </h2>
          <button
            type="button"
            onClick={() => void reload()}
            disabled={status === "loading" || !!busy}
            className="inline-flex items-center gap-2 text-brand-400 disabled:opacity-40"
          >
            <RefreshCw size={14} />
            Проверить обновления
          </button>
        </div>
        {status === "loading" && (
          <p role="status" className="mt-3 text-ink-400">
            Загрузка последнего расчёта…
          </p>
        )}
        {report && (
          <p className="mt-3 text-ink-300">
            Последний расчёт: {reportTime(report.generatedAt)} ·{" "}
            {report.metals.filter((m) => m.usdKg !== null).length}/13 металлов с
            ценой · USD и RUB.
          </p>
        )}
        {error && (
          <p role="alert" className="mt-3 text-amber-300">
            {error}
          </p>
        )}
        {status === "ready" && !report && (
          <p role="status" className="mt-3 text-ink-400">
            Сохранённого расчёта пока нет. Скачивание станет доступно после его
            получения.
          </p>
        )}
        {status === "unconfigured" && (
          <p role="status" className="mt-3 text-ink-400">
            Подключение данных не настроено.
          </p>
        )}
        <p className="mt-3 text-xs leading-relaxed text-ink-400">
          Перед скачиванием проверяется последний сохранённый расчёт. В файл
          попадают все 13 металлов в двух валютах; отсутствующие цены отмечаются
          «Нет данных».
        </p>
      </Panel>
      <div className="grid gap-4 md:grid-cols-2">
        {buttons.map(({ format, name, Icon, text }) => (
          <Panel key={format} className="flex flex-col p-5">
            <Icon className="mb-4 text-brand-400" size={28} />
            <h3 className="text-lg font-semibold">
              {format === "xlsx" ? "Отчёт Excel" : "Отчёт PDF"}
            </h3>
            <p className="mb-5 mt-2 flex-1 text-sm leading-relaxed text-ink-400">
              {text}
            </p>
            <button
              type="button"
              onClick={() => void save(format)}
              disabled={!ready}
              className="inline-flex items-center justify-center gap-2 rounded-lg border border-brand-500/30 bg-brand-500/10 px-4 py-3 text-sm font-medium text-brand-400 hover:bg-brand-500/20 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Download size={16} />
              {busy === format ? "Подготовка файла…" : name}
            </button>
          </Panel>
        ))}
      </div>
      {message && (
        <p
          role={failed ? "alert" : "status"}
          className={`rounded-xl border border-ink-800 p-4 text-sm ${failed ? "text-amber-300" : "text-brand-300"}`}
        >
          {message}
        </p>
      )}
      <p className="text-xs leading-relaxed text-ink-400">
        Файлы формируются в вашем браузере и не размещаются в публичном
        хранилище. Дата исходной цены сохраняется отдельно от даты выгрузки.
        Условия НДС, база килограмма ферросплавов и статус каждой оценки указаны
        в отчёте.
      </p>
    </div>
  );
}
