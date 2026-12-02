/** Selected public supplier-guide facts for private research. No raw publisher prose is rendered or exported. */
import {
  type CenterObservation,
  validateCenterObservation,
} from "./dataCenter.ts";
export const FOUNDRY_GUIDE_URL =
  "https://www.foundrytradejournal.com/news/metal-prices";
export const FOUNDRY_ROBOTS_URL =
  "https://www.foundrytradejournal.com/robots.txt";
const months = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
function plain(html: string) {
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&(?:nbsp|#160);/gi, " ")
    .replace(/&pound;|&#163;/gi, "£")
    .replace(/&amp;/gi, "&")
    .replace(/[\s\u00a0]+/g, " ")
    .trim();
}
export function foundryGuideDate(html: string) {
  if (html.length > 2097152) throw Error("dc_guide_size");
  const text = plain(html),
    m =
      /quoted to the publisher on (?:the )?(\d{1,2})(?:st|nd|rd|th)? (\w+) (20\d{2})/i.exec(
        text,
      );
  if (!m || !months.includes(m[2])) throw Error("dc_guide_date");
  const date = `${m[3]}-${String(months.indexOf(m[2]) + 1).padStart(2, "0")}-${m[1].padStart(
    2,
    "0",
  )}`;
  if (new Date(date).toISOString().slice(0, 10) !== date) {
    throw Error("dc_guide_date");
  }
  return date;
}
export function guideFxRequest(date: string) {
  if (!/^20\d{2}-\d{2}-\d{2}$/.test(date)) throw Error("dc_guide_fx_date");
  return `https://api.frankfurter.dev/v2/rates?base=GBP&quotes=USD&date=${date}&expand=providers`;
}
export interface WholesaleGuidance {
  record_key: string;
  metal_ids: string[];
  value: number;
  currency: string;
  unit: string;
  period_start: string;
  source_url: string;
  record: {
    minimum: number | null;
    maximum: number | null;
    publisher: string;
    profile: string;
    specification: {
      grade: string;
      form: string;
      massBasis: string;
      taxStatus: string;
      region: string;
    };
    normalization: {
      rate: number;
      date: string;
      sourceUrl: string;
      usdPerKg: number;
      minimumUsdKg: number | null;
      maximumUsdKg: number | null;
    };
  };
}
/** Fixed reviewed sections; Cr grades stay separate, ferroniobium never becomes Nb metal. */
export function parseFoundryGuide(
  html: string,
  fx: unknown,
  now = Date.now(),
): CenterObservation[] {
  const date = foundryGuideDate(html),
    text = plain(html),
    today = new Date(now).toISOString().slice(0, 10);
  if (date > today || now - Date.parse(date) > 62 * 86400000) {
    throw Error("dc_guide_stale");
  }
  if (!Array.isArray(fx)) throw Error("dc_guide_fx_schema");
  const rates = fx.filter(
    (r) =>
      typeof r?.date === "string" &&
      r.date <= date &&
      Date.parse(date) - Date.parse(r.date) <= 4 * 86400000 &&
      r?.base === "GBP" &&
      r?.quote === "USD" &&
      typeof r.rate === "number" &&
      Number.isFinite(r.rate) &&
      r.rate > 0,
  );
  if (rates.length !== 1) throw Error("dc_guide_fx_unavailable");
  const rate = rates[0].rate,
    fxUrl = guideFxRequest(date);
  const section = (start: string, end: string) => {
    const a = text.indexOf(start),
      b = text.indexOf(end, a + start.length);
    if (a < 0 || b < 0) throw Error("dc_guide_section");
    return text.slice(a + start.length, b);
  };
  const specs = [
    {
      metal: "ferromolybdenum",
      key: "femo-carbon-free",
      grade: "carbon free; Mo assay not stated",
      form: "ferroalloy",
      basis: "contained_mo",
      publisher: "william-rowland",
      unit: "GBP/kg_Mo",
      factor: 1,
      body: section("Ferro Molybdenum", "Ferro Vanadium"),
      pattern:
        /Carbon free £([\d,.]+) to £([\d,.]+) per kg Mo contained\s*-\s*William Rowland/i,
    },
    {
      metal: "ferrotungsten",
      key: "few",
      grade: "W assay not stated",
      form: "ferroalloy",
      basis: "contained_w",
      publisher: "william-rowland",
      unit: "GBP/kg_W",
      factor: 1,
      body: section("Ferro Tungsten", "Ferro Chromium High Carbon"),
      pattern: /£([\d,.]+) to £([\d,.]+) per kgW\s*-\s*William Rowland/i,
    },
    {
      metal: "chromium",
      key: "cr-99",
      grade: "Cr ≥99%",
      form: "metal; form not stated",
      basis: "product",
      publisher: "william-rowland",
      unit: "GBP/ton",
      factor: 1000,
      body: section("Metallic Chromium", "Ferro Manganese"),
      pattern:
        /99% minimum Cr, £([\d,.]+) to £([\d,.]+) per tonne\s*-\s*William Rowland/i,
    },
    {
      metal: "chromium",
      key: "cr-995",
      grade: "Cr ≥99.5%",
      form: "metal; form not stated",
      basis: "product",
      publisher: "asmet",
      unit: "GBP/ton",
      factor: 1000,
      body: section("Metallic Chromium", "Ferro Manganese"),
      pattern:
        /99\.5% minimum Cr, £([\d,.]+) to £([\d,.]+) per tonne\s*-\s*ASMET/i,
    },
    {
      metal: "tin",
      key: "sn-cash",
      grade: "cash reference; grade not stated",
      form: "cash metal reference",
      basis: "product",
      publisher: "lme-cash-via-reazn",
      unit: "USD/ton",
      factor: 1000,
      body: section("Tin", "Zinc"),
      pattern:
        /Cash: US\$([\d,.]+);\s*Three Months: US\$[\d,.]+\s*-\s*Reazn UK Ltd/i,
    },
  ];
  return specs.map((s) => {
    const m = s.pattern.exec(s.body);
    if (!m) throw Error("dc_guide_price_schema");
    const low = Number(m[1].replace(/,/g, "")),
      high = Number((m[2] ?? m[1]).replace(/,/g, "")),
      hasRange = m[2] !== undefined,
      ccy = s.unit.startsWith("USD/") ? "USD" : "GBP",
      usedRate = ccy === "USD" ? 1 : rate;
    if (!Number.isFinite(low) || low <= 0 || high < low) {
      throw Error("dc_guide_invalid_range");
    }
    return validateCenterObservation(
      {
        recordKey: `ftj:${date}:${s.key}`,
        metalIds: [s.metal],
        kind: "published_assessment",
        metric: "supplier_guidance_range",
        value: (low + high) / 2,
        minimum: hasRange ? low : null,
        maximum: hasRange ? high : null,
        currency: ccy,
        unit: s.unit,
        periodStart: date,
        periodEnd: date,
        datePrecision: "day",
        sourceUpdatedAt: null,
        sourceUrl: FOUNDRY_GUIDE_URL,
        region: "UK supplier; delivery destination not stated",
        publisher: s.publisher,
        profile: s.key,
        specification: {
          grade: s.grade,
          form: s.form,
          massBasis: s.basis,
          taxStatus: "unknown",
          region: "UK supplier; delivery destination not stated",
          scope: "published_supplier_guidance_not_firm_offer",
          volumeKg: null,
          incoterm: null,
          sourceDate: date,
        },
        normalization: {
          date: ccy === "USD" ? date : rates[0].date,
          rate: usedRate,
          sourceUrl: ccy === "USD" ? FOUNDRY_GUIDE_URL : fxUrl,
          usdPerKg: ((low + high) / 2 / s.factor) * usedRate,
          minimumUsdKg: hasRange ? (low / s.factor) * usedRate : null,
          maximumUsdKg: hasRange ? (high / s.factor) * usedRate : null,
        },
        quality: {
          status: "accepted",
          reasons: [
            "advisory_supplier_guide_not_executed_trade",
            "unknown_tax_delivery_and_lot_size",
            "private_factual_reference_only",
          ],
        },
        provenance: {
          publisher: "Foundry Trade Journal",
          quotePublisher: s.publisher,
          rightsScope:
            "selected_public_facts_owner_private_no_public_redistribution",
          licenseUrl: FOUNDRY_GUIDE_URL,
          upstream: s.publisher,
        },
        isPriceInput: false,
      },
      now,
    );
  });
}
