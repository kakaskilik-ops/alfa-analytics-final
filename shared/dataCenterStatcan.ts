import {
  type CenterObservation,
  normalizeMass,
  periodMonth,
  validateCenterObservation,
} from "./dataCenter.ts";
export const STATCAN_META_URL =
  "https://www150.statcan.gc.ca/t1/wds/rest/getCubeMetadata";
export const STATCAN_DATA_URL =
  "https://www150.statcan.gc.ca/t1/wds/rest/getDataFromCubePidCoordAndLatestNPeriods";
type Member = {
  memberId: number;
  memberNameEn: string;
  memberUomCode: number | null;
  terminated: number;
};
type Dimension = {
  dimensionPositionId: number;
  dimensionNameEn: string;
  member: Member[];
};
type Meta = {
  productId: string;
  cubeTitleEn: string;
  dimension: Dimension[];
  releaseTime: string;
};
const products: Record<
  string,
  { metalId: string; unit: "kg" | "tonne"; uom: number; scope: string }
> = {
  "Aluminum (metric tonnes)": {
    metalId: "aluminum",
    unit: "tonne",
    uom: 214,
    scope: "reported_aluminium_total_primary_grade_not_established",
  },
  "Cobalt, refined (kilograms)": {
    metalId: "cobalt",
    unit: "kg",
    uom: 192,
    scope: "refined",
  },
  "Copper, refined (kilograms)": {
    metalId: "copper",
    unit: "kg",
    uom: 192,
    scope: "refined",
  },
  "Zinc, refined (kilograms)": {
    metalId: "zinc",
    unit: "kg",
    uom: 192,
    scope: "refined",
  },
  "Molybdenum, recoverable (kilograms)": {
    metalId: "molybdenum",
    unit: "kg",
    uom: 192,
    scope: "recoverable_content_not_refined_metal",
  },
  "Niobium, concentrates (kilograms)": {
    metalId: "niobium",
    unit: "kg",
    uom: 192,
    scope: "concentrate_not_metal",
  },
  "Niobium, recoverable (kilograms)": {
    metalId: "niobium",
    unit: "kg",
    uom: 192,
    scope: "recoverable_content_not_refined_metal",
  },
  "Tantalum, concentrates (kilograms)": {
    metalId: "tantalum",
    unit: "kg",
    uom: 192,
    scope: "concentrate_not_metal",
  },
};
const variables: Record<string, string> = {
  "Quantity produced": "production_quantity",
  "Quantity shipped": "shipment_quantity",
  "Closing inventories": "closing_inventory",
};
export function statcanMetadata(input: unknown): Meta {
  if (!Array.isArray(input) || input[0]?.status !== "SUCCESS")
    throw Error("dc_statcan_metadata");
  const m = input[0].object as Meta;
  if (
    m.productId !== "16100019" ||
    m.cubeTitleEn !==
      "Production of metallic minerals in quantities, monthly" ||
    !Array.isArray(m.dimension) ||
    m.dimension.length !== 3
  )
    throw Error("dc_statcan_metadata");
  if (
    m.dimension.some((d) => !Array.isArray(d.member)) ||
    !m.dimension.some(
      (d) =>
        d.dimensionNameEn === "Geography" &&
        d.member.some((x) => x.memberNameEn === "Canada"),
    ) ||
    !m.dimension.some((d) => d.dimensionNameEn === "Products") ||
    !m.dimension.some((d) => d.dimensionNameEn === "Variables")
  )
    throw Error("dc_statcan_dimensions");
  return m;
}
/** Derive coordinate positions from the actual cube metadata; never assume product/variable order. */
export function statcanRequests(metadata: unknown) {
  const m = statcanMetadata(metadata),
    geo = m.dimension
      .find((d) => d.dimensionNameEn === "Geography")!
      .member.find((x) => x.memberNameEn === "Canada")!;
  const ps = m.dimension
    .find((d) => d.dimensionNameEn === "Products")!
    .member.filter((p) => products[p.memberNameEn] && p.terminated === 0);
  const vs = m.dimension
    .find((d) => d.dimensionNameEn === "Variables")!
    .member.filter((v) => variables[v.memberNameEn] && v.terminated === 0);
  if (ps.length !== 8 || vs.length !== 3)
    throw Error("dc_statcan_series_changed");
  return ps.flatMap((p) =>
    vs.map((v) => {
      if (p.memberUomCode !== products[p.memberNameEn].uom)
        throw Error("dc_statcan_unit_changed");
      const c = Array(10).fill(0);
      for (const d of m.dimension)
        c[d.dimensionPositionId - 1] =
          d.dimensionNameEn === "Geography"
            ? geo.memberId
            : d.dimensionNameEn === "Products"
              ? p.memberId
              : v.memberId;
      return { productId: 16100019, coordinate: c.join("."), latestN: 12 };
    }),
  );
}
export function parseStatcan(
  metadata: unknown,
  input: unknown,
  now = Date.now(),
): CenterObservation[] {
  const m = statcanMetadata(metadata),
    requested = new Set(statcanRequests(metadata).map((r) => r.coordinate));
  if (!Array.isArray(input) || input.length > 30)
    throw Error("dc_statcan_response");
  const pd = m.dimension.find((d) => d.dimensionNameEn === "Products")!,
    vd = m.dimension.find((d) => d.dimensionNameEn === "Variables")!;
  const out: CenterObservation[] = [],
    seen = new Set<string>();
  for (const response of input) {
    if (response?.status !== "SUCCESS") continue; // An unpublished/suppressed coordinate is not a zero observation.
    const b = response.object;
    if (
      b?.productId !== 16100019 ||
      !requested.has(b.coordinate) ||
      !Array.isArray(b.vectorDataPoint) ||
      b.vectorDataPoint.length > 12 ||
      seen.has(b.coordinate)
    )
      throw Error("dc_statcan_coordinate");
    seen.add(b.coordinate);
    const c = b.coordinate.split(".").map(Number),
      product = pd.member.find(
        (x) => x.memberId === c[pd.dimensionPositionId - 1],
      )!,
      variable = vd.member.find(
        (x) => x.memberId === c[vd.dimensionPositionId - 1],
      )!,
      p = products[product.memberNameEn];
    for (const d of b.vectorDataPoint) {
      if (d.securityLevelCode !== 0 || d.symbolCode !== 0) continue; // x, confidential, not available, etc.; never replace with 0.
      if (
        d.scalarFactorCode !== 0 ||
        d.frequencyCode !== 6 ||
        typeof d.value !== "number" ||
        !Number.isFinite(d.value) ||
        d.value < 0 ||
        !/^20\d{2}-(0[1-9]|1[0-2])-01$/.test(d.refPer)
      )
        throw Error("dc_statcan_unit_or_value");
      const period = periodMonth(d.refPer.slice(0, 7));
      out.push(
        validateCenterObservation(
          {
            recordKey: `${b.coordinate}:${d.refPer}`,
            metalIds: [p.metalId],
            kind: "statistical_indicator",
            metric: variables[variable.memberNameEn],
            value: d.value,
            unit: p.unit,
            currency: null,
            ...period,
            datePrecision: "month",
            sourceUpdatedAt: null,
            sourceUrl: STATCAN_DATA_URL,
            region: "Канада, национальный итог",
            specification: {
              description: product.memberNameEn,
              scope: p.scope,
              massBasis: "as_reported",
              taxStatus: "not_applicable",
            },
            quality: {
              status: "accepted",
              reasons:
                d.statusCode !== 0 ? [`source_status_${d.statusCode}`] : [],
            },
            provenance: {
              provider: "Statistics Canada",
              upstreamGroup: "statcan-nrcan:CAN-mineral-production",
              table: "16-10-0019-01",
              coordinate: b.coordinate,
              vectorId: b.vectorId,
              fieldPath: `vectorDataPoint[refPer=${d.refPer}].value`,
              releaseTimeUnzoned: d.releaseTime,
              originalDecimals: d.decimals,
              scalarFactorCode: d.scalarFactorCode,
              missingSeries: input.filter((r) => r.status !== "SUCCESS").length,
              licenseUrl: "https://www.statcan.gc.ca/en/reference/licence",
              limitation:
                "Производство, отгрузки и запасы — разные ряды. Concentrate/recoverable не refined. Таймзона releaseTime не предполагается; decimals уже применён WDS.",
            },
            normalization: normalizeMass(d.value, p.unit),
            isPriceInput: false,
          },
          now,
        ),
      );
    }
  }
  return out;
}
