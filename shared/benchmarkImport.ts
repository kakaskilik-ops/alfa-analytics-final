import { isMetal } from "../supabase/functions/_shared/universe.ts";
/** Owner-supplied licensed reference only; never a public price feed or calibration target. */
export function parseBenchmarkImport(input: unknown) {
  if (!Array.isArray(input) || !input.length || input.length > 100)
    throw Error("Разрешено от 1 до 100 эталонных записей.");
  return input.map((r) => {
    if (
      !r ||
      !isMetal(r.metal_id) ||
      !["argus", "fastmarkets", "smm", "other"].includes(r.provider) ||
      !["Европа", "США", "Азия"].includes(r.region) ||
      !["USD", "EUR", "CNY", "RUB"].includes(r.currency) ||
      !["kg", "ton", "lb"].includes(r.unit) ||
      typeof r.price !== "number" ||
      !Number.isFinite(r.price) ||
      r.price <= 0
    )
      throw Error("Проверьте металл, регион, валюту, единицу и цену эталона.");
    if (
      r.rights_attested !== true ||
      typeof r.license_reference !== "string" ||
      !r.license_reference.trim() ||
      r.license_reference.length > 1000
    )
      throw Error("Нужно подтверждение прав и описание разрешения.");
    if (
      typeof r.observed_on !== "string" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(r.observed_on) ||
      !Number.isFinite(Date.parse(r.observed_on)) ||
      new Date(r.observed_on).toISOString().slice(0, 10) !== r.observed_on ||
      r.observed_on > new Date().toISOString().slice(0, 10)
    )
      throw Error("Нужна реальная дата эталона.");
    const spec = {
      grade: r.grade,
      form: r.form,
      purity: r.purity,
      massBasis: r.mass_basis,
      taxStatus: r.tax_status,
      deliveryBasis: r.delivery_basis,
      country: r.country,
    };
    if (
      Object.values(spec).some(
        (v) => typeof v !== "string" || !v.trim() || v.length > 300,
      ) ||
      !["metal", "alloy", "contained_metal"].includes(r.mass_basis) ||
      !["included", "excluded"].includes(r.tax_status)
    )
      throw Error(
        "Нужны одинаковые коммерческие условия, известный НДС и массовая база.",
      );
    return {
      provider: r.provider,
      metal_id: r.metal_id,
      commercial_key: JSON.stringify(spec),
      region: r.region,
      currency: r.currency,
      unit: r.unit,
      price: r.price,
      published_at: r.observed_on + "T12:00:00Z",
      license_reference: r.license_reference.trim(),
      redistribution_allowed: false,
    };
  });
}
