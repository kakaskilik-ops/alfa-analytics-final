/** Selected producer facts for the owner's noncommercial research. Never a public quotation feed. */
import {
  type CenterObservation,
  validateCenterObservation,
} from "./dataCenter.ts";

export const PRODUCER_CATALOG =
  "https://browse.vedantametalbazaar.com/catalog/zinc-lead";
export const PRODUCER_DOCUMENT_HOST =
  "purchase-order-moglix.s3.ap-south-1.amazonaws.com";
export const PRODUCER_BACKUP_PAGE =
  "https://www.balcoindia.com/what-we-do/our-products/price-circular/";
export const PRODUCER_BACKUP_HOST = "d2cwogunyrfjf.cloudfront.net";
export const PRODUCER_RIGHTS = {
  zinc: "https://www.hzlindia.com/disclaimer",
  aluminum: "https://www.balcoindia.com/disclaimer/",
} as const;
export type ProducerMetal = keyof typeof PRODUCER_RIGHTS;
export interface PdfItem {
  str: string;
  x: number;
  y: number;
}
export interface ProducerDocument {
  metal: ProducerMetal;
  date: string;
  url: string;
}
/** Only explicitly published immutable circular links. No URL guessing, bucket listing or access-token URLs. */
export function backupProducerDocuments(
  html: string,
  now = Date.now(),
): ProducerDocument[] {
  if (html.length > 2097152) throw Error("dc_producer_catalog_size");
  const found: ProducerDocument[] = [];
  for (const match of html.matchAll(/\bhref\s*=\s*["']([^"']+)["']/gi)) {
    let u: URL;
    try {
      u = new URL(match[1], PRODUCER_BACKUP_PAGE);
    } catch {
      continue;
    }
    const m =
      /^\/wp-content\/uploads\/(20\d{2})\/(\d{2})\/PrimaryAL-PriceList-(\d{2})\.(\d{2})\.(20\d{2})\.pdf$/i.exec(
        u.pathname,
      );
    if (!m) continue;
    if (
      u.protocol !== "https:" ||
      u.hostname !== PRODUCER_BACKUP_HOST ||
      u.port ||
      u.username ||
      u.password ||
      u.search ||
      u.hash
    )
      throw Error("dc_producer_document_host");
    const date = dmy(m[3], m[4], m[5]);
    if (m[1] !== m[5] || m[2] !== m[4]) throw Error("dc_producer_date");
    if (date > new Date(now).toISOString().slice(0, 10)) continue;
    if (!found.some((d) => d.date === date))
      found.push({ metal: "aluminum", date, url: u.href });
  }
  if (!found.length) throw Error("dc_producer_no_documents");
  return found.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 2);
}
/** Reuse only source-reviewed dated document URLs from our prior successful catalogue snapshot. */
export function priorProducerDocuments(
  input: unknown,
  now = Date.now(),
): ProducerDocument[] {
  if (!Array.isArray(input) || input.length > 4) return [];
  return input.filter((d): d is ProducerDocument => {
    if (
      !d ||
      typeof d !== "object" ||
      !["zinc", "aluminum"].includes(d.metal) ||
      !validDay(d.date) ||
      d.date > new Date(now).toISOString().slice(0, 10) ||
      typeof d.url !== "string"
    )
      return false;
    try {
      const u = new URL(d.url),
        expected = `${d.date.slice(8)}.${d.date.slice(5, 7)}.${d.date.slice(0, 4)}`;
      return (
        u.protocol === "https:" &&
        u.hostname === PRODUCER_DOCUMENT_HOST &&
        !u.port &&
        !u.username &&
        !u.password &&
        !u.search &&
        !u.hash &&
        (d.metal === "zinc"
          ? decodeURIComponent(u.pathname) ===
            `/ListPriceCircular ${expected}.PDF`
          : decodeURIComponent(u.pathname) ===
            `/PrimaryAL-PriceList_${expected}.pdf`)
      );
    } catch {
      return false;
    }
  });
}
const validDay = (d: string) =>
  /^20\d{2}-\d{2}-\d{2}$/.test(d) &&
  Number.isFinite(Date.parse(d)) &&
  new Date(d).toISOString().slice(0, 10) === d;
function dmy(d: string, m: string, y: string) {
  const date = `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
  if (!validDay(date)) throw Error("dc_producer_date");
  return date;
}
function plain(s: string) {
  return s
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;|&#160;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
export function producerRightsAllowed(html: string) {
  const s = plain(html);
  return (
    /may freely download, copy, display, exhibit, share/i.test(s) &&
    /non-commercial purposes only/i.test(s) &&
    /explicitly acknowledge/i.test(s)
  );
}
/** Read the same public SSR document list the unauthenticated catalogue's Download button uses.
 * No call to the portal's internal API, account, cookies, or storage-bucket listing.
 */
export function producerDocuments(
  html: string,
  now = Date.now(),
): ProducerDocument[] {
  if (html.length > 2097152) throw Error("dc_producer_catalog_size");
  const encoded =
    /<script\b[^>]*\bid="serverApp-state"[^>]*>([\s\S]*?)<\/script>/i.exec(
      html,
    )?.[1];
  if (!encoded) throw Error("dc_producer_catalog_schema");
  const raw = encoded.replace(
    /&([qslga]);/g,
    (_, c: string) => ({ q: '"', s: "'", l: "<", g: ">", a: "&" })[c]!,
  );
  const state = JSON.parse(raw);
  const result: ProducerDocument[] = [];
  for (const [metal, unit] of [
    ["zinc", "Zinc"],
    ["aluminum", "Aluminium"],
  ] as const) {
    const list =
      state[
        `G.json.https://vedanta-int.moglix.com/supplierPricingManualfiles/${unit}?`
      ]?.body?.data;
    if (!Array.isArray(list) || list.length > 3000) {
      throw Error("dc_producer_catalog_schema");
    }
    const docs: ProducerDocument[] = [];
    for (const row of list) {
      if (
        row?.deleted !== false ||
        row.pricingManualFileStatus !== true ||
        row.businessUnit !== unit
      )
        continue;
      const name =
        typeof row.pricingManualFileName === "string"
          ? row.pricingManualFileName
          : "";
      const match = (
        metal === "zinc"
          ? /^ListPriceCircular[ _](\d{2})\.(\d{2})\.(20\d{2})\.pdf$/i
          : /^PrimaryAL-PriceList[_ -](\d{2})\.(\d{2})\.(20\d{2})\.pdf$/i
      ).exec(name);
      if (!match) {
        continue; // Old mutable ListPriceCircular.PDF is not an immutable historical archive.
      }
      const date = dmy(match[1], match[2], match[3]);
      if (date > new Date(now).toISOString().slice(0, 10)) {
        continue;
      }
      const url = new URL(String(row.pricingManualFileDownloadUri));
      if (
        url.protocol !== "https:" ||
        url.hostname !== PRODUCER_DOCUMENT_HOST ||
        url.port ||
        url.username ||
        url.password ||
        url.search ||
        url.hash ||
        decodeURIComponent(url.pathname.slice(1)) !== name
      ) {
        throw Error("dc_producer_document_host");
      }
      docs.push({ metal, date, url: url.href });
    }
    const dates = new Set<string>();
    for (const d of docs.sort((a, b) => b.date.localeCompare(a.date))) {
      if (!dates.has(d.date) && dates.size < 2) {
        result.push(d);
        dates.add(d.date);
      }
    }
    if (!dates.size) throw Error("dc_producer_no_documents");
  }
  return result;
}
/** Coordinate rows matter: PDF content order can put every price after every label. */
export function pdfRows(items: PdfItem[]) {
  if (
    items.length > 15000 ||
    items.some(
      (i) =>
        !Number.isFinite(i.x) ||
        !Number.isFinite(i.y) ||
        typeof i.str !== "string",
    )
  ) {
    throw Error("dc_producer_pdf_items");
  }
  const rows: { y: number; items: PdfItem[]; text: string }[] = [];
  for (const item of [...items]
    .filter((i) => i.str.trim())
    .sort((a, b) => b.y - a.y || a.x - b.x)) {
    let row = rows.find((r) => Math.abs(r.y - item.y) <= 2);
    if (!row) {
      row = { y: item.y, items: [], text: "" };
      rows.push(row);
    }
    row.items.push(item);
  }
  for (const row of rows) {
    row.text = row.items
      .sort((a, b) => a.x - b.x)
      .map((i) => i.str.trim())
      .join(" ")
      .replace(/\s+/g, " ");
  }
  return rows.sort((a, b) => b.y - a.y);
}
export function producerFxRequest(date: string) {
  if (!validDay(date)) throw Error("dc_producer_fx_date");
  return `https://api.frankfurter.dev/v2/rates?base=INR&quotes=USD&date=${date}&expand=providers`;
}
export interface ProducerFact {
  profile: string;
  metal: ProducerMetal;
  date: string;
  value: number;
  grade: string;
  form: string;
  region: string;
  taxStatus: "excluded" | "unknown";
  publisher: string;
  terms: string[];
}
export function producerFacts(
  pages: PdfItem[][],
  document: ProducerDocument,
): ProducerFact[] {
  if (!pages.length || pages.length > 4) throw Error("dc_producer_pdf_pages");
  const rows = pdfRows(pages[0]),
    text = rows.map((r) => r.text).join(" ");
  const match = (
    document.metal === "zinc"
      ? /effective\s+(\d{2})\.(\d{2})\.(20\d{2})/i
      : /W\.E\.F\.\s*(\d{2})\.(\d{2})\.(20\d{2})/i
  ).exec(text);
  if (!match || dmy(match[1], match[2], match[3]) !== document.date) {
    throw Error("dc_producer_document_date_mismatch");
  }
  if (document.metal === "zinc") {
    if (
      !/Hindustan Zinc Limited/i.test(text) ||
      !/Rs\s*\/\s*MT/.test(text) ||
      !/exclusive of Goods and Service tax/i.test(text) ||
      !/SHG\s+SHG-/i.test(text)
    )
      throw Error("dc_producer_zinc_schema");
    const row = rows.filter((r) => /^HYDRO-1 UNIT\s/.test(r.text));
    const values = row[0]?.text
      .slice("HYDRO-1 UNIT".length)
      .trim()
      .split(/\s+/);
    if (
      row.length !== 1 ||
      values?.length !== 6 ||
      values.some((v) => !/^(?:0|\d{1,3}(?:,\d{3})+)$/.test(v))
    )
      throw Error("dc_producer_zinc_row");
    const value = Number(values[0].replace(/,/g, ""));
    if (!(value > 0)) throw Error("dc_producer_price");
    return [
      {
        profile: "hzl-shg-hydro1-list",
        metal: "zinc",
        date: document.date,
        value,
        grade: "SHG; Zn ≥99.995%; ASTM B6 SHG",
        form: "ingot",
        region: "India · HZL Hydro-1 smelter",
        taxStatus: "excluded",
        publisher: "hindustan-zinc-vedanta",
        terms: [
          "INR/metric tonne; producer list price, not an executed trade",
          "Advance RTGS/NEFT; price ruling on delivery applies",
          "Quantity-linked discounts are not subtracted without a defined monthly purchase volume",
        ],
      },
    ];
  }
  if (
    !/BHARAT ALUMINIUM CO\. LTD & VEDANTA LTD\./.test(text) ||
    !/BASIC PRICE - INGOTS/.test(text) ||
    !/INR\s*\/\s*MT/.test(text) ||
    !/All sales are on Ex-Works basis/i.test(text)
  )
    throw Error("dc_producer_aluminum_schema");
  // Select only the unalloyed ingot. The neighbouring wire-rod/billet price is a different product.
  const row = rows.filter((r) =>
    r.text.includes("P1020 / EC High purity above 99.7%"),
  );
  if (row.length !== 1) throw Error("dc_producer_aluminum_row");
  const label = row[0].items.find((i) =>
    i.str.includes("P1020 / EC High purity above 99.7%"),
  )!;
  const prices = row[0].items.filter(
    (i) => i.x > label.x && i.x < 300 && /^\d{5,7}$/.test(i.str.trim()),
  );
  if (prices.length !== 1) throw Error("dc_producer_aluminum_row");
  return [
    {
      profile: "balco-p1020-ec-ingot-list",
      metal: "aluminum",
      date: document.date,
      value: Number(prices[0].str),
      grade: "P1020 / EC High purity above 99.7%",
      form: "ingot",
      region: "India · BALCO/Vedanta ex works",
      taxStatus: "unknown",
      publisher: "balco-vedanta",
      terms: [
        "INR/metric tonne; producer list price, not an executed trade",
        "Ex works; price ruling on dispatch applies",
        "GST is not explicitly stated in this circular; BASIC is not evidence that tax is excluded",
        "Depot premiums and volume discounts remain separate; no unmeasured regional premium is applied",
      ],
    },
  ];
}
export function producerObservations(
  facts: ProducerFact[],
  document: ProducerDocument,
  fx: unknown,
  documentHash: string,
  now = Date.now(),
): CenterObservation[] {
  if (!/^[a-f0-9]{64}$/.test(documentHash) || !Array.isArray(fx)) {
    throw Error("dc_producer_provenance");
  }
  const rates = fx.filter(
    (r) =>
      r?.base === "INR" &&
      r.quote === "USD" &&
      validDay(r.date) &&
      r.date <= document.date &&
      Date.parse(document.date) - Date.parse(r.date) <= 4 * 86400000 &&
      typeof r.rate === "number" &&
      Number.isFinite(r.rate) &&
      r.rate > 0,
  );
  if (rates.length !== 1) throw Error("dc_producer_fx_unavailable");
  const rate = rates[0],
    fxUrl = producerFxRequest(document.date);
  return facts.map((fact) => {
    if (
      fact.date !== document.date ||
      fact.metal !== document.metal ||
      !(fact.value > 0) ||
      !Number.isFinite(fact.value)
    )
      throw Error("dc_producer_price");
    const ageDays = (now - Date.parse(fact.date)) / 86400000;
    return validateCenterObservation(
      {
        recordKey: `producer:${fact.profile}:${fact.date}`,
        metalIds: [fact.metal],
        kind: "commercial_offer",
        metric: "producer_list_price",
        value: fact.value,
        currency: "INR",
        unit: "INR/ton",
        periodStart: fact.date,
        periodEnd: fact.date,
        datePrecision: "day",
        sourceUpdatedAt: null,
        sourceUrl: document.url,
        region: fact.region,
        specification: {
          grade: fact.grade,
          form: fact.form,
          massBasis: "product",
          taxStatus: fact.taxStatus,
          region: fact.region,
        },
        publisher: fact.publisher,
        independenceGroup: "vedanta-group",
        profile: fact.profile,
        terms: fact.terms,
        quantityKg: null,
        deliveryConfirmed: false,
        minimum: null,
        maximum: null,
        normalization: {
          usdPerKg: (fact.value / 1000) * rate.rate,
          factorKgPerTonne: 1000,
          method: "published_producer_list_exact_mass_and_dated_reference_fx",
          date: rate.date,
          rate: rate.rate,
          sourceUrl: fxUrl,
          origin: "Frankfurter · reference FX",
        },
        quality: {
          status: "accepted",
          reasons: [
            "producer_offer_not_trade",
            "regional_profile_not_global_price",
            ...(fact.taxStatus === "unknown" ? ["tax_not_stated"] : []),
            ...(ageDays > 14 ? ["historical_not_current"] : []),
          ],
        },
        provenance: {
          publisher: fact.publisher,
          upstream: "vedanta-group",
          documentSha256: documentHash,
          catalog: PRODUCER_CATALOG,
          specificationUrl:
            fact.metal === "zinc"
              ? "https://www.hzlindia.com/wp-content/uploads/Special-High-Grade-Zinc.pdf"
              : document.url,
          licenseUrl: PRODUCER_RIGHTS[fact.metal],
          use: "owner_private_noncommercial_with_attribution",
          publicRedistribution: false,
          isIndependentValidation: false,
        },
        isPriceInput: false,
      },
      now,
    );
  });
}

export interface ProducerEvidence {
  record_key: string;
  metal_ids: string[];
  value: number;
  period_start: string;
  source_url: string;
  record: {
    profile: string;
    publisher: string;
    independenceGroup: string;
    specification: {
      grade: string;
      form: string;
      taxStatus: string;
      region: string;
    };
    terms: string[];
    normalization: {
      usdPerKg: number;
      rate: number;
      date: string;
      sourceUrl: string;
    };
    provenance: { documentSha256: string; licenseUrl: string };
  };
}
/** Keep regional offers separate from the selected reference's independent-source count and price. */
export function producerEvidenceProfiles(
  input: ProducerEvidence[],
  metalId: string,
  asOf: string,
) {
  const profiles = new Map<string, ProducerEvidence[]>();
  for (const r of input) {
    if (
      !r.metal_ids.includes(metalId) ||
      !validDay(r.period_start) ||
      r.period_start > asOf ||
      !/^https:\/\//.test(r.source_url) ||
      !Number.isFinite(r.record?.normalization?.usdPerKg) ||
      r.record.normalization.usdPerKg <= 0
    )
      continue;
    profiles.set(r.record.profile, [
      ...(profiles.get(r.record.profile) ?? []),
      r,
    ]);
  }
  return [...profiles].map(([profile, rows]) => {
    const sorted = rows.sort((a, b) =>
      b.period_start.localeCompare(a.period_start),
    );
    const last = sorted[0],
      prev = sorted.find((r) => r.period_start < last.period_start);
    return {
      profile,
      sourceAsOf: last.period_start,
      originalValue: last.value,
      originalCurrency: "INR",
      originalUnit: "ton",
      usdKg: last.record.normalization.usdPerKg,
      minimum: null,
      maximum: null,
      publisher: last.record.publisher,
      independenceGroup: last.record.independenceGroup,
      independentSources: 1,
      specification: last.record.specification,
      sourceUrl: last.source_url,
      terms: last.record.terms,
      normalization: last.record.normalization,
      licenseUrl: last.record.provenance.licenseUrl,
      documentSha256: last.record.provenance.documentSha256,
      ageDays: Math.floor(
        (Date.parse(asOf) - Date.parse(last.period_start)) / 86400000,
      ),
      originalChangePercent: prev ? (last.value / prev.value - 1) * 100 : null,
      previousOn: prev?.period_start ?? null,
      independentValidation: false,
      pooledWithSelectedEstimate: false,
      status: "dated_regional_producer_offer",
    };
  });
}
