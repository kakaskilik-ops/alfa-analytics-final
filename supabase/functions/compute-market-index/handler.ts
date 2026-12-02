import { scheduledJob, JobError } from "../_shared/jobs.ts";
import {
  runMarketEngine3,
  ENGINE3_VERSION,
  ENGINE3_REVISION,
  type Engine3Input,
} from "../../../shared/marketEngine3.ts";
export async function handler(req: Request) {
  return scheduledJob(req, "compute-market-index", async (db) => {
    const input = await db.rpc("market3_inputs");
    if (input.error || !input.data)
      throw new JobError("market3_inputs_unavailable");
    const data = input.data as Engine3Input;
    const hash = [
      ...new Uint8Array(
        await crypto.subtle.digest(
          "SHA-256",
          new TextEncoder().encode(
            [
              ENGINE3_VERSION,
              ENGINE3_REVISION,
              data.observedOn,
              data.inputRevision,
            ].join(":"),
          ),
        ),
      ),
    ]
      .map((x) => x.toString(16).padStart(2, "0"))
      .join("");
    const cached = await db
      .from("market3_reports")
      .select("id")
      .eq("input_hash", hash)
      .limit(1);
    if (cached.error) throw new JobError("market3_cache_unavailable");
    if (cached.data?.length)
      return {
        rows: 0,
        details: {
          method: ENGINE3_VERSION,
          cached: true,
          publicPricesWritten: 0,
        },
      };
    const report = runMarketEngine3(data);
    const saved = await db
      .from("market3_reports")
      .insert({ observed_on: data.observedOn, input_hash: hash, report });
    if (saved.error) throw new JobError("market3_report_write_failed");
    return {
      rows: 1,
      details: {
        method: ENGINE3_VERSION,
        cached: false,
        experimentalMetals: report.experimentalMetals,
        validatedMetals: report.validatedMetals,
        publicPricesWritten: 0,
      },
    };
  });
}
