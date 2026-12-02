import {
  validateCenterObservation,
  type CenterObservation,
} from "./dataCenter.ts";

export const BCRP_ORIGIN = "https://estadisticas.bcrp.gob.pe";
export const BCRP_TERMS =
  BCRP_ORIGIN + "/estadisticas/series/ayuda/condiciones-de-uso";
export const BCRP_SERIES = [
  { code: "PD04701XD", metal: "copper", name: "Cobre" },
  { code: "PD04703XD", metal: "zinc", name: "Zinc" },
] as const;
export function bcrpRequest(now = Date.now()) {
  // A bounded 90-day overlap captures revisions, without an unbounded history download.
  return (
    BCRP_ORIGIN +
    "/estadisticas/series/api/PD04701XD-PD04703XD/json/" +
    new Date(now - 90 * 86400000).toISOString().slice(0, 10) +
    "/" +
    new Date(now).toISOString().slice(0, 10) +
    "/esp"
  );
}
/** Official API currently appends one PHP notice after a complete JSON document.
 * Accept ONLY this documented vendor defect; never execute/render the HTML or repair JSON.
 * The full original response is archived by ingestion and the warning follows each record.
 */
export function decodeBcrp(raw: string): {
  body: unknown;
  warning: string | null;
} {
  if (raw.length > 2097152) throw Error("dc_bcrp_size");
  const marker = "<br />\n<font size='1'><table class='xdebug-error xe-notice'";
  const boundary = raw.indexOf(marker);
  if (boundary < 0) {
    try {
      return { body: JSON.parse(raw), warning: null };
    } catch {
      throw Error("dc_bcrp_invalid_json");
    }
  }
  const suffix = raw.slice(boundary),
    notices = suffix.match(/Notice: [^<]+/g) ?? [];
  if (
    suffix.length > 12000 ||
    notices.length !== 1 ||
    notices[0] !==
      "Notice: Undefined offset: 1 in /var/www/html/estadisticas/application/views/scripts/api/index.phtml on line " ||
    !suffix.includes("on line <i>1862</i>") ||
    !suffix.trim().endsWith("</table></font>") ||
    /<script|Warning:|Fatal|Parse error|"periods"|"values"/i.test(suffix)
  )
    throw Error("dc_bcrp_unknown_response_suffix");
  try {
    return {
      body: JSON.parse(raw.slice(0, boundary)),
      warning: "bcrp_appended_php_notice_1862",
    };
  } catch {
    throw Error("dc_bcrp_invalid_json");
  }
}
const object = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};
const months = [
  "Ene",
  "Feb",
  "Mar",
  "Abr",
  "May",
  "Jun",
  "Jul",
  "Ago",
  "Set",
  "Oct",
  "Nov",
  "Dic",
];
export function bcrpDay(value: unknown) {
  const m =
    typeof value === "string" &&
    /^(\d{2})\.([A-Za-z]{3})\.(\d{2})$/.exec(value);
  if (!m) throw Error("dc_bcrp_date");
  const month = months.indexOf(m[2]);
  if (month < 0) throw Error("dc_bcrp_date");
  const day = `20${m[3]}-${String(month + 1).padStart(2, "0")}-${m[1]}`;
  if (new Date(day).toISOString().slice(0, 10) !== day)
    throw Error("dc_bcrp_date");
  return day;
}
export const bcrpCentsPerPoundToUsdPerKg = (n: number) =>
  (n * 0.01) / 0.45359237;
export function parseBcrp(
  raw: string,
  url: string,
  now = Date.now(),
): CenterObservation[] {
  const { body, warning } = decodeBcrp(raw),
    root = object(body),
    config = object(root.config);
  const u = new URL(url);
  if (
    u.origin !== BCRP_ORIGIN ||
    u.username ||
    u.password ||
    u.port ||
    !/^\/estadisticas\/series\/api\/PD04701XD-PD04703XD\/json\/\d{4}-\d{2}-\d{2}\/\d{4}-\d{2}-\d{2}\/esp$/.test(
      u.pathname,
    ) ||
    u.search ||
    u.hash
  )
    throw Error("dc_bcrp_url");
  if (
    config.title !== "Cotizaciones internacionales" ||
    !Array.isArray(config.series) ||
    config.series.length !== 2 ||
    config.series.some(
      (s, i) =>
        object(s).name !==
          `Cotizaciones internacionales - ${BCRP_SERIES[i].name} (Londres, cUS$ por libras)` ||
        object(s).dec !== "2",
    ) ||
    !Array.isArray(root.periods) ||
    root.periods.length > 100
  )
    throw Error("dc_bcrp_schema");
  const result: CenterObservation[] = [],
    dates = new Set<string>();
  const [start, end] = u.pathname.split("/").slice(-3, -1);
  for (const p of root.periods) {
    const r = object(p),
      date = bcrpDay(r.name);
    if (
      dates.has(date) ||
      date < start ||
      date > end ||
      !Array.isArray(r.values) ||
      r.values.length !== 2
    )
      throw Error("dc_bcrp_period");
    dates.add(date);
    for (const [i, v] of r.values.entries()) {
      if (v === "n.d.") continue; // Missing days stay missing, never zero or forward-filled.
      if (
        typeof v !== "string" ||
        !/^\d+(?:\.\d+)?$/.test(v) ||
        !Number.isFinite(Number(v)) ||
        Number(v) <= 0
      )
        throw Error("dc_bcrp_value");
      const source = BCRP_SERIES[i];
      result.push(
        validateCenterObservation(
          {
            recordKey: source.code + ":" + date,
            metalIds: [source.metal],
            kind: "statistical_indicator",
            metric: "daily_london_price_reference",
            value: Number(v),
            currency: "USD",
            unit: "US_cent/lb",
            periodStart: date,
            periodEnd: date,
            datePrecision: "day",
            sourceUpdatedAt: null,
            sourceUrl:
              BCRP_ORIGIN +
              "/estadisticas/series/diarias/resultados/" +
              source.code +
              "/html",
            region: "London",
            specification: {
              seriesCode: source.code,
              originalName: object(config.series[i]).name,
              marketBasis: "unspecified_london_reference",
              grade: null,
              form: null,
              vatStatus: "unknown",
              contractMaturity: null,
              upstream: "Reuters",
              independenceGroup: "reuters_london_reference",
              displayUsdPerKg: bcrpCentsPerPoundToUsdPerKg(Number(v)),
              conversion: "original_US_cents_per_lb * 0.01 / 0.45359237",
              commercialPriceEligible: false,
            },
            quality: {
              status: "accepted",
              reasons: [
                "reference_only_contract_grade_and_tax_not_confirmed",
                ...(warning ? [warning] : []),
              ],
            },
            provenance: {
              publisher: "Banco Central de Reserva del Perú (BCRPData)",
              upstream: "Reuters",
              rightsUrl: BCRP_TERMS,
              seriesUrl:
                BCRP_ORIGIN +
                "/estadisticas/series/diarias/resultados/" +
                source.code +
                "/html",
              definitionUrl:
                BCRP_ORIGIN +
                "/estadisticas/series/diarias/cotizaciones-internacionales",
              originalValue: v,
              originalUnit: "cUS$ por libras",
              sourceWarning: warning,
              sourceUpdateTimeKnown: false,
              rangePublished: false,
            },
            isPriceInput: false,
          },
          now,
        ),
      );
    }
  }
  return result;
}
