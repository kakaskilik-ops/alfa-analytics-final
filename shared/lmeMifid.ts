import { XMLParser, XMLValidator } from "fast-xml-parser";
/** Official free internal-use MiFID PTT service, not the paid next-day feed. */
export const LME_MIFID_TERMS =
  "https://www.lme.com/en/market-data/accessing-market-data/reference-and-transparency-data";
export const LME_PTT_ENDPOINT =
  "https://pttxml.lmelive.com/PTTService.svc/ptt.xml";
export const LME_CONTRACTS = {
  AH: {
    metalId: "aluminum",
    name: "LME Aluminium",
    unit: "USD/ton",
    grade: "High grade primary Al ≥99.70%",
    specUrl:
      "https://www.lme.com/en/metals/non-ferrous/lme-aluminium/contract-specifications",
  },
  CA: {
    metalId: "copper",
    name: "LME Copper",
    unit: "USD/ton",
    grade: "Grade A copper; LME-approved brand",
    specUrl:
      "https://www.lme.com/en/metals/non-ferrous/lme-copper/contract-specifications",
  },
  ZS: {
    metalId: "zinc",
    name: "LME Zinc",
    unit: "USD/ton",
    grade: "Special high-grade Zn ≥99.995%",
    specUrl:
      "https://www.lme.com/en/metals/non-ferrous/lme-zinc/contract-specifications",
  },
  SN: {
    metalId: "tin",
    name: "LME Tin",
    unit: "USD/ton",
    grade: "Sn ≥99.85%; BS EN 610:1996",
    specUrl:
      "https://www.lme.com/en/metals/non-ferrous/lme-tin/contract-specifications",
  },
  CO: {
    metalId: "cobalt",
    name: "LME Cobalt",
    unit: "USD/ton",
    grade: "Co ≥99.80%",
    specUrl:
      "https://www.lme.com/en/metals/ev/lme-cobalt/contract-specifications",
  },
} as const;
export type LmeContract = keyof typeof LME_CONTRACTS;
type Node = Record<string, unknown>;
function utc(value: unknown) {
  const m = String(value ?? "").match(
    /^(20\d{2})(\d{2})(\d{2}) ([0-2]\d:[0-5]\d:[0-5]\d)(\.\d{1,3})?$/,
  );
  if (!m) throw Error("lme_invalid_quote_timestamp");
  const iso = `${m[1]}-${m[2]}-${m[3]}T${m[4]}${m[5] ?? ""}Z`,
    at = Date.parse(iso);
  if (
    !Number.isFinite(at) ||
    new Date(at).toISOString().slice(0, 19) !== iso.slice(0, 19)
  )
    throw Error("lme_invalid_quote_timestamp");
  return new Date(at).toISOString();
}
function number(v: unknown) {
  if (v === undefined || v === null || v === "") return null;
  if (!/^\d+(?:\.\d+)?$/.test(String(v))) throw Error("lme_invalid_book_value");
  const n = Number(v);
  if (!Number.isFinite(n)) throw Error("lme_invalid_book_value");
  return n;
}
const array = (v: unknown): Node[] =>
  v == null ? [] : Array.isArray(v) ? (v as Node[]) : [v as Node];
/** UTC bid/ask times are authoritative; GeneratedTime is local-system time and is not a trade time. */
export async function parseLmeMifid(
  xml: string,
  contract: LmeContract,
  now = Date.now(),
) {
  if (!Object.prototype.hasOwnProperty.call(LME_CONTRACTS, contract))
    throw Error("lme_unsupported_product");
  if (
    xml.length > 4194304 ||
    /<!DOCTYPE|<!ENTITY/i.test(xml) ||
    XMLValidator.validate(xml) !== true
  )
    throw Error("lme_invalid_xml");
  const root = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: "@",
    parseTagValue: false,
    processEntities: false,
  }).parse(xml).QueryResponse as Node;
  if (!root || root.ContractRequested !== contract)
    throw Error("lme_contract_mismatch");
  if (root.Response) return [];
  const p = LME_CONTRACTS[contract],
    today = new Date(now).toISOString().slice(0, 10).replace(/-/g, "");
  const instruments = array(root.Instrument).filter(
    (i) =>
      i.Product === contract &&
      i.ContractType === "F" &&
      i.Currency === "USD" &&
      !i.ToPromptDate &&
      !i.ToPromptCode &&
      !i.PromptAverage &&
      !i.ToPromptAverage &&
      !i.PriceCode &&
      /^20\d{6}$/.test(String(i.PromptDate)) &&
      String(i.PromptDate) >= today,
  );
  // Bounded daily snapshots: three nearest maturities and the explicit 3M tenor, never mixed together.
  const nearest = [...new Set(instruments.map((i) => String(i.PromptDate)))]
    .sort()
    .slice(0, 3);
  const result = [];
  for (const i of instruments.filter(
    (i) => nearest.includes(String(i.PromptDate)) || i.PromptCode === "3M",
  )) {
    const prompt = String(i.PromptDate),
      promptDate = `${prompt.slice(0, 4)}-${prompt.slice(4, 6)}-${prompt.slice(6, 8)}`;
    if (
      !Number.isFinite(Date.parse(promptDate)) ||
      new Date(promptDate).toISOString().slice(0, 10) !== promptDate
    )
      throw Error("lme_invalid_prompt_date");
    for (const v of array((i.Venues as Node)?.Venue)) {
      const venue = String(v["@Code"]);
      if (!["EL", "RK", "IO"].includes(venue)) throw Error("lme_unknown_venue");
      const depths = array((v.DepthLevels as Node)?.DepthLevel)
        .map((d) => {
          const level = number(d.Level);
          if (!level || !Number.isInteger(level) || level > 5)
            throw Error("lme_invalid_depth");
          const bid = number(d.Bid),
            ask = number(d.Ask),
            bidSizeLots = number(d.BidSize),
            askSizeLots = number(d.AskSize);
          const bidTime = bid ? utc(d.BidTime) : null,
            askTime = ask ? utc(d.AskTime) : null;
          if ([bidTime, askTime].some((t) => t && Date.parse(t) > now + 120000))
            throw Error("lme_future_quote");
          return {
            level,
            bid: bid || null,
            ask: ask || null,
            bidSizeLots,
            askSizeLots,
            bidTime,
            askTime,
          };
        })
        .sort((a, b) => a.level - b.level);
      if (new Set(depths.map((d) => d.level)).size !== depths.length)
        throw Error("lme_duplicate_depth");
      const top = depths.find((d) => d.level === 1);
      if (!top || (!top.bid && !top.ask)) continue;
      const at = Math.max(
        ...[top.bidTime, top.askTime]
          .filter((t): t is string => !!t)
          .map(Date.parse),
      );
      if (now - at < 14 * 60000) throw Error("lme_delay_contract_review");
      const crossed = !!(top.bid && top.ask && top.bid > top.ask);
      const hash = [
        ...new Uint8Array(
          await crypto.subtle.digest(
            "SHA-256",
            new TextEncoder().encode(
              JSON.stringify([contract, promptDate, venue, depths]),
            ),
          ),
        ),
      ]
        .map((x) => x.toString(16).padStart(2, "0"))
        .join("");
      result.push({
        id: `lme-mifid:${contract}:${prompt}:${venue}:${hash}`,
        source_id: "lme-mifid",
        metal_id: p.metalId,
        kind: "exchange_bidask",
        value: top.bid ?? top.ask!,
        unit: p.unit,
        observed_at: new Date(at).toISOString(),
        source_updated_at: null,
        received_at: new Date(now).toISOString(),
        source_url: `${LME_PTT_ENDPOINT}?contract=${contract}`,
        details: {
          product: contract,
          contractName: p.name,
          grade: p.grade,
          contractType: "F",
          promptCode: i.PromptCode ?? null,
          promptDate,
          currency: "USD",
          venue,
          bid: top.bid,
          ask: top.ask,
          midpoint:
            !crossed && top.bid && top.ask ? (top.bid + top.ask) / 2 : null,
          spread: !crossed && top.bid && top.ask ? top.ask - top.bid : null,
          valueMeaning: top.bid ? "best_bid" : "best_ask",
          depths,
          sizeUnit: "lots",
          physicalPurchases: false,
          volumeIsExecuted: false,
          delayedMinutes: 15,
          stale: now - at > 86400000,
          crossed,
          commercialPrice: false,
          priceInput: false,
          marketBasis: "futures",
          scope: "owner_internal",
          licenseUrl: LME_MIFID_TERMS,
          specificationUrl: p.specUrl,
          generatedTimeUnzoned: root.GeneratedTime ?? null,
          limitations:
            "Отложенный биржевой стакан конкретного фьючерса. Заявки не сделки; объём в лотах не физические закупки. Midpoint не VWAP и не цена поставки металла.",
        },
      });
      if (result.length > 60) throw Error("lme_snapshot_capacity_review");
    }
  }
  return result;
}

/** Private context only. Each maturity/venue stays separate and lots never become physical purchases. */
export function lmeBookContext(signals: Record<string, unknown>[]) {
  const seen = new Set<string>();
  return [...signals]
    .sort(
      (a, b) =>
        String(b.observed_at).localeCompare(String(a.observed_at)) ||
        String(b.received_at).localeCompare(String(a.received_at)),
    )
    .flatMap((r) => {
      const d = r.details as Record<string, unknown> | null;
      const product = d?.product as LmeContract;
      const p = LME_CONTRACTS[product];
      if (
        !d ||
        !p ||
        r.source_id !== "lme-mifid" ||
        r.kind !== "exchange_bidask" ||
        r.unit !== "USD/ton" ||
        r.metal_id !== p.metalId ||
        r.source_url !== `${LME_PTT_ENDPOINT}?contract=${product}` ||
        d.marketBasis !== "futures" ||
        d.scope !== "owner_internal" ||
        d.commercialPrice !== false ||
        d.priceInput !== false ||
        d.sizeUnit !== "lots" ||
        d.physicalPurchases !== false ||
        !Number.isFinite(Date.parse(String(r.observed_at)))
      )
        return [];
      const key = JSON.stringify([product, d.promptDate, d.venue]);
      if (seen.has(key)) return [];
      seen.add(key);
      const side = (v: unknown) =>
        typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null;
      return [
        {
          id: String(r.id),
          product,
          grade: p.grade,
          promptDate: String(d.promptDate),
          venue: String(d.venue),
          bidUsdTon: side(d.bid),
          askUsdTon: side(d.ask),
          midpointUsdTon: d.crossed ? null : side(d.midpoint),
          observedAt: String(r.observed_at),
          sourceUrl: String(r.source_url),
          specificationUrl: p.specUrl,
          delayedMinutes: 15,
          sizeUnit: "lots",
          physicalPurchases: false,
          priceInput: false,
          marketBasis: "futures",
        },
      ];
    });
}
