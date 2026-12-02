import { readFileSync } from "node:fs";
import type { Engine4Input } from "../../shared/marketEngine4.ts";
import { parseContract } from "../../shared/prozorroContracts.ts";
const json = (name: string) =>
  JSON.parse(readFileSync(`tests/fixtures/${name}`, "utf8"));
const now = Date.parse("2026-12-02T17:40:00Z");
export function actualAdaptiveInput(): Engine4Input {
  const contracts = [
      ...json("index4/contracts.json"),
      ...json("index4/adaptive-contracts.json"),
    ],
    fx = [
      ...json("index4/contract-fx.json"),
      ...json("index4/adaptive-contract-fx.json"),
    ];
  // Keep the unique actual dated FX rows; the two source captures overlap on 26 November.
  const unique = [...new Map(fx.map((r) => [r.date, r])).values()];
  return {
    market: {
      observedOn: "2026-12-02",
      observations: [],
      permissions: [],
      fx: json("index4/adaptive-survey-fx.json"),
      monthly: json("market3/world-bank-history.json"),
      context: [],
      coverage: [],
      benchmarks: [],
      inputRevision: "TEST_ONLY_PUBLIC_SOURCE_FIXTURES",
    },
    daily: json("index4/bcrp-daily.json"),
    history: [],
    calibration: [],
    rubFx: null,
    inputRevision: "TEST_ONLY_PUBLIC_SOURCE_FIXTURES",
    surveys: json("index4/adaptive-surveys.json"),
    contracts: contracts
      .flatMap((c) => parseContract(c, unique, now))
      .map((r) => ({
        record_key: r.recordKey,
        metal_ids: r.metalIds,
        value: r.value!,
        currency: r.currency!,
        unit: r.unit!,
        period_start: r.periodStart!,
        source_url: r.sourceUrl,
        record: r as unknown as NonNullable<
          Engine4Input["contracts"]
        >[number]["record"],
      })),
  };
}
