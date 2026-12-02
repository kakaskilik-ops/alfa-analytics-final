export const GOLD_HG_URL = "https://api.gold-api.com/price/HG";
export const CFTC_URL =
  "https://publicreporting.cftc.gov/resource/72hh-3qpy.json?$where=cftc_contract_market_code%3D%27085692%27&$order=report_date_as_yyyy_mm_dd%20DESC&$limit=4";
export function parseGoldHg(value: unknown, now = Date.now()) {
  const r = value as Record<string, unknown>,
    at = Date.parse(String(r?.updatedAt));
  if (
    !r ||
    r.symbol !== "HG" ||
    r.currency !== "USD" ||
    typeof r.price !== "number" ||
    !Number.isFinite(r.price) ||
    r.price <= 0 ||
    !Number.isFinite(at) ||
    at > now + 120000
  )
    throw Error("hg_validation_failed");
  return [
    {
      id: "gold-api-hg:" + String(r.updatedAt),
      source_id: "gold-api-hg",
      metal_id: "copper",
      kind: "provider_reference",
      value: r.price,
      unit: "USD/native_unit_unconfirmed",
      observed_at: null,
      source_updated_at: new Date(at).toISOString(),
      source_url: GOLD_HG_URL,
      received_at: new Date(now).toISOString(),
      details: {
        symbol: "HG",
        commercialPrice: false,
        missing: [
          "mass_unit",
          "contract",
          "physical_grade",
          "delivery",
          "tax",
          "trade_timestamp",
        ],
        timestampMeaning: "provider retrieval time, not trade time",
        stale: now - at > 86400000,
      },
    },
  ];
}
export function parseCftcCopper(value: unknown, now = Date.now()) {
  if (!Array.isArray(value) || value.length > 100)
    throw Error("cftc_validation_failed");
  const result = [];
  for (const r of value) {
    if (
      r?.cftc_contract_market_code !== "085692" ||
      !/COPPER/i.test(r.market_and_exchange_names ?? "")
    )
      throw Error("cftc_wrong_contract");
    const date = String(r.report_date_as_yyyy_mm_dd ?? "").slice(0, 10),
      at = Date.parse(date);
    const oi = Number(r.open_interest_all),
      long = Number(r.m_money_positions_long_all),
      short = Number(r.m_money_positions_short_all);
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      !Number.isFinite(at) ||
      new Date(at).toISOString().slice(0, 10) !== date ||
      at > now ||
      [
        r.open_interest_all,
        r.m_money_positions_long_all,
        r.m_money_positions_short_all,
      ].some((v) => v === null || v === undefined || v === "") ||
      ![oi, long, short].every((v) => Number.isSafeInteger(v) && v >= 0) ||
      long > oi ||
      short > oi
    )
      throw Error("cftc_validation_failed");
    result.push({
      id: "cftc-cot:085692:" + date,
      source_id: "cftc-cot",
      metal_id: "copper",
      kind: "futures_positioning",
      value: oi,
      unit: "contracts",
      observed_at: date + "T00:00:00Z",
      source_updated_at: null,
      received_at: new Date(now).toISOString(),
      source_url: CFTC_URL,
      details: {
        contract: r.market_and_exchange_names,
        contractCode: "085692",
        reportDate: date,
        managedMoneyLong: long,
        managedMoneyShort: short,
        managedMoneyNet: long - short,
        commercialPrice: false,
        physicalPurchases: false,
        stale: now - at > 12 * 86400000,
        description:
          "Открытые позиции, не объём торгов и не физические закупки",
      },
    });
  }
  return result;
}
