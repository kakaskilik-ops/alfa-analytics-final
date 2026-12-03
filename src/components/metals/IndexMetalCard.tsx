import { Star } from "lucide-react";
import {
  formatIndexPrice,
  indexValue,
  type AlfaIndexMetal,
  type IndexCurrency,
} from "@/services/alfaIndex";
import type { Metal } from "@/types/market";
export default function IndexMetalCard({
  metal,
  row,
  currency,
  isFavorite,
  onSelect,
  onToggleFavorite,
}: {
  metal: Metal;
  row?: AlfaIndexMetal;
  currency: IndexCurrency;
  isFavorite: boolean;
  onSelect: () => void;
  onToggleFavorite: () => void;
}) {
  return (
    <article
      data-testid="index-metal-card"
      data-metal-id={metal.id}
      className="group relative h-[120px] min-w-0 overflow-hidden rounded-2xl border border-ink-800 bg-ink-900/70 transition-colors hover:border-brand-500/40"
    >
      <button
        type="button"
        aria-label={`Открыть карточку: ${metal.nameRu}`}
        onClick={onSelect}
        className="flex h-full w-full flex-col justify-between rounded-2xl p-4 text-left focus-visible:outline focus-visible:outline-brand-400"
      >
        <div className="min-w-0 w-full pr-7">
          <h3 className="truncate text-sm font-semibold text-ink-100">
            {metal.nameRu}
          </h3>
          <p className="mt-1 text-xs text-ink-400">{metal.symbol}</p>
        </div>
        <p
          data-testid="index-card-price"
          className="max-w-full truncate text-xl font-semibold tabular-nums text-ink-100"
        >
          {formatIndexPrice(indexValue(row, currency), currency)}
        </p>
      </button>
      <button
        type="button"
        aria-label={`${isFavorite ? "Убрать из избранного" : "Добавить в избранное"}: ${metal.nameRu}`}
        aria-pressed={isFavorite}
        onClick={onToggleFavorite}
        className={`absolute right-3 top-3 rounded-lg p-1.5 transition-colors hover:bg-ink-800 focus-visible:outline focus-visible:outline-brand-400 ${isFavorite ? "text-brand-400" : "text-ink-500 hover:text-ink-200"}`}
      >
        <Star
          size={16}
          fill={isFavorite ? "currentColor" : "none"}
          aria-hidden="true"
        />
      </button>
    </article>
  );
}
