import { actualAdaptiveInput } from "./adaptive-input";
import { readFileSync } from "node:fs";
import { actualHybridPoints } from "./hybrid-input";
import { runMarketEngine4 } from "../../shared/marketEngine4";

/** Local browser/unit replay of checked-in real source fixtures. Never production seeds. */
export function compactIndexReports() {
  const input = actualAdaptiveInput();
  input.relatedMarkets = actualHybridPoints();
  input.rubFx = JSON.parse(
    readFileSync("tests/fixtures/index4/public-fx-2026-12-03.json", "utf8"),
  ).fx;
  input.market.observedOn = "2026-12-03";
  const latest = runMarketEngine4(input, Date.parse("2026-12-03T11:45:16Z"));
  const previous = runMarketEngine4(
    {
      ...input,
      daily: input.daily.filter((r) => r.observed_on < "2026-11-30"),
      market: { ...input.market, observedOn: "2026-12-02" },
    },
    Date.parse("2026-12-02T15:00:00Z"),
  );
  return { latest, previous };
}
