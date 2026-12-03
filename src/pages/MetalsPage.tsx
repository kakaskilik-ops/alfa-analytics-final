import { useMemo, useState } from "react";
import PageHeader from "@/components/layout/PageHeader";
import SearchInput from "@/components/common/SearchInput";
import IndexMetalCard from "@/components/metals/IndexMetalCard";
import AlfaIndexMetalDialog from "@/components/metals/AlfaIndexMetalDialog";
import { CATEGORIES } from "@/data/categories";
import { METALS } from "@/data/metals";
import { useLatestIndexReport } from "@/hooks/useLatestIndexReport";
import { useSiteRole } from "@/lib/siteRole";
import { indexValue, type IndexCurrency } from "@/services/alfaIndex";
import type { FavoritesState } from "@/hooks/useFavorites";
import type { Metal, MetalCategoryId } from "@/types/market";
const chip = (active: boolean) =>
  `rounded-full border px-3 py-1.5 text-xs transition-colors focus-visible:outline focus-visible:outline-brand-400 ${active ? "border-brand-500/40 bg-brand-500/10 text-brand-400" : "border-ink-700 bg-ink-950 text-ink-300 hover:text-ink-100"}`;
export default function MetalsPage({
  favorites,
}: {
  favorites: FavoritesState;
}) {
  const owner = useSiteRole() === "owner",
    { report, error } = useLatestIndexReport(owner);
  const [currency, setCurrency] = useState<IndexCurrency>("USD"),
    [selected, setSelected] = useState<Metal | null>(null),
    [query, setQuery] = useState(""),
    [category, setCategory] = useState<MetalCategoryId | "all">("all"),
    [favoritesOnly, setFavoritesOnly] = useState(false),
    [sort, setSort] = useState("name");
  const count = METALS.filter((m) => favorites.isFavorite(m.id)).length;
  const visible = useMemo(
    () =>
      METALS.filter((m) => {
        const q = query.trim().toLowerCase();
        return (
          (category === "all" || m.categoryId === category) &&
          (!favoritesOnly || favorites.isFavorite(m.id)) &&
          (!q ||
            [m.name, m.nameRu, m.symbol, ...m.aliases].some((s) =>
              s.toLowerCase().includes(q),
            ))
        );
      }).sort((a, b) => {
        if (sort === "price") {
          const x = indexValue(
              report?.metals.find((r) => r.metalId === a.id),
              currency,
            ),
            y = indexValue(
              report?.metals.find((r) => r.metalId === b.id),
              currency,
            );
          if (x !== y) return (y ?? -Infinity) - (x ?? -Infinity);
        }
        return a.nameRu.localeCompare(b.nameRu, "ru");
      }),
    [query, category, favoritesOnly, favorites, sort, report, currency],
  );
  return (
    <>
      <PageHeader
        title="Металлы"
        actions={
          <div
            role="group"
            aria-label="Валюта каталога"
            className="inline-flex rounded-lg border border-ink-700 bg-ink-950 p-0.5"
          >
            {(["RUB", "USD"] as const).map((c) => (
              <button
                type="button"
                key={c}
                aria-pressed={currency === c}
                onClick={() => setCurrency(c)}
                className={`rounded-md px-4 py-1.5 text-xs focus-visible:outline focus-visible:outline-brand-400 ${currency === c ? "bg-brand-500/10 text-brand-400" : "text-ink-400 hover:text-ink-100"}`}
              >
                {c}
              </button>
            ))}
          </div>
        }
      />
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <SearchInput
          value={query}
          onChange={setQuery}
          placeholder="Поиск по названию или символу"
          className="min-w-0 max-w-sm flex-1"
        />
        <label className="text-xs text-ink-400">
          Сортировка{" "}
          <select
            aria-label="Сортировка"
            className="ml-2 rounded-lg border border-ink-700 bg-ink-900 p-2 text-ink-200"
            value={sort}
            onChange={(e) => setSort(e.target.value)}
          >
            <option value="name">По названию</option>
            <option value="price">По цене</option>
          </select>
        </label>
      </div>
      <div
        role="group"
        aria-label="Фильтр по категории"
        className="mb-5 flex flex-wrap gap-2"
      >
        <button
          type="button"
          aria-pressed={category === "all"}
          onClick={() => setCategory("all")}
          className={chip(category === "all")}
        >
          Все категории
        </button>
        {CATEGORIES.map((c) => (
          <button
            type="button"
            key={c.id}
            aria-pressed={category === c.id}
            onClick={() => setCategory(c.id)}
            className={chip(category === c.id)}
          >
            {c.shortName}
          </button>
        ))}
        <button
          type="button"
          aria-pressed={favoritesOnly}
          onClick={() => setFavoritesOnly((v) => !v)}
          className={chip(favoritesOnly)}
        >
          Избранное ({count})
        </button>
      </div>
      {error && (
        <p role="status" className="mb-4 text-sm text-amber-300">
          {error}
        </p>
      )}
      <div
        data-testid="index-metal-grid"
        className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-2 xl:grid-cols-4"
      >
        {visible.map((m) => (
          <IndexMetalCard
            key={m.id}
            metal={m}
            row={report?.metals.find((r) => r.metalId === m.id)}
            currency={currency}
            isFavorite={favorites.isFavorite(m.id)}
            onToggleFavorite={() => favorites.toggleFavorite(m.id)}
            onSelect={() => setSelected(m)}
          />
        ))}
      </div>
      {!visible.length && (
        <p className="rounded-2xl border border-ink-800 p-8 text-center text-sm text-ink-400">
          {favoritesOnly
            ? "В избранном пока нет подходящих металлов."
            : "Металлы не найдены."}
        </p>
      )}
      {selected && (
        <AlfaIndexMetalDialog
          metal={selected}
          report={report}
          currency={currency}
          error={error}
          onClose={() => setSelected(null)}
        />
      )}
    </>
  );
}
