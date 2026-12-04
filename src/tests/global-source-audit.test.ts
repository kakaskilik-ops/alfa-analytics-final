import { describe, expect, it } from "vitest";
import { auditGlobalSources, canonicalSourceUrl } from "../../shared/globalSourceAudit";

const now = Date.parse("2026-12-03T23:40:00Z");
describe("evidence-based global source counts", () => {
  it("does not turn a candidate catalogue or configured adapter into successful research or saved observations", () => {
    const r = auditGlobalSources([
      [["candidate", "Candidate", "producer", "https://example.test/prices", "W Mo", "RU", "API claimed"]],
      { id: "candidate", url: "https://example.test/prices", connected: true, working: true, decision: "adapter_available" },
    ], [{ id: "candidate", adapter_enabled: true, observations: 0, connected: true, working: true }], [], now);
    expect(r.totals).toMatchObject({ candidates: 1, researched: 0, registered: 1, configured: 1, connected: 0, active: 0, usedInPrice: 0 });
  });
  it("deduplicates exact identities and repeated checks while counting mirrors as one declared chain", () => {
    const r = auditGlobalSources([{ checkedAt: "2026-12-03", sources: [
      { id: "producer", url: "https://producer.test/p?utm_source=x", status: 200, independenceGroup: "producer-original" },
      { id: "producer", url: "https://producer.test/p", status: 200, independenceGroup: "producer-original" },
      { id: "mirror", url: "https://mirror.test/p", status: 403, independenceGroup: "producer-original" },
    ] }], [], [], now);
    expect(r.totals).toMatchObject({ candidates: 2, researched: 2, connected: 0, declaredIndependentChains: 1 });
    expect(r.sources[0].checks).toHaveLength(1);
  });
  it("separates saved history, current upstream health, price use and source observation dates", () => {
    const r = auditGlobalSources([], [
      { id: "old", observations: 500, accepted: 500, working: false, error_code: "dc_csv_quote", upstream_success_at: "2026-12-01T10:00:00Z", min_interval_seconds: 86400 },
      { id: "fresh-fetch-old-price", observations: 5, accepted: 5, working: true, upstream_success_at: "2026-12-03T23:35:00Z", min_interval_seconds: 86400, last_observation_date: "2026-11-16", independence_group: "publisher" },
      { id: "context", observations: 80, accepted: 80, working: true, upstream_success_at: "2026-12-01T10:00:00Z", min_interval_seconds: 3600 },
    ], ["old", "fresh-fetch-old-price"], now);
    expect(r.totals).toMatchObject({ registered: 3, connected: 3, active: 1, usedInPrice: 2, priceChainsWithKnownAttribution: 1, priceSourcesWithoutChainAttribution: 1 });
    expect(r.sources[1].lastObservationDate).toBe("2026-11-16");
    expect(r.sources[2].usedInPrice).toBe(false);
  });
  it("preserves meaningful series and drops tracking or credentials; future checks do not qualify", () => {
    expect(canonicalSourceUrl("https://x.test/data?metal=W&utm_campaign=x#price")).toBe("https://x.test/data?metal=W");
    expect(canonicalSourceUrl("https://user:password@x.test/data")).toBeNull();
    const r = auditGlobalSources([{ checkedAt: "2026-12-04", sources: [
      { url: "https://x.test/data?metal=W", status: 200 },
      { url: "https://x.test/data?metal=Mo", status: 200 },
    ] }], [], [], now);
    expect(r.totals.candidates).toBe(2);
    expect(r.totals.researched).toBe(0);
  });
  it("normalizes real nested Russian probes and Chinese/Indian audit schemas", () => {
    const r = auditGlobalSources([
      { reviewedAt: "2026-12-03", sources: [{ id: "ru", url: "https://ru.test/", http: { checkedAt: "2026-12-03", status: 200 }, targetMetals: ["W"] }] },
      { candidates: [{ id: "cn", url: "https://cn.test/", checkedAt: "2026-12-03", statusCode: 503, status: "unavailable" }] },
      { sourceInvestigations: [{ id: "in", url: "https://in.test/", checkedAt: "2026-12-03", probe: { status: 406, error: "http_406" } }] },
    ], [], [], now);
    expect(r.totals.researched).toBe(3);
    expect(r.totals.connected).toBe(0);
    expect(r.sources[0].metals).toEqual(["W"]);
  });
});
