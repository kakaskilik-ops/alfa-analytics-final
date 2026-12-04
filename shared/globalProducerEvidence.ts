/** Numerical facts in public regulatory disclosures; never current physical-metal quotes. */
import {
  type CenterObservation,
  validateCenterObservation,
} from "./dataCenter.ts";

export const FCX_SEC_RELEASE =
  "https://www.sec.gov/Archives/edgar/data/831259/000083125926000045/a3q2026exhibit991.htm";
export const FCX_RELEASE_PDF =
  "https://s22.q4cdn.com/529358580/files/doc_news/2026/FCX_261027_3Q_2026_Earnings_Release.pdf";
export const FCX_SEC_ROBOTS = "https://www.sec.gov/robots.txt";
export const FCX_FAIR_ACCESS = "https://www.sec.gov/about/developer-resources";
export const FCX_EVIDENCE_SCOPE =
  "owner_private_regulatory_numerical_statistics";

const plain = (s: string) =>
  s
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;|&#160;|&#xA0;/gi, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#36;|&#x24;/gi, "$")
    .replace(/\s+/g, " ")
    .trim();

/**
 * Reviewed 2026-Q3 release only. Reject changed periods/columns/units instead of
 * silently advancing to an unreviewed edition or extracting forecast prices.
 * The SEC's public EDGAR copy is the acquisition route; FCX website automation
 * is not enabled. Fetch at most once daily, with an identifying SEC User-Agent.
 */
export function parseFcxQuarterlyRealizations(
  input: string,
  documentSha256: string,
  now = Date.now(),
): CenterObservation[] {
  if (
    input.length > 3 * 1024 * 1024 ||
    !/^[a-f0-9]{64}$/.test(documentSha256) ||
    !Number.isFinite(now)
  ) {
    throw Error("producer_fcx_document");
  }
  const text = plain(input);
  if (
    !text.includes("Freeport Reports") ||
    !text.includes("Third-Quarter and Nine-Month 2026 Results") ||
    !text.includes("PHOENIX, AZ, October 27, 2026") ||
    now < Date.parse("2026-10-27T00:00:00Z")
  ) {
    throw Error("producer_fcx_edition");
  }
  const segments = text.split("SUMMARY OPERATING DATA");
  if (segments.length !== 2) throw Error("producer_fcx_summary");
  const summary = segments[1].split(
    "Consolidated Production and Sales Volumes",
  );
  if (summary.length !== 2) throw Error("producer_fcx_summary");
  const table = summary[0];
  if (
    table.length > 8000 ||
    !table.startsWith(
      " Three Months Ended September 30, Nine Months Ended September 30, 2026 2025 2026 2025 ",
    )
  ) {
    throw Error("producer_fcx_columns");
  }

  return ([
    { name: "Copper", metalId: "copper", end: "Gold (" },
    { name: "Molybdenum", metalId: "molybdenum", end: "a. Reflects" },
  ] as const).map(({ name, metalId, end }) => {
    const marker = `${name} (millions of recoverable pounds)`;
    if (table.split(marker).length !== 2) {
      throw Error("producer_fcx_metal_unit");
    }
    const section = table.split(marker)[1].split(end)[0];
    const price = [
      ...section.matchAll(
        /Average realized price per pound\s+\$\s*(\d+\.\d{2})\s+\$\s*(\d+\.\d{2})\s+\$\s*(\d+\.\d{2})\s+\$\s*(\d+\.\d{2})(?=\s|$)/g,
      ),
    ];
    const sales =
      /Sales, excluding purchases\s+(\d[\d,]*)\s+(\d[\d,]*)\s+(\d[\d,]*)\s+(\d[\d,]*)(?=\s|$)/
        .exec(
          section,
        );
    if (price.length !== 1 || !sales) {
      throw Error("producer_fcx_realization");
    }
    const value = Number(price[0][1]);
    const salesRecoverableLb = Number(sales[1].replace(/,/g, "")) * 1_000_000;
    if (
      !Number.isFinite(value) || value <= 0 ||
      !Number.isSafeInteger(salesRecoverableLb) || salesRecoverableLb <= 0
    ) {
      throw Error("producer_fcx_value");
    }
    return validateCenterObservation(
      {
        recordKey: `fcx:2026Q3:${metalId}:realized`,
        metalIds: [metalId],
        kind: "statistical_indicator",
        metric: "producer_realized_unit_revenue",
        value,
        currency: "USD",
        unit: `USD/lb contained ${name === "Copper" ? "Cu" : "Mo"}`,
        periodStart: "2026-07-01",
        periodEnd: "2026-09-30",
        datePrecision: "period",
        sourceUpdatedAt: null,
        sourceUrl: FCX_SEC_RELEASE,
        region: "FCX consolidated operations; destination mix not disclosed",
        specification: {
          productForm: "consolidated_product_mix_not_pure_metal_quote",
          purity: null,
          taxStatus: "unknown",
          deliveryTerms:
            "actual consolidated third-party contract terms; mixed",
          basis: "recoverable_contained_metal",
          periodAggregation: "three_month_average_realized_price",
          salesRecoverableLb,
          forecast: false,
          directMetalConversionAllowed: false,
        },
        quality: {
          status: "accepted",
          reasons: [
            "historical_quarterly_producer_statistic_not_current_spot",
            "product_mix_tax_and_delivery_not_comparable_to_pure_metal",
          ],
        },
        provenance: {
          publisher: "Freeport-McMoRan",
          independentChain: "freeport-mcmoran",
          regulatoryRepository: "SEC EDGAR Exhibit 99.1",
          documentSha256,
          publicationDate: "2026-10-27",
          rightsScope: FCX_EVIDENCE_SCOPE,
          robotsUrl: FCX_SEC_ROBOTS,
          fairAccessUrl: FCX_FAIR_ACCESS,
          isCurrentQuote: false,
          admitAsPhysicalPrice: false,
        },
        isPriceInput: false,
      },
      now,
    );
  });
}
