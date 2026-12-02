import {
  validateCenterObservation,
  normalizeMass,
  type CenterObservation,
} from "./dataCenter.ts";
import { sourceDay } from "./monitor.ts";
const obj = (x: unknown): Record<string, unknown> =>
  x && typeof x === "object" && !Array.isArray(x)
    ? (x as Record<string, unknown>)
    : {};
const arr = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);
const metalPatterns: Record<string, RegExp> = {
  tungsten: /вольфрам|tungsten/iu,
  molybdenum: /молібден|молибден|molybdenum/iu,
  ferromolybdenum: /феромолібден|ферромолибден|ferromolybdenum|femo/iu,
  ferrotungsten: /феровольфрам|ферровольфрам|ferrotungsten|few\b/iu,
  tin: /олово|\btin\b/iu,
  zinc: /цинк|\bzinc\b/iu,
  copper: /мідь|мідн|меди|медь|copper/iu,
  aluminum: /алюміні|алюмини|aluminium|aluminum/iu,
  chromium: /хром|chromium/iu,
  cobalt: /кобальт|cobalt/iu,
  zirconium: /цирконі|циркони|zirconium/iu,
  niobium: /ніобі|ниоби|niobium/iu,
  tantalum: /тантал|tantalum/iu,
};
export const PROZORRO_RIGHTS = "https://prozorro.gov.ua/openprocurement";
export const PROZORRO_ORIGIN = "https://public.api.openprocurement.org";
export const PROZORRO_SEEDS = ["910ef2fe12cc45db80a8c0c0ca46e36d"];
export function prozorroMaterial(description: string) {
  // The umbrella CPV description names several metals: classify the ITEM description only.
  if (
    /реактив|хлорид|хлорист|сульфат|оксид|кислот|лаборатор|кабель|провід|дріт|свинец|латун|бронз|сплав алюм|фольг|лист|труб|профіл|wire|cable|reagent|oxide|sulfate|scrap|brass|equipment|service/iu.test(
      description,
    )
  )
    return [];
  const ids = Object.entries(metalPatterns)
    .filter(([, p]) => p.test(description))
    .map(([id]) => id);
  if (ids.includes("ferromolybdenum")) return ["ferromolybdenum"];
  if (ids.includes("ferrotungsten")) return ["ferrotungsten"];
  return ids.length === 1 ? ids : [];
}
/** Remove personal contacts, addresses, bids and attachments before keeping an attributable raw excerpt. */
export function prozorroExcerpt(input: unknown) {
  const d = obj(obj(input).data),
    pick = (v: unknown, keys: string[]) =>
      Object.fromEntries(
        keys.filter((k) => obj(v)[k] !== undefined).map((k) => [k, obj(v)[k]]),
      );
  return {
    data: {
      ...pick(d, [
        "id",
        "tenderID",
        "title",
        "status",
        "dateModified",
        "date",
        "value",
      ]),
      items: arr(d.items).map((i) =>
        pick(i, [
          "id",
          "description",
          "quantity",
          "unit",
          "classification",
          "relatedLot",
          "deliveryDate",
        ]),
      ),
      awards: arr(d.awards).map((a) => ({
        ...pick(a, ["id", "status", "date", "value", "lotID", "items"]),
        supplierNames: arr(obj(a).suppliers)
          .map((s) => obj(s).name)
          .filter((x) => typeof x === "string"),
      })),
      contracts: arr(d.contracts).map((c) =>
        pick(c, [
          "id",
          "status",
          "date",
          "dateSigned",
          "awardID",
          "contractID",
          "title",
          "value",
          "items",
        ]),
      ),
    },
  };
}
export function parseProzorro(
  input: unknown,
  now = Date.now(),
): CenterObservation[] {
  const d = obj(obj(input).data);
  if (
    typeof d.id !== "string" ||
    !/^[a-f0-9]{32}$/.test(d.id) ||
    typeof d.tenderID !== "string" ||
    !/^UA-\d{4}-\d{2}-\d{2}-\d{6}-[a-z]$/.test(d.tenderID) ||
    typeof d.dateModified !== "string"
  )
    throw Error("dc_prozorro_schema");
  const items = arr(d.items).map(obj),
    eligible = items.filter(
      (i) =>
        typeof i.description === "string" &&
        prozorroMaterial(i.description).length,
    );
  if (!eligible.length) return [];
  const metals = [
      ...new Set(
        eligible.flatMap((i) => prozorroMaterial(String(i.description))),
      ),
    ],
    url = "https://prozorro.gov.ua/tender/" + d.tenderID;
  const common = {
    metalIds: metals,
    sourceUpdatedAt: new Date(d.dateModified).toISOString(),
    sourceUrl: url,
    region: "Украина; юрисдикция реестра, место поставки не предполагается",
    title: String(d.title ?? d.tenderID),
    procedureStatus: String(d.status ?? "unknown"),
    isPriceInput: false as const,
    deliveryConfirmed: false,
    allocatedToMetal: false,
    includesServices: null,
    unitPrice: null,
  };
  const phases: [string, Record<string, unknown>, string][] = [
    ["tender_estimate", d, "tender"],
    ...arr(d.awards).map(
      (a, i) =>
        ["contract_award", obj(a), `awards[${i}]`] as [
          string,
          Record<string, unknown>,
          string,
        ],
    ),
    ...arr(d.contracts).map(
      (c, i) =>
        [
          typeof obj(c).dateSigned === "string"
            ? "signed_contract"
            : "contract_award",
          obj(c),
          `contracts[${i}]`,
        ] as [string, Record<string, unknown>, string],
    ),
  ];
  return phases.map(([kind, r, path]) => {
    const value = obj(r.value),
      ownItems = kind === "tender_estimate" ? items : arr(r.items).map(obj),
      single =
        ownItems.length === 1 &&
        typeof ownItems[0].description === "string" &&
        prozorroMaterial(String(ownItems[0].description)).length === 1
          ? ownItems[0]
          : null;
    const qty =
        typeof single?.quantity === "number" && single.quantity > 0
          ? single.quantity
          : null,
      unit =
        typeof obj(single?.unit).code === "string"
          ? String(obj(single?.unit).code)
          : null;
    const day = sourceDay(
        kind === "signed_contract" ? r.dateSigned : (r.date ?? d.date),
      ),
      tax =
        value.valueAddedTaxIncluded === false
          ? "excluded"
          : value.valueAddedTaxIncluded === true
            ? "included"
            : "unknown";
    return validateCenterObservation(
      {
        ...common,
        recordKey: `${d.id}:${path}:${String(r.id ?? d.id)}`,
        kind: kind as CenterObservation["kind"],
        metric:
          kind === "tender_estimate"
            ? "initial_tender_total"
            : path.startsWith("contracts")
              ? "contract_record_total"
              : "award_total",
        value:
          typeof value.amount === "number" && value.amount > 0
            ? value.amount
            : null,
        currency: typeof value.currency === "string" ? value.currency : null,
        unit: null,
        periodStart: day,
        periodEnd: day,
        datePrecision: day ? "day" : "unknown",
        quantity: qty,
        quantityUnit: unit,
        quantityKg:
          qty !== null && unit
            ? (normalizeMass(qty, unit)?.valueKg ?? null)
            : null,
        quantityEvidence:
          qty !== null
            ? path + ".items[0].quantity"
            : "awarded_quantity_not_published_no_tender_quantity_inheritance",
        specification: {
          description: eligible.map((i) => i.description).join("; "),
          taxStatus: tax,
          vatRate: null,
          scope:
            metals.length === 1
              ? "procurement_material_scope"
              : "mixed_items_not_unit_price",
          grade: null,
          purity: null,
          form: null,
        },
        quality: {
          status: "accepted",
          reasons: [
            "not_an_executed_physical_trade",
            "commercial_terms_and_allocated_unit_price_unverified",
          ],
        },
        provenance: {
          provider: "Prozorro",
          upstreamGroup: "procurement:UA:" + d.id,
          licenseUrl: PROZORRO_RIGHTS,
          fieldPath: path,
          valueField: path + ".value.amount",
          taxField: path + ".value.valueAddedTaxIncluded",
          contractStatus: r.status ?? null,
          notMarketQuotation: true,
        },
      },
      now,
    );
  });
}
