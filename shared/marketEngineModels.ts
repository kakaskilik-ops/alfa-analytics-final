import { METAL_IDS } from "../supabase/functions/_shared/universe.ts";
import { nbsSurveyContext } from "./nbsMarketSurvey.ts";
import { lmeBookContext } from "./lmeMifid.ts";
import {
  assessCommercialSources,
  commercialKey,
  COMMERCIAL_METHOD,
  type CommercialObservation,
  type PriceRights,
  type DatedFx,
} from "./commercialPrices.ts";

/** Product-specific model definitions, not trained coefficients or current price observations. */
export const MARKET_MODELS = [
  {
    metalId: "tungsten",
    symbol: "W",
    structure: "otc_metal",
    material: "Чистый W: слиток/пруток; порошок отдельным рядом",
    exclude: "APT, WO3, концентрат, карбид и тяжёлые сплавы",
  },
  {
    metalId: "molybdenum",
    symbol: "Mo",
    structure: "otc_metal",
    material: "Чистый Mo: пруток/слиток; порошок отдельным рядом",
    exclude: "Оксид Mo и FeMo",
  },
  {
    metalId: "ferromolybdenum",
    symbol: "FeMo",
    structure: "contained_metal",
    material: "FeMo: сорт и база kg сплава / kg Mo обязательны",
    exclude: "Неизвестное содержание Mo, оксид и чистый Mo",
  },
  {
    metalId: "ferrotungsten",
    symbol: "FeW",
    structure: "contained_metal",
    material: "FeW: сорт и база kg сплава / kg W обязательны",
    exclude: "Неизвестное содержание W, APT и чистый W",
  },
  {
    metalId: "tin",
    symbol: "Sn",
    structure: "exchange_physical",
    material: "Рафинированное олово: сорт, склад, премия и доставка",
    exclude: "Фьючерс без срока/базиса и припой",
  },
  {
    metalId: "zinc",
    symbol: "Zn",
    structure: "exchange_physical",
    material: "Цинк: чистота SHG/иной сорт сохраняется отдельно",
    exclude: "Цинковые сплавы, оксиды, неизвестный базис futures",
  },
  {
    metalId: "copper",
    symbol: "Cu",
    structure: "exchange_physical",
    material: "Катодная медь: grade A/иной сорт, регион и поставка",
    exclude: "Лом, концентрат, голая премия и неизвестный контракт HG",
  },
  {
    metalId: "aluminum",
    symbol: "Al",
    structure: "exchange_physical",
    material: "Первичный нелегированный Al: сорт и физическая премия",
    exclude: "Алюминиевые сплавы, заготовка/прокат без отдельного ряда",
  },
  {
    metalId: "chromium",
    symbol: "Cr",
    structure: "otc_metal",
    material: "Металлический Cr: чистота, примеси, форма",
    exclude: "Феррохром, хромит и оксид",
  },
  {
    metalId: "cobalt",
    symbol: "Co",
    structure: "exchange_otc",
    material: "Кобальтовый металл: стандартный/сплавный сорт и доставка",
    exclude: "Сульфат, гидроксид, оксид; объём futures не физические покупки",
  },
  {
    metalId: "zirconium",
    symbol: "Zr",
    structure: "otc_metal",
    material: "Zr: губка/слиток/пруток отдельно; чистота и Hf при наличии",
    exclude: "Циркон, оксид, неустановленный nuclear grade",
  },
  {
    metalId: "niobium",
    symbol: "Nb",
    structure: "otc_metal",
    material: "Металлический Nb: чистота и форма; календарь редких публикаций",
    exclude: "Феррониобий, оксид, смешанные HS-группы",
  },
  {
    metalId: "tantalum",
    symbol: "Ta",
    structure: "otc_metal",
    material: "Ta: слиток/пруток/порошок отдельно, точная чистота",
    exclude: "Танталит, Ta2O5 и стоимость руды по содержанию оксида",
  },
] as const;

type Row = Record<string, unknown>;
const finite = (v: unknown) =>
  v !== null && v !== undefined && Number.isFinite(Number(v));
const percent = (a: number, b: number) => (b > 0 ? (a / b - 1) * 100 : null);

/** Context metrics are never price inputs and never change commercial acceptance counts. */
export function marketContextFor(
  metalId: string,
  context: { monthly?: Row[]; trade?: Row[]; fx?: Row[]; signals?: Row[] },
) {
  const monthly = (context.monthly ?? [])
    .filter(
      (r) => r.metal_id === metalId && finite(r.price) && Number(r.price) > 0,
    )
    .sort((a, b) =>
      String(b.period_start).localeCompare(String(a.period_start)),
    );
  const monthlyGroups = new Map<string, Row[]>();
  for (const r of monthly) {
    const key = JSON.stringify([
      r.source_id,
      r.specification,
      r.currency,
      r.unit,
      r.region,
    ]);
    monthlyGroups.set(key, [...(monthlyGroups.get(key) ?? []), r]);
  }
  const monthlySeries = [...monthlyGroups.values()].map((rows) => {
    const periods = new Map<string, Row>();
    for (const row of [...rows].sort((a, b) =>
      String(b.retrieved_at).localeCompare(String(a.retrieved_at)),
    ))
      if (!periods.has(String(row.period_start)))
        periods.set(String(row.period_start), row);
    rows = [...periods.values()].sort((a, b) =>
      String(b.period_start).localeCompare(String(a.period_start)),
    );
    const latest = rows[0],
      previous = rows[1],
      values = rows.slice(0, 12).map((r) => Number(r.price));
    return {
      type: "monthly_reference",
      source: latest.source_id,
      url: latest.source_url,
      period: latest.period_start,
      specification: latest.specification,
      currency: latest.currency,
      unit: latest.unit,
      latest: Number(latest.price),
      previous: previous ? Number(previous.price) : null,
      changePct: previous
        ? percent(Number(latest.price), Number(previous.price))
        : null,
      mean: values.reduce((a, b) => a + b, 0) / values.length,
      minimum: Math.min(...values),
      maximum: Math.max(...values),
      observations: values.length,
      priceInput: false,
    };
  });
  const tradeGroups = new Map<string, Row[]>();
  for (const r of (context.trade ?? []).filter(
    (r) => r.metal_id === metalId && finite(r.value) && Number(r.value) >= 0,
  )) {
    const key = JSON.stringify([
      r.source_id,
      r.metric,
      r.country_code,
      r.commodity_code,
      r.unit,
      r.estimated,
      r.source_aggregate,
      r.source_reported,
    ]);
    tradeGroups.set(key, [...(tradeGroups.get(key) ?? []), r]);
  }
  const trade = [...tradeGroups.values()].map((rows) => {
    rows.sort((a, b) => Number(b.period_year) - Number(a.period_year));
    const a = rows[0],
      b = rows.find((r) => Number(r.period_year) === Number(a.period_year) - 1);
    return {
      type: a.metric,
      source: a.source_id,
      url: a.source_url,
      period: a.period_year,
      country: a.country,
      commodityCode: a.commodity_code,
      specification: a.product_description,
      unit: a.unit,
      value: Number(a.value),
      previous: b ? Number(b.value) : null,
      changePct: b ? percent(Number(a.value), Number(b.value)) : null,
      estimated: a.estimated === true,
      priceInput: false,
    };
  });
  const signals = (context.signals ?? []).filter((r) => r.metal_id === metalId);
  return {
    monthly: monthlySeries,
    trade,
    signals,
    surveys: nbsSurveyContext(signals, context.fx ?? []),
    orderBooks: lmeBookContext(signals),
    fxPairs: new Set(
      (context.fx ?? []).map((r) => r.base_currency + "/" + r.quote_currency),
    ).size,
    limitation:
      "Статистика торговли/производства, позиции и месячные средние — контекст; стоимость импорта не рыночная котировка.",
  };
}

/** Chooses methods from actual market evidence, independently for each physical product series. */
export function evaluateMarketModels(
  input: {
    permissions: PriceRights[];
    observations: CommercialObservation[];
    context: {
      monthly?: Row[];
      trade?: Row[];
      fx?: Row[];
      signals?: Row[];
    };
  },
  now = Date.now(),
) {
  if (
    !input ||
    !Array.isArray(input.permissions) ||
    !Array.isArray(input.observations) ||
    input.observations.length > 5000
  )
    throw Error("invalid_runtime_input");
  const fx: DatedFx[] = (input.context.fx ?? []).flatMap((r) =>
    r.quote_currency === "USD" &&
    ["CNY", "EUR", "RUB"].includes(String(r.base_currency)) &&
    finite(r.rate) &&
    Number(r.rate) > 0
      ? [
          {
            date: String(r.rate_date).slice(0, 10),
            from: r.base_currency as DatedFx["from"],
            to: "USD" as const,
            rate: Number(r.rate),
            sourceUrl: String(r.source_url ?? ""),
          },
        ]
      : [],
  );
  const models = MARKET_MODELS.map((profile) => {
    const evidence = input.observations.filter(
      (r) => r.spec?.metalId === profile.metalId,
    );
    const groups = new Map<string, CommercialObservation[]>();
    for (const row of evidence) {
      const target = {
        ...row.spec,
        taxStatus:
          row.spec.taxStatus === "included"
            ? ("excluded" as const)
            : row.spec.taxStatus,
      };
      const key = JSON.stringify([commercialKey(target), row.observedOn]);
      groups.set(key, [...(groups.get(key) ?? []), row]);
    }
    const series = [...groups.values()]
      .map((rows) => {
        try {
          const target = {
            ...rows[0].spec,
            taxStatus:
              rows[0].spec.taxStatus === "included"
                ? ("excluded" as const)
                : rows[0].spec.taxStatus,
          };
          const result = assessCommercialSources(
            rows,
            input.permissions,
            target,
            { now, audience: "private", observedOn: rows[0].observedOn, fx },
          );
          if (result.status !== "calculated_assessment")
            return {
              spec: rows[0].spec,
              observedOn: rows[0].observedOn,
              ...result,
            };
          let price = result.price,
            calculation = "independent_source_weighted_assessment";
          let transactionVolume: {
            id: string;
            productKg: number;
            basisKg: number;
          }[] = [];
          const used = result.inputs.map((i) => ({
            row: rows.find((r) => r.id === i.id)!,
            normalized: i.normalized.mean,
          }));
          if (used.every((r) => r.row.kind === "verified_trade")) {
            const weights = used.map((r) => {
              let kg = r.row.lotKg!;
              if (rows[0].spec.massBasis !== "product") {
                const assay = r.row.certifiedContent;
                if (
                  !assay ||
                  !(assay.fraction > 0 && assay.fraction <= 1) ||
                  assay.element !==
                    (rows[0].spec.massBasis === "contained_mo" ? "Mo" : "W") ||
                  !/^https:\/\//.test(assay.evidenceUrl)
                )
                  throw Error("contained_volume_assay_required");
                kg *= assay.fraction;
              }
              return kg;
            });
            if (!weights.every((w) => Number.isFinite(w) && w > 0))
              throw Error("invalid_trade_volume");
            const total = weights.reduce((a, b) => a + b, 0);
            if (Math.max(...weights) / total > 0.5)
              throw Error("trade_volume_concentration_review");
            price =
              used.reduce((sum, r, i) => sum + r.normalized * weights[i], 0) /
              total;
            result.inputs.forEach((r, i) => {
              r.weight = weights[i] / total;
            });
            transactionVolume = used.map((r, i) => ({
              id: r.row.id,
              productKg: r.row.lotKg!,
              basisKg: weights[i],
            }));
            calculation = "verified_transaction_vwap";
          }
          const values = result.inputs.map((r) => r.normalized.mean),
            mean = values.reduce((a, b) => a + b, 0) / values.length;
          const sampleStd = Math.sqrt(
            values.reduce((s, v) => s + (v - mean) ** 2, 0) /
              (values.length - 1),
          );
          const validUntil = new Date(
            Math.min(
              ...used.map((r) => Date.parse(r.row.validUntil)),
              ...used
                .filter((r) => r.row.firmUntil)
                .map((r) => Date.parse(r.row.firmUntil!)),
            ),
          ).toISOString();
          return {
            ...result,
            price,
            calculation,
            minimum:
              calculation === "verified_transaction_vwap"
                ? Math.min(...values)
                : result.minimum,
            maximum:
              calculation === "verified_transaction_vwap"
                ? Math.max(...values)
                : result.maximum,
            rangeMethod:
              calculation === "verified_transaction_vwap"
                ? "observed_transaction_envelope"
                : result.rangeMethod,
            transactionVolume,
            validUntil,
            uncertainty: {
              sampleStdUsdKg: sampleStd,
              sourceMeanSpreadPct:
                ((Math.max(...values) - Math.min(...values)) / mean) * 100,
              interpretation:
                "Наблюдаемый разброс источников, не доверительный интервал и не вероятность прогноза",
            },
          };
        } catch (error) {
          return {
            status: "review_required" as const,
            price: null,
            spec: rows[0].spec,
            observedOn: rows[0].observedOn,
            reason: error instanceof Error ? error.message : "invalid_evidence",
          };
        }
      })
      .sort((a, b) => String(b.observedOn).localeCompare(String(a.observedOn)));
    const assessments = series.filter(
      (s) => s.status === "calculated_assessment",
    );
    return {
      metalId: profile.metalId,
      profile,
      context: marketContextFor(profile.metalId, input.context),
      assessments,
      diagnostics: series.filter((s) => s.status !== "calculated_assessment"),
      status: assessments.length
        ? "calculated_assessment"
        : "insufficient_commercial_evidence",
      missing: assessments.length
        ? []
        : [
            "Три независимых сопоставимых бесплатных свидетельства с подтверждёнными условиями и датами",
          ],
    };
  });
  return {
    method: COMMERCIAL_METHOD,
    generatedAt: new Date(now).toISOString(),
    budgetUsd: 0,
    calculatedMetalCount: models.filter((m) => m.assessments.length > 0).length,
    metals: models,
    accuracyAgainstArgus: "not_established",
    contextIsCommercialPrice: false,
    requiredMetalCount: 10,
    // The full release acceptance also requires real site display and verified automation.
    priceGoalComplete: false,
    universe: [...METAL_IDS],
  };
}
