import type { CenterObservation } from "../../../shared/dataCenter.ts";

interface CenterWriter {
  rpc(name: string, args: Record<string, unknown>): PromiseLike<{
    data: unknown;
    error: { code?: string } | null;
  }>;
}
const MAX_RECORDS = 250;
const MAX_JSON_BYTES = 524288;
const encoder = new TextEncoder();

/** Bound lock duration and request size without dropping any observation or provenance. */
export function centerIngestChunks(records: CenterObservation[]): CenterObservation[][] {
  const chunks: CenterObservation[][] = [];
  let chunk: CenterObservation[] = [], bytes = 2;
  for (const record of records) {
    const size = encoder.encode(JSON.stringify(record)).length;
    if (size + 2 > MAX_JSON_BYTES) throw Error("dc_ingest_record_too_large");
    if (chunk.length && (chunk.length >= MAX_RECORDS || bytes + size + 1 > MAX_JSON_BYTES)) {
      chunks.push(chunk);
      chunk = [];
      bytes = 2;
    }
    bytes += size + (chunk.length ? 1 : 0);
    chunk.push(record);
  }
  if (chunk.length) chunks.push(chunk);
  return chunks;
}

/**
 * data_center_ingest uses an append-only content hash: successful earlier chunks
 * remain safe if a later request fails, and the next normal scheduled run dedups
 * them. Repeating the raw body keeps every row linked to the same original hash.
 * Retry only transient database contention; do not retry permissions, malformed
 * records, budgets or remote source requests, and never modify source cooldowns.
 */
export async function ingestCenterBatch(
  db: CenterWriter,
  sourceId: string,
  result: { records: CenterObservation[]; url: string; raw: string },
  wait: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<number> {
  let written = 0;
  for (const records of centerIngestChunks(result.records)) {
    for (let attempt = 0; ; attempt++) {
      const save = await db.rpc("data_center_ingest", {
        p_source: sourceId,
        p_records: records,
        p_url: result.url,
        p_body: result.raw,
      });
      if (save.error) {
        const busy = ["57014", "55P03", "40P01"].includes(save.error.code ?? "");
        if (busy && attempt < 2) { await wait(attempt === 0 ? 250 : 750); continue; }
        throw Error(busy ? "dc_ingest_storage_busy" : "dc_observation_write_failed");
      }
      if (typeof save.data !== "number" || !Number.isSafeInteger(save.data) || save.data < 0 || save.data > records.length) {
        throw Error("dc_ingest_result_invalid");
      }
      written += save.data;
      break;
    }
  }
  return written;
}
