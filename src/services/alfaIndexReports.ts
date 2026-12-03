import { supabase } from "@/lib/supabase";
import { parseLatestIndexReport, type AlfaIndexReport } from "./alfaIndex";

export async function fetchLatestIndexReport(
  signal?: AbortSignal,
  previous: AlfaIndexReport | null = null,
): Promise<AlfaIndexReport | null> {
  if (!supabase) return null;
  const bounded = signal
    ? AbortSignal.any([signal, AbortSignal.timeout(15000)])
    : AbortSignal.timeout(15000);
  // The full report includes historical model evidence. Do not download it every 30 seconds if unchanged.
  if (previous) {
    const metadata = await supabase
      .from("alfa_index_reports")
      .select("calculatedAt:report->>generatedAt")
      .order("generated_at", { ascending: false })
      .limit(1)
      .abortSignal(bounded);
    if (metadata.error)
      throw Error("Сохранённый расчёт ALFA INDEX временно недоступен.");
    if (!metadata.data?.length) return null;
    if (metadata.data[0].calculatedAt === previous.generatedAt) return previous;
  }
  const query = supabase
    .from("alfa_index_reports")
    .select("report")
    .order("generated_at", { ascending: false })
    .limit(1);
  const r = await query.abortSignal(bounded);
  if (r.error)
    throw Error("Сохранённый расчёт ALFA INDEX временно недоступен.");
  const value = r.data?.[0]?.report,
    report = parseLatestIndexReport(value);
  if (value && !report)
    throw Error("Последний расчёт ALFA INDEX не прошёл проверку формата.");
  return report;
}
