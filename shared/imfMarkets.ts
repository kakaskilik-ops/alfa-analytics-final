/** IMF statistical-data use is distinct from a licence to the underlying live exchange/agency feeds. */
import {
  parseCenterCsv,
  validateCenterObservation,
  type CenterObservation,
} from "./dataCenter.ts";

export const IMF_DATASET = "https://data.imf.org/en/datasets/IMF.RES%3APCPS";
export const IMF_TERMS = "https://www.imf.org/en/about/copyright-and-terms";
export const IMF_TECHNICAL =
  "https://www.imf.org/-/media/files/research/commodityprices/monthly/pcps-technical-documentation.pdf";
export const IMF_REQUEST =
  "https://api.imf.org/external/sdmx/3.0/data/dataflow/IMF.RES/PCPS/+/G001.PCOBA+PCHROM+PLMMODY+PALUM+PCOPP+PZINC+PTIN+PNICK+POILAPSP.USD.M?c%5BTIME_PERIOD%5D=ge:2000-01&format=csvfile";
export const IMF_SERIES: Record<
  string,
  {
    metal: string;
    specification: string;
    unit: string;
    role: string;
    upstream: string;
  }
> = {
  PALUM: {
    metal: "aluminum",
    specification: "IMF: Al ≥99.5%, LME spot, CIF UK; monthly average",
    unit: "USD/ton",
    role: "metal_reference",
    upstream: "lme_aluminum",
  },
  PCOPP: {
    metal: "copper",
    specification:
      "IMF: grade A cathode, LME spot, CIF European ports; monthly average",
    unit: "USD/ton",
    role: "metal_reference",
    upstream: "lme_copper",
  },
  PZINC: {
    metal: "zinc",
    specification:
      "IMF: high grade zinc (published description 98%); monthly average; physical specification needs confirmation",
    unit: "USD/ton",
    role: "metal_reference",
    upstream: "imf_zinc",
  },
  PTIN: {
    metal: "tin",
    specification: "IMF: standard grade tin, LME spot; monthly average",
    unit: "USD/ton",
    role: "metal_reference",
    upstream: "lme_tin",
  },
  PCOBA: {
    metal: "cobalt",
    specification:
      "IMF cobalt monthly reference; technical document: ≥99.80% LME, catalogue also says US cathodes; physical basis unresolved",
    unit: "USD/ton",
    role: "metal_reference",
    upstream: "imf_cobalt_basis_unresolved",
  },
  PCHROM: {
    metal: "chromium",
    specification:
      "IMF: chromium 99.2%, 99A, coarse/fine particles; monthly China reference, SMM lineage",
    unit: "USD/ton",
    role: "metal_reference",
    upstream: "smm_chromium_monthly_via_imf",
  },
  PLMMODY: {
    metal: "molybdenum",
    specification:
      "IMF: roasted molybdenum concentrate / MoO3, 57–63% Mo; published tonne basis, not pure metal",
    unit: "USD/ton",
    role: "related_material_only",
    upstream: "refinitiv_molybdenum_oxide",
  },
  PNICK: {
    metal: "cobalt",
    specification:
      "Nickel monthly reference; potential cobalt coproduct-market predictor, not a cobalt price",
    unit: "USD/ton",
    role: "related_market_only",
    upstream: "lme_nickel",
  },
  POILAPSP: {
    metal: "cobalt",
    specification:
      "Crude oil monthly average (Brent/WTI/Dubai); energy-market predictor, not a metal price",
    unit: "USD/barrel",
    role: "related_market_only",
    upstream: "imf_oil",
  },
};
export interface RelatedMarketPoint {
  code: string;
  date: string;
  value: number;
  sourceUrl: string;
  unit: string;
  role: string;
  upstream: string;
  specification: string;
}
/** Fixed reviewed indicators, actual USD levels only. Index/percentage/oxide values never become pure-metal observations. */
export function parseImfMarkets(
  raw: string,
  url: string,
  now = Date.now(),
): CenterObservation[] {
  if (url !== IMF_REQUEST || raw.length > 1048576)
    throw Error("dc_imf_source_rejected");
  const rows = parseCenterCsv(raw),
    seen = new Set<string>(),
    result: CenterObservation[] = [];
  if (rows.length > 5000 || !rows.length) throw Error("dc_imf_batch_size");
  for (const r of rows) {
    const config = IMF_SERIES[r.INDICATOR],
      date = /^(20\d{2})-M(0[1-9]|1[0-2])$/.exec(r.TIME_PERIOD);
    if (
      !config ||
      !date ||
      r.COUNTRY !== "G001" ||
      r.DATA_TRANSFORMATION !== "USD" ||
      r.FREQUENCY !== "M" ||
      r.SCALE !== "0" ||
      r.ACTION !== "R" ||
      r.STRUCTURE_ID !== "IMF.RES:PCPS(9.0.0)" ||
      (r.CURRENCY && r.CURRENCY !== "USD")
    )
      throw Error("dc_imf_schema_or_version_changed");
    if (
      !/^\d+(?:\.\d+)?$/.test(r.OBS_VALUE) ||
      !Number.isFinite(Number(r.OBS_VALUE)) ||
      Number(r.OBS_VALUE) <= 0
    )
      throw Error("dc_imf_invalid_price");
    const periodStart = `${date[1]}-${date[2]}-01`,
      periodEnd = `${date[1]}-${date[2]}-${new Date(Date.UTC(Number(date[1]), Number(date[2]), 0)).getUTCDate()}`;
    if (Date.parse(periodEnd) + 86400000 > now)
      throw Error("dc_imf_incomplete_or_future_month");
    const recordKey = `${r.INDICATOR}:${periodStart}`;
    if (seen.has(recordKey)) throw Error("dc_imf_duplicate_series_month");
    seen.add(recordKey);
    result.push(
      validateCenterObservation(
        {
          recordKey,
          metalIds: [config.metal],
          kind: "statistical_indicator",
          metric: "monthly_related_market_reference",
          value: Number(r.OBS_VALUE),
          unit: config.unit,
          currency: "USD",
          periodStart,
          periodEnd,
          datePrecision: "month",
          sourceUpdatedAt: null,
          sourceUrl: IMF_REQUEST,
          region: "IMF series-specific basis; not normalized across regions",
          specification: {
            code: r.INDICATOR,
            description: config.specification,
            role: config.role,
            upstream: config.upstream,
            taxStatus: "unknown",
            publicationVintageKnown: false,
            contractBasisConfirmed: false,
          },
          quality: {
            status: "accepted",
            reasons: [
              "monthly_reference_not_current_commercial_quote",
              ...(r.INDICATOR === "PCOBA"
                ? [
                    "catalogue_pound_name_conflicts_with_tonne_technical_document_and_workbook; physical_basis_unresolved",
                  ]
                : []),
            ],
          },
          provenance: {
            publisher:
              "International Monetary Fund, Primary Commodity Price System (PCPS)",
            dataset: IMF_DATASET,
            rightsUrl: IMF_TERMS,
            technicalDefinition: IMF_TECHNICAL,
            flow: r.STRUCTURE_ID,
            originalValue: r.OBS_VALUE,
            originalPeriod: r.TIME_PERIOD,
            normalization:
              "No currency, grade or contained-metal conversion at ingestion",
            publicPriceEligible: false,
          },
          isPriceInput: false,
        },
        now,
      ),
    );
  }
  if (
    Object.keys(IMF_SERIES).some(
      (c) => !result.some((r) => r.specification.code === c),
    )
  )
    throw Error("dc_imf_missing_reviewed_series");
  return result;
}

/** Defence in depth for the service-only input RPC; do not trust arbitrary user-supplied series metadata. */
export function checkedRelatedPoints(
  rows: RelatedMarketPoint[],
): RelatedMarketPoint[] {
  if (rows.length > 5000) throw Error("hybrid_series_capacity");
  return rows.filter((r) => {
    const c = IMF_SERIES[r.code];
    return (
      c &&
      c.unit === r.unit &&
      c.role === r.role &&
      c.upstream === r.upstream &&
      r.sourceUrl === IMF_REQUEST &&
      /^20\d{2}-(0[1-9]|1[0-2])-01$/.test(r.date) &&
      Number.isFinite(r.value) &&
      r.value > 0
    );
  });
}
