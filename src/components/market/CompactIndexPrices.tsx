import Panel from "@/components/common/Panel";
import { METALS } from "@/data/metals";
import {
  formatIndexPrice,
  indexValue,
  type AlfaIndexReport,
  type IndexCurrency,
} from "@/services/alfaIndex";
import type { Metal } from "@/types/market";

export default function CompactIndexPrices({
  report,
  currency,
  onCurrency,
  onSelect,
}: {
  report: AlfaIndexReport | null;
  currency: IndexCurrency;
  onCurrency: (v: IndexCurrency) => void;
  onSelect: (m: Metal) => void;
}) {
  return (
    <Panel className="overflow-hidden" data-testid="compact-index-prices">
      <div className="flex items-center justify-between gap-3 border-b border-ink-800 px-4 py-3 sm:px-5">
        <h2 className="text-base font-semibold text-ink-100">
          Котировки металлов
        </h2>
        <div
          role="group"
          aria-label="Валюта ALFA INDEX"
          className="inline-flex shrink-0 rounded-lg border border-ink-700 bg-ink-950 p-0.5"
        >
          {(["RUB", "USD"] as const).map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={currency === v}
              onClick={() => onCurrency(v)}
              className={`rounded-md px-3 py-1 text-xs font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-400 ${currency === v ? "bg-brand-500/10 text-brand-400" : "text-ink-400 hover:text-ink-100"}`}
            >
              {v}
            </button>
          ))}
        </div>
      </div>
      <ul aria-label="Цены ALFA INDEX" className="divide-y divide-ink-800/70">
        {METALS.map((m) => (
          <li key={m.id} data-metal-id={m.id} className="h-11">
            <button
              type="button"
              aria-label={`Открыть карточку: ${m.nameRu}`}
              onClick={() => onSelect(m)}
              className="flex h-full w-full items-center justify-between gap-3 px-4 text-left text-sm transition-colors hover:bg-ink-800/50 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-400 sm:px-5"
            >
              <span className="min-w-0 truncate text-ink-200">{m.nameRu}</span>
              <span
                data-testid="index-price"
                className="shrink-0 tabular-nums text-ink-100"
              >
                {formatIndexPrice(
                  indexValue(
                    report?.metals.find((row) => row.metalId === m.id),
                    currency,
                  ),
                  currency,
                )}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
