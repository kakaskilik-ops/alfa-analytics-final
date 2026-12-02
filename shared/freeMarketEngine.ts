/** Executable assessment orchestration. No network, LLM, subscription or inferred prices. */
import { METAL_IDS, isMetal } from "../supabase/functions/_shared/universe.ts";
import {
  assessCommercialSources,
  commercialKey,
  COMMERCIAL_METHOD,
  type CommercialObservation,
  type CommercialSpec,
  type DatedFx,
  type PriceRights,
} from "./commercialPrices.ts";

export interface FreeMarketInput {
  observedOn: string;
  audience: "private" | "public";
  specifications: CommercialSpec[];
  observations: CommercialObservation[];
  fx: DatedFx[];
}
/** Registry is a separate trusted operator input; never obtain it from submitted observations. */
export function runFreeMarketEngine(
  input: FreeMarketInput,
  registry: PriceRights[],
  now = Date.now(),
) {
  if (
    !input ||
    !Array.isArray(input.specifications) ||
    input.specifications.length > 52 ||
    !Array.isArray(input.observations) ||
    input.observations.length > 5000 ||
    !Array.isArray(input.fx) ||
    input.fx.length > 500 ||
    !Array.isArray(registry) ||
    registry.length > 200 ||
    !Number.isFinite(now) ||
    !["private", "public"].includes(input.audience) ||
    typeof input.observedOn !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(input.observedOn) ||
    !Number.isFinite(Date.parse(input.observedOn)) ||
    new Date(input.observedOn).toISOString().slice(0, 10) !==
      input.observedOn ||
    Date.parse(input.observedOn) > now
  )
    throw Error("invalid_engine_input");
  const ids = registry.map((r) => r?.sourceId);
  if (
    ids.some((id) => typeof id !== "string" || !id.trim()) ||
    new Set(ids).size !== ids.length
  )
    throw Error("ambiguous_source_registry");
  if (
    input.specifications.some((s) => !s || !isMetal(s.metalId)) ||
    input.observations.some((r) => !r || !isMetal(r.spec?.metalId))
  )
    throw Error("invalid_engine_metal");
  const keys = input.specifications.map(commercialKey);
  if (new Set(keys).size !== keys.length)
    throw Error("duplicate_engine_specification");
  const metals = METAL_IDS.map((metalId) => {
    const specifications = input.specifications.filter(
      (s) => s.metalId === metalId,
    );
    const observations = input.observations.filter(
      (r) => r.spec.metalId === metalId,
    );
    return {
      metalId,
      receivedObservations: observations.length,
      series: specifications.map((spec) => {
        try {
          return {
            specification: spec,
            ...assessCommercialSources(observations, registry, spec, {
              now,
              audience: input.audience,
              observedOn: input.observedOn,
              fx: input.fx,
            }),
          };
        } catch (error) {
          return {
            specification: spec,
            method: COMMERCIAL_METHOD,
            status: "invalid_specification" as const,
            price: null,
            reason:
              error instanceof Error ? error.message : "invalid_specification",
          };
        }
      }),
      status: specifications.length
        ? ("evaluated" as const)
        : ("specification_required" as const),
    };
  });
  return {
    method: COMMERCIAL_METHOD,
    generatedAt: new Date(now).toISOString(),
    observedOn: input.observedOn,
    audience: input.audience,
    budget: { allowedCost: 0, currency: "USD" as const, networkRequests: 0 },
    calculatedMetalCount: metals.filter((m) =>
      m.series.some((s) => s.status === "calculated_assessment"),
    ).length,
    // Calculation success and Argus equivalence are deliberately different claims.
    benchmarkAccuracy: "not_established" as const,
    priceStreamConnected: false as const,
    metals,
  };
}
