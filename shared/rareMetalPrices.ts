import { summarizeRange } from "./indexRanges.ts";
/** Small, attributed numerical references for the owner's private research.
 * Not a supplier offer, market transaction, redistribution licence or SMM API.
 * Keep the original tax/region/lot uncertainty; never infer a conversion premium.
 */
import {
  validateCenterObservation,
  type CenterObservation,
} from "./dataCenter.ts";
export const RARE_SOURCE = "specmetal-references";
export const RARE_ORIGIN = "https://specmetal.ru";
export const RARE_CATALOG = RARE_ORIGIN + "/mirovye-ceny/";
export const RARE_TERMS = RARE_ORIGIN + "/tipovye-usloviya-postavki/";
export const RARE_PROFILES = {
  tungsten: {
    path: "/mirovye-ceny/ceny-na-volframovyj-shtabik",
    code: "TUNG:BR",
    grade: "W≥99.9%",
    form: "штабик",
    title: "ВОЛЬФРАМОВЫЙ ШТАБИК",
  },
  molybdenum: {
    path: "/mirovye-ceny/molibden",
    code: "MO:RD",
    grade: "Mo≥99.95%",
    form: "промышленный пруток; размеры не раскрыты",
    title: "МОЛИБДЕНОВЫЙ ПРУТОК",
  },
  zirconium: {
    path: "/mirovye-ceny/ceny-na-cirkonij-(≥99)-(≥99)",
    code: "ZIRC",
    grade: "Zr≥99%",
    form: "форма не раскрыта; содержание Hf не раскрыто",
    title: "ЦИРКОНИЙ (≥99%)",
  },
  niobium: {
    path: "/mirovye-ceny/ceny-na-niobij",
    code: "NB",
    grade: "Nb≥99.9%",
    form: "форма не раскрыта",
    title: "НИОБИЙ",
  },
  tantalum: {
    path: "/mirovye-ceny/ceny-na-tantalovyj-slitok-(≥99.95)",
    code: "TA:ING",
    grade: "Ta≥99.95%",
    form: "слиток",
    title: "ТАНТАЛОВЫЙ СЛИТОК",
  },
} as const;
export type RareMetal = keyof typeof RARE_PROFILES;
export const RARE_METALS = Object.keys(RARE_PROFILES) as RareMetal[];
export const RARE_MAX_AGE_DAYS = 7;
export const RARE_REGION = "Регион ценового ряда не раскрыт; издатель — Россия";
// Undisclosed upstream: one evidence chain, never five independent publishers.
export const RARE_PUBLISHER = "specmetal-undisclosed-upstream";
export const RARE_RIGHTS_SCOPE =
  "limited_attributed_private_numerical_research_no_feed_licence";
export const rareUrl = (m: RareMetal) =>
  new URL(RARE_PROFILES[m].path, RARE_ORIGIN).href;
export const rareProfile = (m: RareMetal) =>
  `${RARE_SOURCE}:${RARE_PROFILES[m].code}:USD_kg:product:tax_unknown:region_undisclosed`;
export const rareSpecification = (m: RareMetal) =>
  `${RARE_PROFILES[m].grade}; ${RARE_PROFILES[m].form}; опубликованный справочный ряд USD/кг; партия, условия поставки, опт/розница и НДС не раскрыты`;
const plain = (s: string) =>
  s
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;|&#160;/g, " ")
    .replace(/&ge;|&#8805;/g, "≥")
    .replace(/\s+/g, " ")
    .trim();
const validDay = (s: string) =>
  /^20\d{2}-\d{2}-\d{2}$/.test(s) &&
  Number.isFinite(Date.parse(s)) &&
  new Date(s).toISOString().slice(0, 10) === s;
const positive = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v) && v > 0;
function dmy(s: string) {
  const m = /^(\d{2})\.(\d{2})\.(20\d{2})$/.exec(s);
  const d = m ? `${m[3]}-${m[2]}-${m[1]}` : "";
  if (!validDay(d)) throw Error("dc_rare_date");
  return d;
}
export interface RareFact {
  metal: RareMetal;
  value: number;
  date: string;
  url: string;
}
/** Parse JSON data already delivered in the public HTML. No eval, chart API, query strings or bulk archive requests. */
function rareChart(
  html: string,
  metal: RareMetal,
  now = Date.now(),
): { metal: RareMetal; prices: Map<string, number> } {
  if (html.length > 524288) throw Error("dc_rare_page_size");
  const p = RARE_PROFILES[metal],
    h1 = plain(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1] ?? ""),
    sub = [
      ...html.matchAll(/<div\b[^>]*class=["']sub["'][^>]*>([\s\S]*?)<\/div>/gi),
    ].map((m) => plain(m[1]));
  if (
    h1 !== `Цена на ${p.title} | ${p.code}` ||
    !sub.includes(`Содержание: ${p.grade}`) ||
    !sub.includes(`Индекс металла: ${p.code}`)
  )
    throw Error("dc_rare_specification_changed");
  const matches = [...html.matchAll(/\bvar\s+item\s*=\s*(\{[^\r\n]+\})\s*;/g)];
  if (matches.length !== 1 || matches[0][1].length > 100000)
    throw Error("dc_rare_chart_schema");
  let chart;
  try {
    chart = JSON.parse(matches[0][1]);
  } catch {
    throw Error("dc_rare_chart_schema");
  }
  if (
    !/^Цены\s+(?:в\s+)?USD\s*(?:за\s+(?:1\s+)?кг|\/кг)\s*$/.test(chart.label) ||
    !Array.isArray(chart.labels) ||
    !Array.isArray(chart.data) ||
    !chart.labels.length ||
    chart.labels.length > 2000 ||
    chart.labels.length !== chart.data.length
  )
    throw Error("dc_rare_unit_or_schema");
  const today = new Date(now).toISOString().slice(0, 10),
    prices = new Map<string, number>();
  for (let i = 0; i < chart.labels.length; i++) {
    if (typeof chart.labels[i] !== "string" || !positive(chart.data[i]))
      throw Error("dc_rare_price");
    const date = dmy(chart.labels[i]);
    if (date > today) throw Error("dc_rare_future_observation");
    if (prices.has(date) && prices.get(date) !== chart.data[i])
      throw Error("dc_rare_conflicting_date");
    prices.set(date, chart.data[i]);
  }
  return { metal, prices };
}
export function parseRareFact(
  html: string,
  metal: RareMetal,
  now = Date.now(),
): RareFact {
  const { prices } = rareChart(html, metal, now),
    date = [...prices.keys()].sort().slice(-1)[0];
  return { metal, value: prices.get(date)!, date, url: rareUrl(metal) };
}
/** Retain only seven descriptive numbers/dates, not the publisher's historical database. */
export function parseRareRange(
  html: string,
  metal: RareMetal,
  documentSha256: string,
  termsSha256: string,
  now = Date.now(),
) {
  const { prices } = rareChart(html, metal, now),
    date = [...prices.keys()].sort().slice(-1)[0];
  return summarizeRange(
    [...prices].map(([date, value]) => ({ date, value })),
    { date, value: prices.get(date)! },
    {
      metalId: metal,
      sourceId: RARE_SOURCE,
      profile: rareProfile(metal),
      sourceUrl: rareUrl(metal),
      documentSha256,
      termsSha256,
    },
    new Date(now).toISOString().slice(0, 10),
  );
}
/** Independently reconcile the public list and the detail chart; neighbouring compounds are never a fallback. */
export function verifyRareCatalog(html: string, fact: RareFact) {
  if (html.length > 524288) throw Error("dc_rare_page_size");
  const p = RARE_PROFILES[fact.metal],
    blocks = [
      ...html.matchAll(
        /<a\b[^>]*href=["']([^"']+)["'][^>]*class=["']world-prices-item-wrapper["'][^>]*>([\s\S]*?)<\/a>/gi,
      ),
    ].filter((m) => {
      try {
        return new URL(m[1], RARE_ORIGIN + "/").href === fact.url;
      } catch {
        return false;
      }
    });
  if (blocks.length !== 1) throw Error("dc_rare_catalog_schema");
  const s = blocks[0][2],
    title = plain(
      /<div class="world-prices-label">([\s\S]*?)<\/div>/.exec(s)?.[1] ?? "",
    ),
    value = Number(
      plain(
        /<div class="worldprice-x3">([\s\S]*?)<\/div>/.exec(s)?.[1] ?? "",
      ).replace(",", "."),
    ),
    date = dmy(
      plain(
        /<div class="world-last-price-date">([\s\S]*?)<\/div>/.exec(s)?.[1] ??
          "",
      ),
    );
  if (
    title !== `Цена на ${p.title} | ${p.code}` ||
    value !== fact.value ||
    date !== fact.date
  )
    throw Error("dc_rare_catalog_mismatch");
}
/** A changed legal section needs review. This is not a claim that robots.txt grants a data licence. */
export function rareTermsText(html: string) {
  if (html.length > 524288) throw Error("dc_rare_page_size");
  const s =
    /<section\b[^>]*class="usage max_width page_desc"[^>]*>([\s\S]*?)<\/section>/i.exec(
      html,
    )?.[1];
  if (!s || !s.includes("Типовые условия поставки"))
    throw Error("dc_rare_terms_schema");
  return plain(s);
}
export interface RareEvidence extends CenterObservation {
  value: number;
  periodStart: string;
  specification: {
    grade: string;
    form: string;
    taxStatus: "unknown";
    massBasis: "product";
    code: string;
  };
}
export function rareObservation(
  f: RareFact,
  sha256: string,
  termsSha256: string,
  now = Date.now(),
): RareEvidence {
  const age = Math.floor(
      (Date.parse(new Date(now).toISOString().slice(0, 10)) -
        Date.parse(f.date)) /
        86400000,
    ),
    p = RARE_PROFILES[f.metal];
  const row: RareEvidence = {
    recordKey: `${p.code}:${f.date}`,
    metalIds: [f.metal],
    kind: "published_assessment",
    metric: "dated_industrial_reference",
    value: f.value,
    unit: "USD/kg",
    currency: "USD",
    periodStart: f.date,
    periodEnd: f.date,
    datePrecision: "day",
    sourceUpdatedAt: null,
    sourceUrl: f.url,
    region: RARE_REGION,
    specification: {
      grade: p.grade,
      form: p.form,
      taxStatus: "unknown",
      massBasis: "product",
      code: p.code,
    },
    quality: {
      status: age <= RARE_MAX_AGE_DAYS ? "accepted" : "quarantined",
      reasons:
        age <= RARE_MAX_AGE_DAYS ? [] : ["source_price_older_than_seven_days"],
    },
    provenance: {
      publisher: "ООО ГК СпецМеталлМастер",
      upstream: "not_disclosed",
      independenceGroup: RARE_PUBLISHER,
      factSha256: sha256,
      termsSha256,
      rightsScope: RARE_RIGHTS_SCOPE,
      licenseUrl: RARE_TERMS,
      publicRedistribution: false,
      originalUnit: "USD/kg",
      catalogReconciled: true,
      limitations:
        "Справочная публикация; не доказательство сделки/оферты. Опт/розница, партия, регион ряда, НДС, доставка и первичный поставщик данных не раскрыты. Не считать независимым от SMM или других агентств без проверки происхождения.",
    },
    isPriceInput: false,
  };
  return validateCenterObservation(row, now) as RareEvidence;
}
/** Strict allowlist admission used again at calculation time, not only while collecting. */
export function admittedRareEvidence(
  rows: RareEvidence[],
  metalId: string,
  asOf: string,
) {
  if (!validDay(asOf) || !RARE_METALS.includes(metalId as RareMetal)) return [];
  const metal = metalId as RareMetal,
    p = RARE_PROFILES[metal];
  return rows.filter(
    (r) =>
      r.metalIds?.length === 1 &&
      r.metalIds[0] === metal &&
      r.kind === "published_assessment" &&
      r.metric === "dated_industrial_reference" &&
      r.recordKey === `${p.code}:${r.periodStart}` &&
      r.unit === "USD/kg" &&
      r.currency === "USD" &&
      positive(r.value) &&
      validDay(r.periodStart) &&
      r.periodStart <= asOf &&
      (Date.parse(asOf) - Date.parse(r.periodStart)) / 86400000 <=
        RARE_MAX_AGE_DAYS &&
      r.periodEnd === r.periodStart &&
      r.datePrecision === "day" &&
      r.sourceUrl === rareUrl(metal) &&
      r.region === RARE_REGION &&
      r.specification?.grade === p.grade &&
      r.specification.form === p.form &&
      r.specification.code === p.code &&
      r.specification.taxStatus === "unknown" &&
      r.specification.massBasis === "product" &&
      r.quality?.status === "accepted" &&
      r.provenance?.rightsScope === RARE_RIGHTS_SCOPE &&
      r.provenance.publicRedistribution === false &&
      r.provenance.catalogReconciled === true &&
      r.provenance.independenceGroup === RARE_PUBLISHER &&
      /^[a-f0-9]{64}$/.test(String(r.provenance.factSha256)) &&
      /^[a-f0-9]{64}$/.test(String(r.provenance.termsSha256)),
  );
}
