import type { LiveMarketData } from "./liveData";
import { fetchReferencePrices } from "./referenceMarkets";
import { WORLD_BANK_URL } from "../../shared/referenceMarkets";
import { supabase } from "@/lib/supabase";
import { priceUsdKg } from "../../shared/supplierPrices";
import {
  fetchMarketEngineReport,
  type MarketEngineReport,
} from "./marketEngine";
export interface TaxView {
  taxStatus: "included" | "excluded";
  vatRate?: number;
  minimum?: number;
  maximum?: number;
  point?: number;
  sourceUrl: string;
  sourcePublishedOn: string;
}
export interface DisplayedPrice {
  observationId?: string;
  alternatives?: DisplayedPrice[];
  assessmentKind?: "unknown" | "assessment" | "single_trade";
  vatRate?: number;
  taxStatusVerified?: boolean;
  publisherCurrency?: string;
  publisherUnit?: string;
  seriesContext?: string;
  taxViews?: TaxView[];
  metalId: string;
  pricePerKg: number;
  pricePerTon: number;
  observedOn: string;
  sourceName: string;
  sourceUrl: string;
  kind: string;
  specification: string;
  region: string;
  checkedAt: number;
  stale: boolean;
  originalPrice?: number;
  originalUnit?: string;
  dateLabel?: string;
  notes?: string;
  lowerBound?: boolean;
  taxStatus?: "included" | "excluded" | "not_applicable" | "unknown";
  category?:
    | "reference"
    | "supplier"
    | "market"
    | "owner_reference"
    | "survey_reference"
    | "assessment";
  assessmentSources?: { url: string; sourceId: string }[];
  marketRegion?: "Europe" | "USA" | "Asia" | "global";
  regionVerified?: boolean;
  minimumPerKg?: number;
  maximumPerKg?: number;
  massBasis?: "metal" | "alloy" | "contained_mo" | "contained_w";
  verificationStatus?: "unverified" | "source_matched" | "verified";
  sourcePublishedOn?: string;
}
let lastSupplierPrices: DisplayedPrice[] = [];
export function parseSupplierPriceRows(
  rows: Record<string, unknown>[],
  now = Date.now(),
): DisplayedPrice[] {
  const result = new Map<string, DisplayedPrice>();
  const conflicts = new Set<string>();
  for (const r of rows) {
    const value = Number(r.original_price),
      day = String(r.observed_on),
      checked = Date.parse(String(r.retrieved_at));
    if (
      !["rare-metals-bid", "qs-catalogue", "metotechnics-floor"].includes(
        String(r.source_id),
      ) ||
      r.original_currency !== "USD" ||
      !["kg", "lb"].includes(String(r.original_unit)) ||
      !["supplier_bid", "supplier_catalogue", "supplier_floor"].includes(
        String(r.price_kind),
      ) ||
      !Number.isFinite(value) ||
      value <= 0 ||
      !Number.isFinite(checked) ||
      checked > now + 300000 ||
      !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
      Date.parse(day) > now ||
      typeof r.specification !== "string" ||
      !r.specification.trim()
    )
      continue;
    const source =
      r.source_id === "rare-metals-bid"
        ? "Rare Metals"
        : r.source_id === "metotechnics-floor"
          ? "Metotechnics"
          : "QS Advanced Materials";
    const url = String(r.source_url);
    if (
      !(r.source_id === "rare-metals-bid"
        ? /^https:\/\/metal-supply\.biz\/product\/\d+$/.test(url)
        : r.source_id === "metotechnics-floor"
          ? url === "https://metotechnics.com/ferrosplavy-cena.htm"
          : /^https:\/\/www\.qsrarematerials\.com\/uploadfile\/down\//.test(
              url,
            ))
    )
      continue;
    const metal = String(r.metal_id);
    const key = JSON.stringify([r.source_id, metal, r.specification]);
    const old = result.get(key);
    if (
      old &&
      (old.observedOn > day ||
        (old.observedOn === day && old.checkedAt > checked))
    )
      continue;
    if (
      old &&
      old.observedOn === day &&
      old.checkedAt === checked &&
      old.originalPrice !== value
    ) {
      conflicts.add(key);
      continue;
    }
    conflicts.delete(key);
    const perKg = priceUsdKg(value, r.original_unit as "kg" | "lb");
    result.set(key, {
      metalId: metal,
      category: "supplier",
      taxStatus: r.source_id === "rare-metals-bid" ? "excluded" : "unknown",
      marketRegion: r.region === "США" ? "USA" : "Europe",
      pricePerKg: perKg,
      pricePerTon: perKg * 1000,
      observedOn: day,
      dateLabel:
        r.date_precision === "year"
          ? day.slice(0, 4) + " (год каталога)"
          : day + " (снимок предложения)",
      sourceName: source,
      sourceUrl: url,
      kind:
        r.price_kind === "supplier_bid"
          ? "Индикативная закупочная цена"
          : r.price_kind === "supplier_floor"
            ? "Нижняя граница недатированного прайса"
            : "Индикативная цена предложения — архив",
      lowerBound: r.price_kind === "supplier_floor",
      specification: r.specification,
      region:
        String(r.region) +
        " · " +
        String(r.country) +
        " · адрес поставщика, не место доставки",
      checkedAt: checked,
      stale:
        r.price_kind === "supplier_floor" ||
        r.date_precision === "year" ||
        now - Date.parse(day) > 14 * 86400000,
      originalPrice: value,
      originalUnit: r.original_unit === "kg" ? "USD/кг сплава" : "USD/lb",
      notes: String(r.notes ?? ""),
    });
  }
  return [...result.entries()]
    .filter(([k]) => !conflicts.has(k))
    .map(([, v]) => v)
    .sort(
      (a, b) =>
        b.observedOn.localeCompare(a.observedOn) ||
        a.sourceName.localeCompare(b.sourceName),
    );
}
export async function fetchDisplayedPrices(): Promise<DisplayedPrice[]> {
  const [referenceResult, supplierResult] = await Promise.allSettled([
    fetchReferencePrices(),
    supabase
      ? supabase
          .from("supplier_price_observations")
          .select(
            "metal_id,source_id,observed_on,date_precision,date_basis,original_price,original_currency,original_unit,specification,region,country,price_kind,source_url,notes,retrieved_at",
          )
          .order("observed_on", { ascending: false })
          .order("retrieved_at", { ascending: false })
          .order("id")
          .limit(1000)
      : Promise.resolve(null),
  ]);
  if (
    supplierResult.status === "fulfilled" &&
    supplierResult.value &&
    !supplierResult.value.error
  )
    lastSupplierPrices = parseSupplierPriceRows(
      supplierResult.value.data ?? [],
    );
  const rows =
    referenceResult.status === "fulfilled" ? referenceResult.value : [];
  if (referenceResult.status === "rejected" && !lastSupplierPrices.length)
    throw referenceResult.reason;
  const latest = new Map<string, (typeof rows)[number]>();
  for (const row of rows) {
    const old = latest.get(row.metal_id);
    if (!old || row.period_start > old.period_start)
      latest.set(row.metal_id, row);
  }
  return [
    ...[...latest.values()].map((r) => ({
      metalId: r.metal_id,
      category: "reference" as const,
      taxStatus: "unknown" as const,
      marketRegion: "global" as const,
      regionVerified: true,
      pricePerKg: r.price / 1000,
      pricePerTon: r.price,
      observedOn: r.period_start,
      sourceName: "World Bank",
      sourceUrl: WORLD_BANK_URL,
      kind: "Мировой месячный ориентир",
      specification: r.specification,
      region: "Мировой ориентир — не региональная котировка",
      checkedAt: r.retrievedAt,
      stale: Date.now() - Date.parse(r.period_start) > 75 * 86400000,
    })),
    ...lastSupplierPrices,
  ];
}
export type ReferenceScope = "all" | "Europe" | "USA" | "Asia" | "global";
/** Already validated public USD/kg quotations; supplier addresses never determine region. */
export function regionalPriceReferences(
  data: LiveMarketData | null | undefined,
): DisplayedPrice[] {
  return (data?.regionalQuotes ?? []).flatMap((q) => {
    const region =
      q.region === "Европа"
        ? "Europe"
        : q.region === "США"
          ? "USA"
          : q.region === "Азия"
            ? "Asia"
            : null;
    if (
      !region ||
      q.originalCurrency !== "USD" ||
      q.originalUnit !== "kg" ||
      !q.livePrice ||
      !Number.isFinite(q.livePrice)
    )
      return [];
    return [
      {
        metalId: q.metalId,
        pricePerKg: q.livePrice,
        pricePerTon: q.livePrice * 1000,
        observedOn: new Date(q.timestamp).toISOString().slice(0, 10),
        sourceName: q.sourceName,
        sourceUrl: q.sourceUrl,
        kind: "Региональная рыночная котировка",
        specification: q.marketLabel,
        region: q.marketLabel,
        checkedAt: q.timestamp,
        stale: q.dataStatus !== "live",
        category: "market" as const,
        marketRegion: region as "Europe" | "USA" | "Asia",
        regionVerified: true,
        taxStatus: "unknown" as const,
        massBasis: q.metalId.startsWith("ferro")
          ? ("alloy" as const)
          : ("metal" as const),
      },
    ];
  });
}
export function selectPrimaryPrices(
  rows: DisplayedPrice[],
  scope: ReferenceScope = "all",
) {
  const selected = new Map<string, DisplayedPrice>();
  const priority = (p: DisplayedPrice) =>
    p.category === "assessment"
      ? 4
      : p.category === "owner_reference"
        ? 3
        : p.category === "market"
          ? 2
          : 1;
  for (const r of rows) {
    if (r.category === "supplier") continue;
    if (scope !== "all" && !(r.regionVerified && r.marketRegion === scope))
      continue;
    const old = selected.get(r.metalId);
    if (
      !old ||
      priority(r) > priority(old) ||
      (r.category === old.category && r.checkedAt > old.checkedAt)
    )
      selected.set(r.metalId, r);
  }
  return [...selected.values()].map((primary) => {
    const alternatives = rows.filter(
      (r) =>
        r !== primary &&
        ["owner_reference", "survey_reference"].includes(r.category ?? "") &&
        ["owner_reference", "survey_reference", "assessment"].includes(
          primary.category ?? "",
        ) &&
        r.metalId === primary.metalId &&
        (scope === "all" || (r.regionVerified && r.marketRegion === scope)),
    );
    return alternatives.length ? { ...primary, alternatives } : primary;
  });
}
export function parseTaxViews(input: unknown, observedOn?: unknown): TaxView[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  return input.flatMap((r) => {
    if (
      !r ||
      typeof observedOn !== "string" ||
      r.assessed_on !== observedOn ||
      r.usage_permission_confirmed !== true ||
      !["included", "excluded"].includes(r.tax_status) ||
      seen.has(r.tax_status) ||
      !/^https:\/\//.test(r.evidence_url ?? "") ||
      !/^\d{4}-\d{2}-\d{2}$/.test(r.source_published_on ?? "")
    )
      return [];
    const lo = r.minimum_usd_kg == null ? undefined : Number(r.minimum_usd_kg),
      hi = r.maximum_usd_kg == null ? undefined : Number(r.maximum_usd_kg),
      point = r.point_usd_kg == null ? undefined : Number(r.point_usd_kg);
    if (
      ![lo, hi, point].every(
        (v) => v === undefined || (Number.isFinite(v) && v > 0),
      ) ||
      !(
        (lo === undefined && hi === undefined && point !== undefined) ||
        (lo !== undefined &&
          hi !== undefined &&
          lo <= hi &&
          point === undefined)
      )
    )
      return [];
    const vat = r.vat_rate == null ? undefined : Number(r.vat_rate);
    if (vat !== undefined && (!Number.isFinite(vat) || vat < 0 || vat > 1))
      return [];
    seen.add(r.tax_status);
    return [
      {
        taxStatus: r.tax_status as "included" | "excluded",
        vatRate: vat,
        minimum: lo,
        maximum: hi,
        point,
        sourceUrl: String(r.evidence_url),
        sourcePublishedOn: String(r.source_published_on),
      },
    ];
  });
}
export function parseOwnerReferences(
  rows: Record<string, unknown>[],
): DisplayedPrice[] {
  return rows.flatMap((r) => {
    const low = r.minimum_usd_kg === null ? null : Number(r.minimum_usd_kg),
      high = r.maximum_usd_kg === null ? null : Number(r.maximum_usd_kg),
      point = r.point_usd_kg === null ? null : Number(r.point_usd_kg);
    if (
      ![low, high, point].every(
        (v) => v === null || (Number.isFinite(v) && v > 0),
      ) ||
      !(
        (low === null && high === null && point !== null) ||
        (low !== null && high !== null && low <= high && point === null)
      )
    )
      return [];
    if (
      !["metal", "alloy", "contained_mo"].includes(String(r.mass_basis)) ||
      !["unverified", "source_matched", "verified"].includes(
        String(r.verification_status),
      )
    )
      return [];
    const base = point ?? low!;
    return [
      {
        observationId: String(r.id ?? r.series_key ?? r.metal_id),
        assessmentKind:
          r.assessment_kind === "single_trade"
            ? "single_trade"
            : r.assessment_kind === "assessment"
              ? "assessment"
              : "unknown",
        vatRate:
          r.tax_status !== "unknown" &&
          r.vat_rate != null &&
          Number.isFinite(Number(r.vat_rate)) &&
          Number(r.vat_rate) >= 0 &&
          Number(r.vat_rate) <= 1
            ? Number(r.vat_rate)
            : undefined,
        taxStatusVerified: r.tax_status_verified === true,
        originalUnit:
          "USD/кг" +
          (r.mass_basis === "contained_mo"
            ? " содержащегося Mo"
            : r.mass_basis === "alloy"
              ? " сплава"
              : ""),
        publisherCurrency: r.publisher_currency
          ? String(r.publisher_currency)
          : undefined,
        publisherUnit: r.publisher_unit ? String(r.publisher_unit) : undefined,
        seriesContext: r.series_context ? String(r.series_context) : undefined,
        taxViews: parseTaxViews(r.private_reference_tax_views, r.observed_on),
        metalId: String(r.metal_id),
        specification: String(r.specification),
        pricePerKg: base,
        pricePerTon: base * 1000,
        minimumPerKg: low ?? undefined,
        maximumPerKg: high ?? undefined,
        massBasis: r.mass_basis as DisplayedPrice["massBasis"],
        observedOn: String(r.observed_on ?? ""),
        dateLabel: r.observed_on
          ? String(r.observed_on)
          : "Дата исходного наблюдения не установлена",
        sourcePublishedOn: r.source_published_on
          ? String(r.source_published_on)
          : undefined,
        sourceName: "Данные владельца · " + String(r.claimed_publisher),
        sourceUrl: String(r.evidence_url ?? ""),
        kind:
          r.assessment_kind === "single_trade"
            ? "Историческое наблюдение отдельной сделки · не средняя рынка"
            : "Исторический рыночный ориентир",
        category: "owner_reference" as const,
        region: String(r.basis_description),
        marketRegion: r.market_region as DisplayedPrice["marketRegion"],
        regionVerified: r.region_verified === true,
        taxStatus: r.tax_status as DisplayedPrice["taxStatus"],
        checkedAt: Date.parse(String(r.recorded_at)),
        stale: true,
        verificationStatus:
          r.verification_status as DisplayedPrice["verificationStatus"],
        notes: String(r.verification_note),
      },
    ];
  });
}
/** Private UI model only: never passed to quote calculations, model context or exports. */
export async function fetchPrimaryPrices(): Promise<DisplayedPrice[]> {
  const [publicResult, privateResult, engineResult] = await Promise.allSettled([
    fetchDisplayedPrices(),
    supabase
      ? supabase
          .from("private_market_references")
          .select(
            "id,series_key,assessment_kind,vat_rate,tax_status_verified,original_currency,original_unit,publisher_currency,publisher_unit,series_context,private_reference_tax_views(assessed_on,tax_status,vat_rate,minimum_usd_kg,maximum_usd_kg,point_usd_kg,evidence_url,source_published_on,usage_permission_confirmed),metal_id,minimum_usd_kg,maximum_usd_kg,point_usd_kg,mass_basis,specification,market_region,region_verified,basis_description,observed_on,source_published_on,claimed_publisher,evidence_url,tax_status,verification_status,verification_note,recorded_at",
          )
          .order("recorded_at", { ascending: false })
          .order("id", { ascending: false })
          .limit(500)
      : Promise.resolve(null),
    fetchMarketEngineReport(),
  ]);
  if (privateResult.status === "rejected")
    throw Error(
      "Не удалось загрузить частные исторические ориентиры. Повторите попытку.",
    );
  const privatePrices = privateResult.value;
  if (privatePrices?.error)
    throw Error(
      "Не удалось загрузить частные исторические ориентиры. Повторите попытку.",
    );
  const owner = parseOwnerReferences(privatePrices?.data ?? []);
  if (publicResult.status === "rejected" && !owner.length)
    throw publicResult.reason;
  const rows = publicResult.status === "fulfilled" ? publicResult.value : [];
  // Preserve public monthly references as a separate source; choose per region before precedence.
  const assessments =
    engineResult.status === "fulfilled"
      ? parseEnginePrices(engineResult.value)
      : [];
  const surveys =
    engineResult.status === "fulfilled"
      ? parseSurveyReferences(engineResult.value)
      : [];
  return [
    ...assessments,
    ...surveys,
    ...owner,
    ...rows.filter((r) => r.category !== "supplier"),
  ];
}

/** Separate observed price statistics. No VAT assumptions or promotion into commercial coverage. */
export function parseSurveyReferences(
  report: MarketEngineReport | null,
  now = Date.now(),
): DisplayedPrice[] {
  if (!report || report.method !== "ALFA-MA-2" || report.budgetUsd !== 0)
    return [];
  return report.metals.flatMap((m) => {
    const s = m.context.surveys?.[0];
    if (
      !s ||
      s.sourceId !== "nbs-circulation" ||
      s.metalId !== m.metalId ||
      !s.convertedUsdKg ||
      !Number.isFinite(s.convertedUsdKg) ||
      s.convertedUsdKg <= 0 ||
      !s.fx ||
      s.fx.date !== s.periodEnd ||
      s.priceInput !== false ||
      s.taxStatus !== "unknown" ||
      s.vatRate !== null ||
      !Number.isFinite(Date.parse(s.periodStart)) ||
      !Number.isFinite(Date.parse(s.periodEnd)) ||
      Date.parse(s.periodStart) > Date.parse(s.periodEnd) ||
      !Number.isFinite(Date.parse(s.publishedAt)) ||
      !Number.isFinite(Date.parse(s.receivedAt)) ||
      Date.parse(s.periodEnd) > now ||
      Date.parse(s.publishedAt) > now + 120000 ||
      Date.parse(s.receivedAt) > now + 120000
    )
      return [];
    return [
      {
        observationId: s.id,
        metalId: m.metalId,
        category: "survey_reference" as const,
        pricePerKg: s.convertedUsdKg,
        pricePerTon: s.convertedUsdKg * 1000,
        observedOn: s.periodEnd,
        dateLabel: `${s.periodStart} — ${s.periodEnd} · 10 дней`,
        sourceName: "NBS China",
        sourceUrl: s.sourceUrl,
        kind: "Оптовая средняя за десятидневный период",
        specification: s.grade + " · " + s.form,
        region: s.region,
        marketRegion: "Asia" as const,
        regionVerified: true,
        checkedAt: Date.parse(s.receivedAt),
        stale: now - Date.parse(s.periodEnd) > 35 * 86400000,
        taxStatus: "unknown" as const,
        taxStatusVerified: false,
        massBasis: "metal" as const,
        originalPrice: s.originalCnyTon,
        originalUnit: "CNY/т",
        sourcePublishedOn: s.publishedAt.slice(0, 10),
        notes: `${s.taxNote} ${s.limitation} FX ${s.fx.date}: 1 CNY = ${s.fx.rate} USD. ${s.attribution}`,
        assessmentSources: [
          { sourceId: "Датированный курс", url: s.fx.url },
          { sourceId: "Правила использования NBS", url: s.licenseUrl },
        ],
      },
    ];
  });
}

/** Only fresh, fully specified computed results can outrank a preserved historical snapshot. */
export function parseEnginePrices(
  report: MarketEngineReport | null,
  now = Date.now(),
): DisplayedPrice[] {
  if (
    !report ||
    report.method !== "ALFA-MA-2" ||
    report.budgetUsd !== 0 ||
    !Number.isFinite(Date.parse(report.generatedAt)) ||
    Date.parse(report.generatedAt) > now + 120000 ||
    now - Date.parse(report.generatedAt) > 3 * 3600000
  )
    return [];
  return report.metals.flatMap((m) =>
    m.assessments.flatMap((a) => {
      if (
        a.status !== "calculated_assessment" ||
        !(a.price > 0) ||
        !Number.isFinite(a.price) ||
        (a.minimum !== null &&
          (!Number.isFinite(a.minimum) ||
            a.minimum <= 0 ||
            a.minimum > a.price)) ||
        (a.maximum !== null &&
          (!Number.isFinite(a.maximum) || a.maximum < a.price)) ||
        (a.minimum === null) !== (a.maximum === null) ||
        !Number.isFinite(Date.parse(a.validUntil)) ||
        Date.parse(a.validUntil) <= now ||
        !["excluded", "not_applicable"].includes(a.spec.taxStatus) ||
        a.independentSources < 3 ||
        a.inputs.length < 3 ||
        a.inputs.some(
          (i) =>
            !Number.isFinite(i.weight) ||
            i.weight <= 0 ||
            !Number.isFinite(i.normalized.mean) ||
            i.normalized.mean <= 0,
        ) ||
        Math.abs(a.inputs.reduce((sum, i) => sum + i.weight, 0) - 1) > 1e-8 ||
        Math.abs(
          a.inputs.reduce((sum, i) => sum + i.weight * i.normalized.mean, 0) -
            a.price,
        ) > Math.max(1e-8, a.price * 1e-8) ||
        new Set(a.inputs.map((i) => i.publisherId)).size < 3 ||
        a.inputs.some((i) => {
          try {
            const u = new URL(i.url);
            return u.protocol !== "https:" || !!u.username || !!u.password;
          } catch {
            return true;
          }
        })
      )
        return [];
      return [
        {
          metalId: m.metalId,
          category: "assessment" as const,
          pricePerKg: a.price,
          pricePerTon: a.price * 1000,
          minimumPerKg: a.minimum ?? undefined,
          maximumPerKg: a.maximum ?? undefined,
          observedOn: a.observedOn,
          sourceName: "ALFA-MA-2",
          sourceUrl: a.inputs[0].url,
          kind:
            a.calculation === "verified_transaction_vwap"
              ? "Расчётная оценка по подтверждённым сделкам (VWAP)"
              : "Расчётная оценка независимых источников",
          specification: [
            a.spec.grade,
            a.spec.form,
            a.spec.delivery,
            a.spec.paymentTerms,
          ].join(" · "),
          region: a.spec.region + " · " + a.spec.country,
          checkedAt: Date.parse(report.generatedAt),
          stale: false,
          taxStatus: a.spec.taxStatus,
          taxStatusVerified: true,
          massBasis:
            a.spec.massBasis === "product"
              ? m.metalId.startsWith("ferro")
                ? ("alloy" as const)
                : ("metal" as const)
              : a.spec.massBasis,
          marketRegion:
            a.spec.region === "Европа"
              ? ("Europe" as const)
              : a.spec.region === "США"
                ? ("USA" as const)
                : ("Asia" as const),
          regionVerified: true,
          assessmentSources: a.inputs.map((i) => ({
            url: i.url,
            sourceId: i.sourceId,
          })),
          notes:
            "Расчётная оценка. Точность относительно Argus не установлена; разброс источников не вероятность прогноза.",
        },
      ];
    }),
  );
}
