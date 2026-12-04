import { classifyMonitorMaterial, sourceDay } from "./monitor.ts";
import { METAL_IDS } from "../supabase/functions/_shared/universe.ts";

export const DATA_CENTER_STAGE = "data_collection_only" as const;
export type ObservationKind =
  | "statistical_indicator"
  | "reference_fx"
  | "exchange_bid"
  | "exchange_ask"
  | "exchange_trade"
  | "tender_estimate"
  | "submitted_bid"
  | "contract_award"
  | "signed_contract"
  | "executed_trade"
  | "commercial_offer"
  | "published_assessment"
  | "forecast"
  | "tender_event";
export interface CenterObservation {
  recordKey: string;
  metalIds: string[];
  kind: ObservationKind;
  metric: string;
  value: number | null;
  unit: string | null;
  currency: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  datePrecision: "day" | "month" | "year" | "period" | "unknown";
  sourceUpdatedAt: string | null;
  sourceUrl: string;
  region: string;
  specification: Record<string, unknown>;
  quality: { status: "accepted" | "quarantined"; reasons: string[] };
  provenance: Record<string, unknown>;
  isPriceInput: false;
  [key: string]: unknown;
}
const object = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};
const array = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const safeText = (v: unknown, max = 5000) =>
  typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null;
export function periodMonth(s: string) {
  if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(s)) throw Error("dc_invalid_period");
  const [y, m] = s.split("-").map(Number);
  return {
    periodStart: s + "-01",
    periodEnd: s + "-" + new Date(Date.UTC(y, m, 0)).getUTCDate(),
  };
}
export function normalizeMass(value: number, unit: string) {
  const factor: Record<string, number> = {
    kg: 1,
    KGM: 1,
    t: 1000,
    ton: 1000,
    tonne: 1000,
    TNE: 1000,
    "100kg": 100,
    g: 0.001,
    GRM: 0.001,
    lb: 0.45359237,
    LBR: 0.45359237,
  };
  if (
    !Number.isFinite(value) ||
    value < 0 ||
    !Object.prototype.hasOwnProperty.call(factor, unit)
  )
    return null;
  return {
    valueKg: value * factor[unit],
    factor: factor[unit],
    originalValue: value,
    originalUnit: unit,
  };
}
export function convertDatedCurrency(
  value: number,
  from: string,
  to: string,
  date: string,
  fx: Record<string, unknown>[],
) {
  if (!Number.isFinite(value) || value < 0 || !sourceDay(date)) return null;
  if (from === to) return { value, method: "identity", date };
  const matches = fx.filter(
    (r) =>
      r.base === from &&
      r.quote === to &&
      r.date === date &&
      typeof r.rate === "number" &&
      r.rate > 0 &&
      Number.isFinite(r.rate) &&
      /^https:\/\//.test(String(r.url)),
  );
  if (new Set(matches.map((r) => r.rate)).size !== 1) return null;
  return {
    value: value * Number(matches[0].rate),
    method: "exact_dated_reference_fx",
    date,
    sourceUrl: String(matches[0].url),
  };
}
export function parseCenterCsv(csv: string): Record<string, string>[] {
  if (csv.length > 10000000) throw Error("dc_csv_size");
  // A UTF-8 BOM precedes the first quoted header in some official CSV exports.
  // Remove only the transport marker, before quote parsing; embedded quotes and
  // uneven columns remain errors rather than silently repaired observations.
  csv = csv.replace(/^\uFEFF/, "");
  const rows: string[][] = [],
    row: string[] = [];
  let cell = "",
    quoted = false;
  for (let i = 0; i < csv.length; i++) {
    const c = csv[i];
    if (c === '"') {
      if (quoted && csv[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (quoted || cell === "") quoted = !quoted;
      else throw Error("dc_csv_quote");
    } else if (c === "," && !quoted) {
      row.push(cell);
      cell = "";
    } else if ((c === "\n" || c === "\r") && !quoted) {
      if (c === "\r" && csv[i + 1] === "\n") i++;
      row.push(cell);
      if (row.some(Boolean)) rows.push([...row]);
      row.length = 0;
      cell = "";
    } else cell += c;
  }
  if (quoted) throw Error("dc_csv_quote");
  if (cell || row.length) {
    row.push(cell);
    rows.push([...row]);
  }
  const header = rows.shift()?.map((s) => s.replace(/^\uFEFF/, ""));
  if (!header?.length || new Set(header).size !== header.length)
    throw Error("dc_csv_header");
  return rows.map((r) => {
    if (r.length !== header.length) throw Error("dc_csv_columns");
    return Object.fromEntries(header.map((h, i) => [h, r[i]]));
  });
}
export function validateCenterObservation(
  r: CenterObservation,
  now = Date.now(),
) {
  if (
    !r.recordKey ||
    r.recordKey.length > 1000 ||
    !Array.isArray(r.metalIds) ||
    r.metalIds.some(
      (id) => !METAL_IDS.includes(id as (typeof METAL_IDS)[number]),
    ) ||
    new Set(r.metalIds).size !== r.metalIds.length ||
    r.isPriceInput !== false ||
    !["accepted", "quarantined"].includes(r.quality?.status) ||
    !Array.isArray(r.quality.reasons) ||
    !/^https:\/\//.test(r.sourceUrl) ||
    (r.currency !== null && !/^[A-Z]{3}$/.test(r.currency)) ||
    (r.value !== null && (!Number.isFinite(r.value) || r.value < 0))
  )
    throw Error("dc_invalid_observation");
  for (const d of [r.periodStart, r.periodEnd])
    if (
      d !== null &&
      (!sourceDay(d) || (r.kind !== "forecast" && Date.parse(d) > now + 120000))
    )
      throw Error("dc_invalid_period");
  if (r.periodStart && r.periodEnd && r.periodStart > r.periodEnd)
    throw Error("dc_invalid_period");
  if (
    r.sourceUpdatedAt !== null &&
    (!/T.*(?:Z|[+-]\d{2}:?\d{2})$/.test(r.sourceUpdatedAt) ||
      !Number.isFinite(Date.parse(r.sourceUpdatedAt)) ||
      Date.parse(r.sourceUpdatedAt) > now + 120000)
  )
    throw Error("dc_invalid_source_timestamp");
  if (r.kind === "executed_trade") {
    if (
      r.deliveryConfirmed !== true ||
      r.firmEvidence !== true ||
      r.includesServices !== false ||
      r.allocatedToMetal !== true
    )
      throw Error("dc_unverified_trade");
  }
  if (
    r.kind === "exchange_trade" &&
    (r.executionConfirmed !== true ||
      r.firmEvidence !== true ||
      !["futures", "exchange_cash"].includes(String(r.marketBasis)) ||
      !r.specification.contractCode)
  )
    throw Error("dc_unverified_exchange_trade");
  const u = new URL(r.sourceUrl);
  if (u.username || u.password || u.port) throw Error("dc_invalid_source_url");
  return r;
}

export const EUROSTAT_ENDPOINT =
  "https://ec.europa.eu/eurostat/api/comext/dissemination/statistics/1.0/data/DS-045409";
export const EUROSTAT_PRODUCTS = {
  "810110": {
    metalId: "tungsten",
    match: /tungsten powders/i,
    scope: "powder",
  },
  "810210": {
    metalId: "molybdenum",
    match: /molybdenum powders/i,
    scope: "powder",
  },
  "720270": {
    metalId: "ferromolybdenum",
    match: /ferro-molybdenum/i,
    scope: "ferroalloy_content_unknown",
  },
  "720280": {
    metalId: "ferrotungsten",
    match: /ferro-tungsten and ferro-silico-tungsten/i,
    scope: "mixed_customs_group",
  },
  "800110": {
    metalId: "tin",
    match: /unwrought tin.*not alloyed/i,
    scope: "unwrought",
  },
  "790111": {
    metalId: "zinc",
    match: /unwrought zinc.*99,99/i,
    scope: "unwrought",
  },
  "740311": { metalId: "copper", match: /copper.*cathodes/i, scope: "cathode" },
  "760110": {
    metalId: "aluminum",
    match: /aluminium.*not alloyed.*unwrought/i,
    scope: "unwrought",
  },
  "811221": {
    metalId: "chromium",
    match: /unwrought chromium.*powders/i,
    scope: "unwrought_and_powder",
  },
  "810520": {
    metalId: "cobalt",
    match: /cobalt mattes.*intermediate/i,
    scope: "mixed_customs_group",
  },
  "810921": {
    metalId: "zirconium",
    match: /unwrought zirconium.*hafnium/i,
    scope: "unwrought_and_powder_low_hafnium",
  },
  "81129240": {
    metalId: "niobium",
    match: /unwrought niobium.*powders/i,
    scope: "unwrought_and_powder",
  },
  "810320": {
    metalId: "tantalum",
    match: /unwrought tantalum.*powders/i,
    scope: "unwrought_and_powder",
  },
} as const;
export function eurostatRequest(now = Date.now()) {
  const date = new Date(now),
    u = new URL(EUROSTAT_ENDPOINT);
  const previous = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 0),
  )
    .toISOString()
    .slice(0, 7);
  for (const [k, v] of Object.entries({
    lang: "en",
    freq: "M",
    reporter: "DE",
    partner: "WORLD",
    // Ten years provide a meaningful paired price/flow history; the fixed 13-product
    // request still stays below the parser's 10,000-cell and ingestion limits.
    sinceTimePeriod: `${date.getUTCFullYear() - 9}-01`,
    untilTimePeriod: previous,
  }))
    u.searchParams.set(k, v);
  for (const p of Object.keys(EUROSTAT_PRODUCTS))
    u.searchParams.append("product", p);
  for (const f of ["1", "2"]) u.searchParams.append("flow", f);
  for (const i of ["VALUE_IN_EUROS", "QUANTITY_IN_100KG"])
    u.searchParams.append("indicators", i);
  return u.href;
}
/** Official JSON-stat dimensions, including missing values and exact CN classification. */
export function parseEurostat(
  input: unknown,
  url: string,
  now = Date.now(),
): CenterObservation[] {
  const request = new URL(url),
    endpoint = new URL(EUROSTAT_ENDPOINT);
  if (
    request.origin !== endpoint.origin ||
    request.pathname !== endpoint.pathname ||
    request.username ||
    request.password
  )
    throw Error("dc_eurostat_source");
  const b = object(input),
    ids = b.id as string[],
    sizes = b.size as number[],
    dims = object(b.dimension),
    values = object(b.value);
  if (
    b.source !== "ESTAT" ||
    b.class !== "dataset" ||
    JSON.stringify(ids) !==
      JSON.stringify([
        "freq",
        "reporter",
        "partner",
        "product",
        "flow",
        "indicators",
        "time",
      ]) ||
    sizes.length !== ids.length ||
    sizes.some((s) => !Number.isInteger(s) || s < 1) ||
    Object.keys(values).length > 10000
  )
    throw Error("dc_eurostat_schema");
  const codes = ids.map((id) =>
    Object.entries(
      object(object(dims[id]).category).index as Record<string, number>,
    )
      .sort((a, b) => a[1] - b[1])
      .map(([code]) => code),
  );
  if (
    codes[0].join() !== "M" ||
    codes[1].join() !== "DE" ||
    codes[2].join() !== "WORLD" ||
    codes.some((c, i) => c.length !== sizes[i])
  )
    throw Error("dc_eurostat_dimensions");
  const labels = object(object(object(dims.product).category).label),
    status = typeof b.status === "string" ? b.status : object(b.status);
  const out: CenterObservation[] = [];
  for (const [index, v] of Object.entries(values)) {
    let n = Number(index);
    if (!/^\d+$/.test(index) || n >= sizes.reduce((a, b) => a * b, 1))
      throw Error("dc_eurostat_index");
    const coords: number[] = Array(ids.length).fill(0);
    for (let i = ids.length - 1; i >= 0; i--) {
      coords[i] = n % sizes[i];
      n = Math.floor(n / sizes[i]);
    }
    const selected = Object.fromEntries(
      ids.map((id, i) => [id, codes[i][coords[i]]]),
    );
    const p =
      EUROSTAT_PRODUCTS[selected.product as keyof typeof EUROSTAT_PRODUCTS];
    if (
      !p ||
      !p.match.test(String(labels[selected.product])) ||
      !["1", "2"].includes(selected.flow) ||
      !["VALUE_IN_EUROS", "QUANTITY_IN_100KG"].includes(selected.indicators)
    )
      throw Error("dc_eurostat_product_or_unit_changed");
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0)
      throw Error("dc_eurostat_value");
    const flag = typeof status === "string" ? status : (status[index] ?? null);
    if (flag === "c" || flag === "C") continue;
    const money = selected.indicators === "VALUE_IN_EUROS",
      period = periodMonth(selected.time);
    // Stable single-cell citation and semantic coordinates prevent every overlapping
    // history window/dataset timestamp from creating thousands of false revisions.
    // The full batch URL, JSON indices and dataset update timestamp remain in raw provenance.
    const cellUrl = new URL(EUROSTAT_ENDPOINT);
    for (const [k, v] of Object.entries({
      lang: "en",
      freq: "M",
      reporter: "DE",
      partner: "WORLD",
      product: selected.product,
      flow: selected.flow,
      indicators: selected.indicators,
      sinceTimePeriod: selected.time,
      untilTimePeriod: selected.time,
    }))
      cellUrl.searchParams.set(k, v);
    out.push(
      validateCenterObservation(
        {
          recordKey: [
            selected.product,
            selected.flow,
            selected.indicators,
            selected.time,
          ].join(":"),
          metalIds: [p.metalId],
          kind: "statistical_indicator",
          metric: `${selected.flow === "1" ? "import" : "export"}_${money ? "value" : "mass"}`,
          value: v,
          unit: money ? "EUR" : "100kg",
          currency: money ? "EUR" : null,
          ...period,
          datePrecision: "month",
          sourceUpdatedAt: null,
          sourceUrl: cellUrl.href,
          region: "Германия; таможенный репортёр, не место поставки",
          specification: {
            commodityCode: selected.product,
            description: String(labels[selected.product]),
            scope: p.scope,
            massBasis: "product_as_customs_reported",
            taxStatus: "unknown",
            vatRate: null,
          },
          quality: {
            status: "accepted",
            reasons: flag ? [`source_status_${flag}`] : [],
          },
          provenance: {
            provider: "Eurostat Comext",
            upstreamGroup: "customs:DE",
            fieldPath: "JSON-stat value at exact dimension coordinates",
            dimensionCoordinates: selected,
            timestampMeaning:
              "individual observation update unknown; dataset updated timestamp retained in raw batch",
            status: flag,
            flow: selected.flow,
            partner: "WORLD",
            licenseUrl: "https://ec.europa.eu/eurostat/help/copyright-notice",
          },
          normalization: money ? null : normalizeMass(v, "100kg"),
          isPriceInput: false,
        },
        now,
      ),
    );
  }
  return out;
}
export const BANK_CANADA_URL =
  "https://www.bankofcanada.ca/valet/observations/FXUSDCAD,FXEURCAD,FXCNYCAD/json?recent=30";
export function parseBankCanada(
  input: unknown,
  url = BANK_CANADA_URL,
  now = Date.now(),
): CenterObservation[] {
  const b = object(input),
    details = object(b.seriesDetail);
  if (!Array.isArray(b.observations) || b.observations.length > 40)
    throw Error("dc_boc_schema");
  const out: CenterObservation[] = [];
  for (const x of b.observations) {
    const r = object(x),
      day = sourceDay(r.d);
    if (!day) throw Error("dc_boc_date");
    for (const [code, base] of [
      ["FXUSDCAD", "USD"],
      ["FXEURCAD", "EUR"],
      ["FXCNYCAD", "CNY"],
    ]) {
      if (object(details[code]).label !== `${base}/CAD`)
        throw Error("dc_boc_series");
      const raw = object(r[code]).v;
      if (raw === undefined) continue;
      const value =
        typeof raw === "string" && /^\d+(?:\.\d+)?$/.test(raw)
          ? Number(raw)
          : NaN;
      if (!Number.isFinite(value) || value <= 0) throw Error("dc_boc_value");
      out.push(
        validateCenterObservation(
          {
            recordKey: `${code}:${day}`,
            metalIds: [],
            kind: "reference_fx",
            metric: "daily_average_fx",
            value,
            unit: `CAD/${base}`,
            currency: "CAD",
            periodStart: day,
            periodEnd: day,
            datePrecision: "day",
            sourceUpdatedAt: null,
            sourceUrl: url,
            region: "Bank of Canada reference methodology",
            specification: {
              baseCurrency: base,
              quoteCurrency: "CAD",
              taxStatus: "not_applicable",
            },
            quality: { status: "accepted", reasons: [] },
            provenance: {
              provider: "Bank of Canada",
              upstreamGroup: "bank-canada:reference_fx",
              fieldPath: `observations[d=${day}].${code}.v`,
              licenseUrl: "https://www.bankofcanada.ca/terms/",
              limitation:
                "Справочная средняя за день; не биржевой realtime Bid/Ask",
            },
            isPriceInput: false,
          },
          now,
        ),
      );
    }
  }
  return out;
}
export const ECB_URL =
  "https://data-api.ecb.europa.eu/service/data/EXR/D.USD.EUR.SP00.A?format=csvdata&lastNObservations=35";
export function parseEcb(
  csv: string,
  url = ECB_URL,
  now = Date.now(),
): CenterObservation[] {
  return parseCenterCsv(csv).map((r) => {
    const day = sourceDay(r.TIME_PERIOD),
      value = Number(r.OBS_VALUE);
    if (
      !day ||
      r.KEY !== "EXR.D.USD.EUR.SP00.A" ||
      r.CURRENCY !== "USD" ||
      r.CURRENCY_DENOM !== "EUR" ||
      r.OBS_VALUE === "" ||
      !Number.isFinite(value) ||
      value <= 0 ||
      r.UNIT_MULT !== "0"
    )
      throw Error("dc_ecb_schema_or_unit");
    return validateCenterObservation(
      {
        recordKey: `USD:EUR:${day}`,
        metalIds: [],
        kind: "reference_fx",
        metric: "ecb_reference_fx",
        value,
        unit: "USD/EUR",
        currency: "USD",
        periodStart: day,
        periodEnd: day,
        datePrecision: "day",
        sourceUpdatedAt: null,
        sourceUrl: url,
        region: "ECB reference methodology",
        specification: {
          baseCurrency: "EUR",
          quoteCurrency: "USD",
          taxStatus: "not_applicable",
        },
        quality: {
          status: "accepted",
          reasons:
            r.OBS_STATUS && r.OBS_STATUS !== "A"
              ? [`source_status_${r.OBS_STATUS}`]
              : [],
        },
        provenance: {
          provider: "European Central Bank",
          upstreamGroup: "ecb:reference_fx",
          fieldPath: `TIME_PERIOD=${day},OBS_VALUE`,
          licenseUrl:
            "https://www.ecb.europa.eu/services/disclaimer/html/index.en.html",
          limitation:
            "Официальный справочный курс, не биржевая котировка; ECB-derived Frankfurter не независимый источник",
        },
        isPriceInput: false,
      },
      now,
    );
  });
}

/** Strict material scope: finished equipment/services are rejected, not assigned a metal unit price. */
export function parseTenderRelease(
  input: unknown,
  sourceUrl: string,
  now = Date.now(),
): CenterObservation[] {
  const r = object(input),
    t = object(r.tender),
    title = safeText(t.title),
    description = safeText(t.description),
    id = safeText(r.id),
    ocid = safeText(r.ocid);
  if (!id || !ocid || !title) throw Error("dc_tender_schema");
  const scope = classifyMonitorMaterial(title + " " + (description ?? ""));
  if (
    !scope.metalIds.length ||
    scope.reviewReasons.length ||
    /\bboat\b|\bequipment\b|\blaborator|\bsample\b|window|furniture|construction|installation|сульфат|оксид/iu.test(
      title + " " + (description ?? ""),
    )
  )
    return [];
  const day = sourceDay(r.date),
    updated =
      typeof r.date === "string" && /T.*(?:Z|[+-]\d{2}:\d{2})$/.test(r.date)
        ? new Date(r.date).toISOString()
        : null;
  const common = {
    metalIds: scope.metalIds,
    periodStart: day,
    periodEnd: day,
    datePrecision: day ? ("day" as const) : ("unknown" as const),
    sourceUpdatedAt: updated,
    sourceUrl,
    region: "Великобритания; реестр покупателя, не место поставки",
    specification: {
      description: description ?? title,
      grade: null,
      purity: null,
      form: null,
      massBasis: null,
      taxStatus: "unknown",
      vatRate: null,
    },
    quality: {
      status: "accepted" as const,
      reasons: ["no_allocated_metal_price"],
    },
    isPriceInput: false as const,
  };
  const awards = array(r.awards).map(object),
    contracts = array(r.contracts).map(object);
  const rows = contracts.length ? contracts : awards.length ? awards : [t];
  return rows.map((row, i) => {
    const amount = object(row.value),
      value =
        typeof amount.amount === "number" &&
        Number.isFinite(amount.amount) &&
        amount.amount > 0
          ? amount.amount
          : null;
    const kind =
      contracts.length && sourceDay(row.dateSigned)
        ? "signed_contract"
        : contracts.length
          ? "contract_award"
          : awards.length
            ? "contract_award"
            : "tender_estimate";
    const items = array(row.items),
      single = items.length === 1 ? object(items[0]) : null;
    return validateCenterObservation(
      {
        ...common,
        recordKey: `${ocid}:${kind}:${String(row.id ?? i)}:${id}`,
        kind,
        metric:
          kind === "tender_estimate"
            ? "initial_tender_total"
            : "contract_or_award_total",
        value,
        unit: null,
        currency: typeof amount.currency === "string" ? amount.currency : null,
        title,
        procedureStatus: safeText(row.status),
        signedOn: kind === "signed_contract" ? sourceDay(row.dateSigned) : null,
        buyer: safeText(object(r.buyer).name),
        suppliers: array(row.suppliers)
          .map((s) => safeText(object(s).name))
          .filter(Boolean),
        quantity: single?.quantity ?? null,
        quantityUnit: single ? safeText(object(single.unit).id) : null,
        unitPrice: null,
        includesServices: null,
        allocatedToMetal: false,
        deliveryConfirmed: false,
        provenance: {
          provider: "UK Find a Tender",
          upstreamGroup: `procurement:GB:${ocid}`,
          fieldPath: contracts.length
            ? `contracts[${i}]`
            : awards.length
              ? `awards[${i}]`
              : "tender",
          licenseUrl:
            "https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/",
          scopeNote:
            "Сумма процедуры не цена металла; закупки с оборудованием/услугами исключаются.",
        },
      },
      now,
    );
  });
}
