import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { parseCenterCsv, parseEurostat, eurostatRequest, type CenterObservation } from "../../shared/dataCenter";
import { centerIngestChunks, ingestCenterBatch } from "../../supabase/functions/collect-data-center/ingest";
import { IMF_REQUEST, parseImfMarkets } from "../../shared/imfMarkets";

const now = Date.parse("2026-12-03T23:40:00Z"),
  url = eurostatRequest(now),
  raw = readFileSync("tests/fixtures/index4/eurostat-history.json", "utf8"),
  records = parseEurostat(JSON.parse(raw), url, now);

describe("bounded real Eurostat ingestion and official CSV encodings", () => {
  it("preserves every real cell and its original typed status while bounding SQL lock duration", () => {
    const chunks = centerIngestChunks(records);
    expect(records).toHaveLength(4976);
    expect(chunks).toHaveLength(20);
    expect(chunks.flat()).toEqual(records);
    expect(chunks.every((c) => c.length <= 250 && Buffer.byteLength(JSON.stringify(c)) <= 524288)).toBe(true);
    expect(chunks.flat().every((r) => r.isPriceInput === false && r.kind === "statistical_indicator")).toBe(true);
  });
  it("retains the original payload for all chunks, retries only bounded lock failures and accepts dedup zero", async () => {
    const writes: Record<string, unknown>[] = [], delays: number[] = [];
    let first = true;
    const saved = await ingestCenterBatch({ rpc: async (name, args) => {
      expect(name).toBe("data_center_ingest");
      writes.push(args);
      if (first) { first = false; return { data: null, error: { code: "57014" } }; }
      return { data: (args.p_records as unknown[]).length, error: null };
    } }, "eurostat", { records, raw, url }, async (ms) => { delays.push(ms); });
    expect(saved).toBe(4976);
    expect(writes).toHaveLength(21);
    expect(delays).toEqual([250]);
    expect(writes.every((w) => w.p_body === raw && w.p_url === url && w.p_source === "eurostat")).toBe(true);
    expect(await ingestCenterBatch({ rpc: async () => ({ data: 0, error: null }) }, "eurostat", { records, raw, url })).toBe(0);
  });
  it("fails closed on validation or persistent contention without exposing SQL responses", async () => {
    let calls = 0;
    const result = { records: records.slice(0, 1), raw, url };
    await expect(ingestCenterBatch({ rpc: async () => { calls++; return { data: null, error: { code: "23514" } }; } }, "eurostat", result)).rejects.toThrow("dc_observation_write_failed");
    expect(calls).toBe(1);
    calls = 0;
    await expect(ingestCenterBatch({ rpc: async () => { calls++; return { data: null, error: { code: "55P03" } }; } }, "eurostat", result, async () => {})).rejects.toThrow("dc_ingest_storage_busy");
    expect(calls).toBe(3);
    await expect(ingestCenterBatch({ rpc: async () => ({ data: 999, error: null }) }, "eurostat", result)).rejects.toThrow("dc_ingest_result_invalid");
    const oversized = { ...records[0], provenance: { oversized: "x".repeat(524288) } } as CenterObservation;
    expect(() => centerIngestChunks([oversized])).toThrow("dc_ingest_record_too_large");
  });
  it("accepts a leading UTF-8 BOM before quoted headers without weakening malformed CSV or IMF validation", () => {
    expect(parseCenterCsv('\uFEFF"a","b"\r\n"x,y","z"\r\n')).toEqual([{ a: "x,y", b: "z" }]);
    for (const bad of ['a,b\n"unclosed,2', 'a,b\n1,2,3', 'a,b\nx"y,2']) expect(() => parseCenterCsv(bad)).toThrow();
    const csv = readFileSync("tests/fixtures/hybrid/imf-pcps.csv", "utf8");
    expect(parseImfMarkets("\uFEFF" + csv, IMF_REQUEST, now)).toEqual(parseImfMarkets(csv, IMF_REQUEST, now));
    expect(() => parseImfMarkets('{"data":{"series":[]}}', IMF_REQUEST, now)).toThrow();
  });
});
