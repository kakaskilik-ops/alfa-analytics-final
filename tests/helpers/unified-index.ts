import { readFileSync } from "node:fs";
import { runMarketEngine4 } from "../../shared/marketEngine4";
import {
  RARE_METALS,
  parseRareFact,
  rareObservation,
} from "../../shared/rareMetalPrices";
import type { RangeSummary } from "../../shared/indexRanges";
import { actualAdaptiveInput } from "./adaptive-input";
import { actualHybridPoints } from "./hybrid-input";
export function unifiedIndexFixture() {
  const now = Date.parse("2026-12-03T14:50:00Z"),
    input = actualAdaptiveInput();
  input.market.observedOn = "2026-12-03";
  input.relatedMarkets = actualHybridPoints();
  input.rubFx = JSON.parse(
    readFileSync("tests/fixtures/index4/public-fx-2026-12-03.json", "utf8"),
  ).fx;
  input.rareReferences = RARE_METALS.map((m) =>
    rareObservation(
      parseRareFact(
        readFileSync(`tests/fixtures/rare-metals/${m}.html`, "utf8"),
        m,
        now,
      ),
      "a".repeat(64),
      "b".repeat(64),
      now,
    ),
  );
  input.rangeSummaries = JSON.parse(
    readFileSync("tests/fixtures/index-ranges/summaries.json", "utf8"),
  ) as RangeSummary[];
  return { input, report: runMarketEngine4(input, now), now };
}
