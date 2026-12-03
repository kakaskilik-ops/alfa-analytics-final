import { readFileSync } from "node:fs";
import {
  parseImfMarkets,
  IMF_REQUEST,
  type RelatedMarketPoint,
} from "../../shared/imfMarkets.ts";
export const hybridNow = Date.parse("2026-12-03T00:00:00Z");
export function actualHybridPoints(): RelatedMarketPoint[] {
  return parseImfMarkets(
    readFileSync("tests/fixtures/hybrid/imf-pcps.csv", "utf8"),
    IMF_REQUEST,
    hybridNow,
  ).map((r) => ({
    code: String(r.specification.code),
    date: r.periodStart!,
    value: r.value!,
    sourceUrl: r.sourceUrl,
    unit: r.unit!,
    role: String(r.specification.role),
    upstream: String(r.specification.upstream),
    specification: String(r.specification.description),
  }));
}
