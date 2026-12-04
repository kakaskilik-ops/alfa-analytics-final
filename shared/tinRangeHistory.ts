/** Limited private numerical statistics from the public LME cash table; never a licensed live feed. */
import { day, summarizeRange } from "./indexRanges.ts";
export const TIN_RANGE_URL =
  "https://www.westmetall.com/en/markdaten.php?action=table&field=LME_Sn_cash";
export const TIN_OVERVIEW = "https://www.westmetall.com/en/markdaten.php";
export const TIN_TERMS = "https://www.westmetall.com/en/impressum.html";
export const TIN_PROFILE =
  "ftj:sn-cash:UK supplier; delivery destination not stated:unknown";
const plain = (s: string) =>
  s
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;|&#160;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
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
const value = (s: string) =>
  /^\d{1,3}(?:,\d{3})*\.\d{2}$/.test(s) || /^\d+\.\d{2}$/.test(s)
    ? Number(s.replace(/,/g, ""))
    : NaN;
export function tinTermsText(html: string) {
  const s = /<h2>Legal Notice\s*<\/h2>([\s\S]*?)(?:<\/div>|<h2)/i.exec(
    html,
  )?.[1];
  if (!s || html.length > 262144) throw Error("index_range_terms_schema");
  return plain(s);
}
/** Validate the public cash table and overview once, without fetching or persisting the full archive. */
export function parseTinCashHistory(
  html: string,
  overview: string,
  now = Date.now(),
) {
  if (
    html.length > 524288 ||
    overview.length > 524288 ||
    !/<h2>Tin<\/h2>/.test(html) ||
    !html.includes("field=LME_Sn_cash") ||
    !html.includes("LME Tin Cash-Settlement</th>") ||
    !html.includes("LME Tin 3-month</th>") ||
    !html.includes("LME Tin stock</th>")
  )
    throw Error("index_range_tin_schema");
  const official =
    /<table\b[^>]*class="marginalia extended-head"[^>]*>([\s\S]*?)<\/table>/i.exec(
      overview,
    )?.[1] ?? "";
  if (
    !plain(official).includes("Official LME-Prices in US Dollar") ||
    !plain(official).includes("in US Dollar per ton") ||
    !plain(official).includes("Settlement Kasse")
  )
    throw Error("index_range_tin_unit");
  const expectedHeaders = [
    "date",
    "LME Tin Cash-Settlement",
    "LME Tin 3-month",
    "LME Tin stock",
  ];
  const headers = [...html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)]
    .map((m) =>
      [...m[1].matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/gi)].map((h) =>
        plain(h[1]),
      ),
    )
    .filter((h) => h.length);
  if (
    !headers.length ||
    headers.some(
      (h) => h.length !== 4 || h.some((v, i) => v !== expectedHeaders[i]),
    )
  )
    throw Error("index_range_tin_column_order");
  const today = new Date(now).toISOString().slice(0, 10),
    seen = new Map<string, number>();
  let parsedRows = 0;
  for (const row of html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...row[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(
      (m) => plain(m[1]),
    );
    if (!cells.length) continue;
    if (cells.length !== 4) throw Error("index_range_tin_row");
    const m = /^(\d{2})\. ([A-Za-z]+) (20\d{2})$/.exec(cells[0]),
      month = months.indexOf(m?.[2] ?? "") + 1;
    const date = m ? `${m[3]}-${String(month).padStart(2, "0")}-${m[1]}` : "",
      price = value(cells[1]);
    if (!day(date) || !Number.isFinite(price) || price <= 0)
      throw Error("index_range_tin_value");
    if (date > today) throw Error("index_range_tin_future_date");
    if (seen.has(date) && seen.get(date) !== price)
      throw Error("index_range_tin_conflicting_date");
    seen.set(date, price);
    parsedRows++;
    if (parsedRows > 400) throw Error("index_range_tin_count");
  }
  const points = [...seen]
    .map(([date, value]) => ({ date, value: value / 1000 }))
    .sort((a, b) => a.date.localeCompare(b.date));
  if (points.length < 2 || points.length > 400)
    throw Error("index_range_tin_count");
  const latest = [...points].sort((a, b) => b.date.localeCompare(a.date))[0];
  const row = [...official.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].find(
    (r) => plain(r[1]).startsWith("Tin "),
  );
  const cash = row
    ? [...row[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((m) =>
        plain(m[1]),
      )[1]
    : "";
  if (
    !cash ||
    value(cash) / 1000 !== latest.value ||
    !official.includes(
      latest.date.slice(8, 10) +
        ". " +
        months[Number(latest.date.slice(5, 7)) - 1] +
        " " +
        latest.date.slice(0, 4),
    )
  )
    throw Error("index_range_tin_overview_mismatch");
  return {
    latest: { ...latest, originalValue: seen.get(latest.date)! },
    points,
  };
}
export function parseTinRange(
  html: string,
  overview: string,
  anchor: { date: string; value: number },
  documentSha256: string,
  termsSha256: string,
  now = Date.now(),
) {
  const { points } = parseTinCashHistory(html, overview, now);
  return summarizeRange(
    points,
    anchor,
    {
      metalId: "tin",
      sourceId: "westmetall-tin-history",
      profile: TIN_PROFILE,
      sourceUrl: TIN_RANGE_URL,
      documentSha256,
      termsSha256,
    },
    new Date(now).toISOString().slice(0, 10),
  );
}
