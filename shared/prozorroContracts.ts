import {
  prozorroMaterial,
  PROZORRO_RIGHTS,
  PROZORRO_ORIGIN,
} from "./prozorro.ts";
import {
  normalizeMass,
  validateCenterObservation,
  type CenterObservation,
} from "./dataCenter.ts";
import { sourceDay } from "./monitor.ts";
const obj = (x: unknown): Record<string, unknown> =>
  x && typeof x === "object" && !Array.isArray(x)
    ? (x as Record<string, unknown>)
    : {};
const arr = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);
const positive = (x: unknown): x is number =>
  typeof x === "number" && Number.isFinite(x) && x > 0;
export const CONTRACT_SEEDS = [
  "2d8fab20be534e75abede143228e6228",
  "8f07fcfbf8c545f7a45b9ef84a8b5f2d",
  "6aac18beb74f42ea98b8f7c0c95d52a1",
];
/** Full contracting API has its own quantities; tender summaries are never used as a substitute. */
export function contractExcerpt(input: unknown) {
  const d = obj(obj(input).data),
    pick = (x: unknown, keys: string[]) =>
      Object.fromEntries(
        keys.filter((k) => obj(x)[k] !== undefined).map((k) => [k, obj(x)[k]]),
      );
  return {
    data: {
      ...pick(d, [
        "id",
        "tender_id",
        "tenderID",
        "contractID",
        "title",
        "dateSigned",
        "dateModified",
        "status",
        "value",
        "period",
      ]),
      items: arr(d.items).map((i) =>
        pick(i, [
          "id",
          "description",
          "quantity",
          "unit",
          "classification",
          "deliveryDate",
        ]),
      ),
      documents: arr(d.documents).map((i) =>
        pick(i, ["documentType", "format", "title"]),
      ),
    },
  };
}
export function contractFxUrl(now = Date.now()) {
  const u = new URL("https://api.frankfurter.dev/v2/rates");
  u.searchParams.set("base", "UAH");
  u.searchParams.set("quotes", "USD");
  u.searchParams.set(
    "from",
    new Date(now - 30 * 86400000).toISOString().slice(0, 10),
  );
  u.searchParams.set("to", new Date(now).toISOString().slice(0, 10));
  u.searchParams.set("expand", "providers");
  return u.href;
}
function fxAt(body: unknown, date: string) {
  const matches = arr(body)
    .map(obj)
    .filter((r) => r.base === "UAH" && r.quote === "USD" && r.date === date);
  if (
    matches.length !== 1 ||
    !positive(matches[0].rate) ||
    !Array.isArray(matches[0].providers) ||
    !matches[0].providers.length
  )
    return null;
  const r = matches[0];
  if (
    arr(r.providers).some(
      (p) =>
        typeof obj(p).key !== "string" ||
        !sourceDay(obj(p).date) ||
        String(obj(p).date) > date ||
        !positive(obj(p).rate),
    )
  )
    return null;
  return {
    rate: r.rate as number,
    date,
    origin: "Frankfurter v2 — сводный справочный курс",
    providers: r.providers,
    sourceUrl: `https://api.frankfurter.dev/v2/rates?base=UAH&quotes=USD&date=${date}&expand=providers`,
  };
}
export function parseContract(
  input: unknown,
  fx: unknown = [],
  now = Date.now(),
): CenterObservation[] {
  const d = obj(obj(input).data),
    date = sourceDay(d.dateSigned),
    updated = String(d.dateModified ?? ""),
    items = arr(d.items).map(obj),
    total = obj(d.value);
  if (
    !/^[a-f0-9]{32}$/.test(String(d.id)) ||
    !Number.isFinite(Date.parse(updated)) ||
    typeof d.tenderID !== "string"
  )
    throw Error("dc_contract_schema");
  if (d.status !== "active" || !date) return [];
  const records: CenterObservation[] = [];
  for (const [index, i] of items.entries()) {
    const description = typeof i.description === "string" ? i.description : "",
      metals = prozorroMaterial(description),
      unit = obj(i.unit),
      price = obj(unit.value);
    if (metals.length !== 1 || !positive(i.quantity)) continue;
    const mass = normalizeMass(i.quantity, String(unit.code));
    if (!mass || mass.valueKg <= 0) continue;
    let net: number | null = null,
      method: string | null = null;
    if (
      price.currency === "UAH" &&
      price.valueAddedTaxIncluded === false &&
      positive(price.amount)
    ) {
      net = (price.amount * i.quantity) / mass.valueKg;
      method = "published_contract_item_unit_value";
    } else if (
      items.length === 1 &&
      total.currency === "UAH" &&
      positive(total.amountNet)
    ) {
      net = total.amountNet / mass.valueKg;
      method = "single_contract_item_net_total_divided_by_own_quantity";
    }
    if (net === null || !positive(net)) continue;
    // Validate source arithmetic without guessing VAT rate or reallocating a multi-item contract.
    if (
      items.length === 1 &&
      positive(total.amountNet) &&
      Math.abs(net * mass.valueKg - total.amountNet) >
        Math.max(0.01, total.amountNet * 1e-8)
    )
      throw Error("dc_contract_amount_mismatch");
    const fxRate = fxAt(fx, date),
      grade = /МШВ|МЧВП|МЧ/u.exec(description)?.[0] ?? null;
    records.push(
      validateCenterObservation(
        {
          recordKey: `full-contract:${d.id}:item:${String(i.id ?? index)}`,
          metalIds: metals,
          kind: "signed_contract",
          metric: "contract_unit_price_net",
          value: net,
          unit: "UAH/kg",
          currency: "UAH",
          periodStart: date,
          periodEnd: date,
          datePrecision: "day",
          sourceUpdatedAt: new Date(updated).toISOString(),
          sourceUrl: PROZORRO_ORIGIN + "/api/2.5/contracts/" + d.id,
          region:
            "Украина; юрисдикция договора, поставка отдельно не установлена",
          quantityKg: mass.valueKg,
          quantityEvidence: "full_contract.items[" + index + "].quantity",
          deliveryConfirmed: false,
          allocatedToMetal: true,
          includesServices: null,
          specification: {
            description,
            grade,
            purity: null,
            form: /штаб/iu.test(description) ? "штабик" : null,
            taxStatus: "excluded",
            vatRate: null,
            massBasis: "product",
            contractStatus: d.status,
            contractDate: date,
            deliveryPeriod: i.deliveryDate ?? null,
            paymentTerms: null,
            notMarketAssessment: true,
          },
          normalization: {
            nativePricePerKg: net,
            nativeCurrency: "UAH",
            quantityKg: mass.valueKg,
            usdPerKg: fxRate ? net * fxRate.rate : null,
            fx: fxRate,
            method,
          },
          quality: {
            status: "accepted",
            reasons: [
              "signed_contract_not_confirmed_execution",
              "single_contract_not_global_market_price",
              "market_lot_grade_and_delivery_comparability_unverified",
              ...(fxRate ? [] : ["dated_reference_fx_unavailable"]),
            ],
          },
          provenance: {
            publisher: "Prozorro public contracting API",
            publisherGroup: "prozorro",
            contractId: d.id,
            tenderId: d.tenderID,
            tenderRecordId: d.tender_id,
            originalValue: total,
            unitValue: price,
            ownContractQuantity: true,
            rightsUrl: PROZORRO_RIGHTS,
            unitPriceMethod: method,
            verifiedDelivery: false,
            documentEvidence: arr(d.documents).map((x) => ({
              type: obj(x).documentType,
              format: obj(x).format,
            })),
            limitations:
              "Contract obligation and contract-specific unit price; grade/physical execution/market representativeness not independently validated.",
          },
          isPriceInput: false,
        },
        now,
      ),
    );
  }
  return records;
}
