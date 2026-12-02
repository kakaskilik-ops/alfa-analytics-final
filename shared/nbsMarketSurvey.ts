/** Official NBS circulation-market survey. Period averages are never today's spot quotations. */
export const NBS_INDEX = "https://www.stats.gov.cn/sj/zxfb/";
export const NBS_TERMS =
  "https://www.stats.gov.cn/wzgl/202302/t20230217_1912857.html";
export const NBS_BOOTSTRAP = [
  "https://www.stats.gov.cn/sj/zxfbhjd/202611/t20261123_1965935.html",
  "https://www.stats.gov.cn/sj/zxfbhjd/202611/t20261113_1965820.html",
  "https://www.stats.gov.cn/sj/zxfbhjd/202611/t20261103_1965738.html",
] as const;
const products = [
  {
    metalId: "copper",
    name: "电解铜(1#)",
    grade: "1#; Cu+Ag ≥99,95%",
    form: "электролитическая медь",
    proof: "铜与银质量分数≥99.95%",
  },
  {
    metalId: "aluminum",
    name: "铝锭(A00)",
    grade: "A00; Al ≥99,7%",
    form: "слиток",
    proof: "铝质量分数≥99.7%",
  },
  {
    metalId: "zinc",
    name: "锌锭(0#)",
    grade: "0#; Zn ≥99,995%",
    form: "слиток",
    proof: "锌质量分数≥99.995%",
  },
] as const;
const text = (s: string) =>
  s
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;|&#160;|&#xA0;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/（/g, "(")
    .replace(/）/g, ")")
    .replace(/\s+/g, "");
export function isNbsArticle(url: string) {
  return /^https:\/\/www\.stats\.gov\.cn\/sj\/(?:zxfb|zxfbhjd)\/20\d{4}\/t20\d{6}_\d+\.html$/.test(
    url,
  );
}
/** Only publisher-disclosed static article links; no arbitrary URL or script execution. */
export function discoverNbsArticles(html: string): string[] {
  const found = new Set<string>();
  for (const m of html.matchAll(
    /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi,
  )) {
    if (!text(m[2]).includes("流通领域重要生产资料市")) continue;
    try {
      const url = new URL(m[1], NBS_INDEX).href.replace(
        "/sj/zxfb/",
        "/sj/zxfbhjd/",
      );
      if (isNbsArticle(url)) found.add(url);
    } catch {
      /* Invalid publisher link is not an allowed endpoint. */
    }
  }
  return [...found].sort().reverse().slice(0, 3);
}
export function parseNbsSurvey(html: string, url: string, now = Date.now()) {
  if (!isNbsArticle(url) || html.length > 1048576)
    throw Error("nbs_invalid_source");
  const title = html.match(
    /<meta\b[^>]*name=["']ArticleTitle["'][^>]*content=["']([^"']+)["']/i,
  )?.[1];
  const period = text(title ?? "").match(
    /^(20\d{2})年(\d{1,2})月(上|中|下)旬流通领域重要生产资料市场价格变动情况$/,
  );
  const publication = html.match(
    /<meta\b[^>]*name=["']PubDate["'][^>]*content=["']([^"']+)["']/i,
  )?.[1];
  if (
    !period ||
    !publication ||
    !/^\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}$/.test(publication)
  )
    throw Error("nbs_invalid_period");
  const year = Number(period[1]),
    month = Number(period[2]);
  if (month < 1 || month > 12) throw Error("nbs_invalid_period");
  const start = period[3] === "上" ? 1 : period[3] === "中" ? 11 : 21;
  const end =
    period[3] === "上"
      ? 10
      : period[3] === "中"
        ? 20
        : new Date(Date.UTC(year, month, 0)).getUTCDate();
  const date = (d: number) =>
    `${year}-${String(month).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const periodStart = date(start),
    periodEnd = date(end);
  const publishedAt =
    publication.replace(/\//g, "-").replace(" ", "T") + ":00+08:00";
  if (
    !Number.isFinite(Date.parse(publishedAt)) ||
    Date.parse(publishedAt) > now + 120000 ||
    new Date(Date.parse(publishedAt) + 8 * 3600000)
      .toISOString()
      .slice(0, 16) !== publication.replace(/\//g, "-").replace(" ", "T") ||
    Date.parse(periodEnd) + 16 * 3600000 > Date.parse(publishedAt) ||
    Date.parse(periodEnd) > now
  )
    throw Error("nbs_invalid_period");
  const body = text(html);
  if (
    !body.includes("本期价格(元)") ||
    !body.includes("流通费用、利润和税费") ||
    !body.includes("300多个交易市场") ||
    !body.includes("31个省") ||
    !body.includes("2000家")
  )
    throw Error("nbs_methodology_changed");
  const matches = new Map<string, number[]>();
  for (const tr of html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...tr[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(
      (m) => text(m[1]),
    );
    if (cells.length !== 5) continue;
    const p = products.find((p) => p.name === cells[0]);
    if (!p) continue;
    if (
      cells[1] !== "吨" ||
      !cells.slice(2).every((v) => /^-?\d+(?:\.\d+)?$/.test(v))
    )
      throw Error("nbs_invalid_unit_or_value");
    const values = cells.slice(2).map(Number),
      [price, change, changePct] = values;
    if (
      !values.every(Number.isFinite) ||
      !(price > 0) ||
      !(price - change > 0) ||
      Math.abs((change / (price - change)) * 100 - changePct) > 0.15
    )
      throw Error("nbs_invalid_unit_or_value");
    const old = matches.get(p.metalId);
    if (old && old.some((v, i) => v !== values[i]))
      throw Error("nbs_conflicting_copies");
    matches.set(p.metalId, values);
  }
  if (matches.size !== 3 || products.some((p) => !body.includes(p.proof)))
    throw Error("nbs_product_specification_changed");
  return products.map((p) => {
    const [value, change, changePct] = matches.get(p.metalId)!;
    return {
      id: `nbs-circulation:${p.metalId}:${periodEnd}:${value}`,
      source_id: "nbs-circulation",
      metal_id: p.metalId,
      kind: "wholesale_survey",
      value,
      unit: "CNY/ton",
      // An explicit period-end marker, not a quotation timestamp.
      observed_at: periodEnd + "T00:00:00Z",
      source_updated_at: new Date(publishedAt).toISOString(),
      received_at: new Date(now).toISOString(),
      source_url: url,
      details: {
        periodStart,
        periodEnd,
        datePrecision: "ten_day_period",
        currency: "CNY",
        massUnit: "ton",
        grade: p.grade,
        form: p.form,
        region: "Китай, 31 провинция",
        statistic: "wholesale_period_average",
        taxStatus: "unknown",
        vatRate: null,
        taxNote:
          "Источник включает налоги, прибыль и издержки обращения; ставка НДС отдельно не раскрыта. Цена без НДС не вычисляется.",
        publishedAt: new Date(publishedAt).toISOString(),
        changeCnyTon: change,
        changePct,
        previousPeriodAverageDerived: value - change,
        attribution:
          "国家统计局网站 (NBS China); 中国统计信息服务中心 / 卓创资讯",
        methodology:
          "Обследование около 2 000 оптовиков/агентов/дилеров на более чем 300 рынках; средняя за десятидневный период",
        licenseUrl: NBS_TERMS,
        commercialPrice: false,
        priceInput: false,
        timestampMeaning: "period-end marker, not trade time",
        referenceOnly: true,
      },
    };
  });
}

type Row = Record<string, unknown>;
/** Reproduce conversion of a period average; never remove an assumed VAT rate. */
export function nbsSurveyContext(signals: Row[], fx: Row[]) {
  return signals
    .filter(
      (r) =>
        r.source_id === "nbs-circulation" &&
        r.kind === "wholesale_survey" &&
        r.unit === "CNY/ton",
    )
    .flatMap((r) => {
      const d = r.details as Record<string, unknown> | null;
      const value = Number(r.value);
      if (
        !d ||
        d.commercialPrice !== false ||
        d.priceInput !== false ||
        d.statistic !== "wholesale_period_average" ||
        d.taxStatus !== "unknown" ||
        d.vatRate !== null ||
        !products.some(
          (p) =>
            p.metalId === r.metal_id &&
            p.grade === d.grade &&
            p.form === d.form,
        ) ||
        !isNbsArticle(String(r.source_url)) ||
        !Number.isFinite(value) ||
        value <= 0 ||
        !/^20\d{2}-\d{2}-\d{2}$/.test(String(d.periodEnd)) ||
        !/^20\d{2}-\d{2}-\d{2}$/.test(String(d.periodStart))
      )
        return [];
      const candidates = fx.filter(
        (f) =>
          f.base_currency === "CNY" &&
          f.quote_currency === "USD" &&
          String(f.rate_date).slice(0, 10) === d.periodEnd &&
          Number.isFinite(Number(f.rate)) &&
          Number(f.rate) > 0 &&
          /^https:\/\//.test(String(f.source_url)),
      );
      const rates = new Set(candidates.map((f) => Number(f.rate)));
      const f = rates.size === 1 ? candidates[0] : null;
      return [
        {
          id: String(r.id),
          metalId: String(r.metal_id),
          sourceId: "nbs-circulation",
          sourceUrl: String(r.source_url),
          periodStart: String(d.periodStart),
          periodEnd: String(d.periodEnd),
          publishedAt: String(d.publishedAt),
          receivedAt: String(r.received_at),
          grade: String(d.grade),
          form: String(d.form),
          region: String(d.region),
          originalCnyTon: value,
          changeCnyTon: Number(d.changeCnyTon),
          changePct: Number(d.changePct),
          convertedUsdKg: f ? (value * Number(f.rate)) / 1000 : null,
          fx: f
            ? {
                date: String(d.periodEnd),
                rate: Number(f.rate),
                url: String(f.source_url),
              }
            : null,
          taxStatus: "unknown" as const,
          vatRate: null,
          taxNote: String(d.taxNote),
          attribution: String(d.attribution),
          licenseUrl: NBS_TERMS,
          statistic: "wholesale_period_average",
          datePrecision: "ten_day_period",
          priceInput: false,
          limitation:
            "Оптовая средняя за указанный период. Не сегодняшняя spot-котировка. Пересчёт в USD — по справочному курсу на конец периода; цена без НДС не подтверждена.",
        },
      ];
    })
    .sort(
      (a, b) =>
        b.periodEnd.localeCompare(a.periodEnd) ||
        b.receivedAt.localeCompare(a.receivedAt),
    );
}
