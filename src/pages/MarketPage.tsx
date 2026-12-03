import CompactIndexPrices from "@/components/market/CompactIndexPrices";
import AlfaIndexMetalDialog from "@/components/metals/AlfaIndexMetalDialog";
import { useLatestIndexReport } from "@/hooks/useLatestIndexReport";
import { useSiteRole } from "@/lib/siteRole";
import type { IndexCurrency } from "@/services/alfaIndex";
import ReferenceMarkets from "@/components/market/ReferenceMarkets";
import CurrencyModule from "@/components/currency/CurrencyModule";
import { useCallback, useMemo, useState } from "react";
import Delta from "@/components/common/Delta";
import Panel from "@/components/common/Panel";
import PeriodSwitcher from "@/components/common/PeriodSwitcher";
import PriceChart from "@/components/charts/PriceChart";
import PageHeader from "@/components/layout/PageHeader";
import MarketStatCard from "@/components/market/MarketStatCard";
import MoversList from "@/components/market/MoversList";
import { METALS } from "@/data/metals";
import { formatIndex, formatPercent } from "@/lib/format";
import type { FavoritesState } from "@/hooks/useFavorites";
import { buildIndex } from "@/services/market";
import { buildHybridQuotes } from "@/services/liveData";
import type { LiveMarketData } from "@/services/liveData";
import type { Metal, PeriodKey } from "@/types/market";

interface MarketPageProps {
  updatedAt: Date;
  favorites: FavoritesState;
  liveData: LiveMarketData | null;
}

export default function MarketPage({ updatedAt, liveData }: MarketPageProps) {
  const { report, error } = useLatestIndexReport(useSiteRole() === "owner");
  const [currency, setCurrency] = useState<IndexCurrency>("USD");
  const [period, setPeriod] = useState<PeriodKey>("1M");
  const [selectedMetal, setSelectedMetal] = useState<Metal | null>(null);
  const closeMetal = useCallback(() => setSelectedMetal(null), []);

  const quotes = useMemo(
    () => buildHybridQuotes(METALS, period, updatedAt, liveData),
    [period, updatedAt, liveData],
  );
  const index = useMemo(() => buildIndex(quotes), [quotes]);
  const ranked = useMemo(
    () =>
      quotes
        .filter((q) => q.changePct !== null)
        .sort((a, b) => b.changePct! - a.changePct!)
        .slice(0, 10),
    [quotes],
  );

  const liveCount = quotes.filter((q) => q.dataStatus === "live").length;

  const indexFirst = index[0]?.price ?? null;
  const indexLast = index[index.length - 1]?.price ?? null;
  const indexChangePct =
    indexFirst && indexLast
      ? ((indexLast - indexFirst) / indexFirst) * 100
      : null;
  const dynamics = quotes.filter((q) => q.changePct !== null);
  const averageChangePct = dynamics.length
    ? dynamics.reduce((sum, q) => sum + q.changePct!, 0) / dynamics.length
    : null;
  const risingCount = dynamics.filter((quote) => quote.changePct! > 0).length;
  const leader = ranked[0];

  return (
    <>
      <PageHeader title="Обзор рынка" />
      <CompactIndexPrices
        report={report}
        currency={currency}
        onCurrency={setCurrency}
        onSelect={setSelectedMetal}
      />

      {liveCount > 0 && (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <MarketStatCard
            label="Индекс рынка металлов"
            value={formatIndex(indexLast)}
            footer={
              <Delta
                value={indexChangePct}
                text={`${formatPercent(indexChangePct)} за период`}
              />
            }
          />
          <MarketStatCard
            label="Средняя динамика"
            value={formatPercent(averageChangePct)}
            footer={<span>по {dynamics.length} металлам</span>}
          />
          <MarketStatCard
            label="Растут / падают"
            value={
              dynamics.length
                ? `${risingCount} / ${dynamics.filter((q) => q.changePct! < 0).length}`
                : "—"
            }
            footer={<span>металлов за период</span>}
          />
          <MarketStatCard
            label="Лидер роста"
            value={leader && leader.changePct! > 0 ? leader.metal.nameRu : "—"}
            footer={
              <Delta
                value={leader?.changePct ?? null}
                text={`${formatPercent(leader?.changePct ?? null)} за период`}
              />
            }
          />
        </div>
      )}

      <CurrencyModule />

      <div className="mt-4 grid gap-4 xl:grid-cols-3">
        <Panel className="p-5 md:p-6 xl:col-span-2">
          <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="flex items-center gap-2.5">
                <h2 className="text-base font-semibold text-ink-100">
                  Индекс рынка металлов
                </h2>
              </div>
              <p className="mt-1 text-xs text-ink-400">
                Равные веса, база 100; минимум 2 металла и общие даты. Без
                интерполяции.
              </p>
            </div>
            <PeriodSwitcher value={period} onChange={setPeriod} />
          </div>
          <PriceChart
            data={index}
            period={period}
            positive={(indexChangePct ?? 0) >= 0}
            valueFormatter={formatIndex}
            height={index.length < 2 ? 140 : 300}
          />
        </Panel>

        <Panel className="p-5 md:p-6">
          <h2 className="text-base font-semibold text-ink-100">
            Лидеры изменения
          </h2>
          <p className="mb-6 mt-1 text-xs text-ink-400">
            Металлы по изменению % за выбранный период
          </p>
          <MoversList rankedQuotes={ranked} onSelect={setSelectedMetal} />
        </Panel>
      </div>

      <Panel className="mt-4 overflow-hidden">
        <details className="border-t border-ink-800 p-5">
          <summary className="cursor-pointer text-sm text-ink-400">
            Отдельные месячные ориентиры World Bank
          </summary>
          <ReferenceMarkets compact />
        </details>
      </Panel>

      {selectedMetal && (
        <AlfaIndexMetalDialog
          metal={selectedMetal}
          report={report}
          currency={currency}
          error={error}
          onClose={closeMetal}
        />
      )}
    </>
  );
}
