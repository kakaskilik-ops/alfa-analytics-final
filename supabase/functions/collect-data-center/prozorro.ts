import { CenterSourceError } from "./errors.ts";
import { retryDelay } from "../collect-market-engine/sourceTypes.ts";
import { fetchFeed, limitedText } from "../_shared/network.ts";
import {
  PROZORRO_ORIGIN,
  PROZORRO_SEEDS,
  parseProzorro,
  prozorroExcerpt,
} from "../../../shared/prozorro.ts";
import {
  CONTRACT_SEEDS,
  contractExcerpt,
  contractFxUrl,
  parseContract,
} from "../../../shared/prozorroContracts.ts";
import { sourceDay } from "../../../shared/monitor.ts";
export async function collectProzorro(
  cursor: Record<string, unknown>,
  now: number,
) {
  const path = "/api/2.5/tenders",
    first =
      PROZORRO_ORIGIN +
      path +
      "?limit=100&descending=1&opt_fields=tenderID,status";
  const feedUrl = typeof cursor.next === "string" ? cursor.next : first;
  const u = new URL(feedUrl);
  if (
    u.origin !== PROZORRO_ORIGIN ||
    u.pathname !== path ||
    u.username ||
    u.password ||
    u.port
  )
    throw Error("dc_prozorro_cursor");
  const get = async (url: string) => {
    const response = await fetchFeed(url, ["public.api.openprocurement.org"], {
      Accept: "application/json",
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new CenterSourceError(
        "dc_prozorro_http_" + response.status,
        retryDelay(response.headers.get("retry-after")),
      );
    }
    return JSON.parse(await limitedText(response, 2097152));
  };
  const pending = Array.isArray(cursor.pending) ? cursor.pending : [];
  if (
    pending.length > 100 ||
    pending.some((x) => typeof x !== "string" || !/^([a-f0-9]{32})$/.test(x))
  )
    throw Error("dc_prozorro_cursor");
  let ids = pending as string[],
    seen = 0,
    next = cursor.next;
  if (!ids.length) {
    const body = await get(feedUrl);
    if (!Array.isArray(body.data) || body.data.length > 100)
      throw Error("dc_prozorro_feed_schema");
    ids = body.data
      .map((r: { id?: unknown }) => r.id)
      .filter(
        (id: unknown): id is string =>
          typeof id === "string" && /^[a-f0-9]{32}$/.test(id),
      );
    seen = body.data.length;
    next = body.next_page?.uri;
    if (next !== undefined) {
      const n = new URL(String(next));
      if (
        n.origin !== PROZORRO_ORIGIN ||
        n.pathname !== path ||
        n.username ||
        n.password ||
        n.port
      )
        throw Error("dc_prozorro_cursor");
    }
  }
  const selected = [
      ...new Set([
        ...(cursor.seeded === true ? [] : PROZORRO_SEEDS),
        ...(cursor.seeded === true ? ids.slice(0, 6) : []),
      ]),
    ],
    records = [],
    raws: unknown[] = [];
  const pendingContracts = Array.isArray(cursor.pendingContracts)
    ? cursor.pendingContracts
    : [];
  if (
    pendingContracts.length > 100 ||
    pendingContracts.some(
      (x) => typeof x !== "string" || !/^[a-f0-9]{32}$/.test(x),
    )
  )
    throw Error("dc_prozorro_contract_cursor");
  const foundContracts: string[] = [];
  for (const id of selected) {
    await new Promise((r) => setTimeout(r, 350));
    const body = await get(PROZORRO_ORIGIN + path + "/" + id);
    if (body.data?.id !== id) throw Error("dc_prozorro_id_mismatch");
    const excerpt = prozorroExcerpt(body),
      rows = parseProzorro(excerpt, now);
    if (rows.length) {
      raws.push(excerpt);
      records.push(...rows);
      foundContracts.push(
        ...(Array.isArray(body.data.contracts) ? body.data.contracts : [])
          .map((c: { id?: unknown }) => c.id)
          .filter(
            (x: unknown): x is string =>
              typeof x === "string" && /^[a-f0-9]{32}$/.test(x),
          ),
      );
    }
  }
  const queue = [
      ...new Set([...(pendingContracts as string[]), ...foundContracts]),
    ]
      .filter((x) => !CONTRACT_SEEDS.includes(x))
      .slice(0, 100),
    contractIds = [...CONTRACT_SEEDS, ...queue.slice(0, 1)],
    contracts: unknown[] = [],
    warnings: { id: string; code: string }[] = [];
  for (const id of contractIds) {
    await new Promise((r) => setTimeout(r, 350));
    try {
      const body = await get(PROZORRO_ORIGIN + "/api/2.5/contracts/" + id);
      if (body.data?.id !== id) throw Error("dc_prozorro_contract_id_mismatch");
      contracts.push(contractExcerpt(body));
    } catch (e) {
      if (e instanceof CenterSourceError && e.code === "dc_prozorro_http_404")
        warnings.push({ id, code: "contract_not_published" });
      else throw e;
    }
  }
  let fx: unknown = Array.isArray(cursor.fxRates) ? cursor.fxRates : [],
    fxRaw: unknown = null,
    fxWarning: string | null = null,
    fxNextAt =
      typeof cursor.fxNextAt === "number" && Number.isFinite(cursor.fxNextAt)
        ? cursor.fxNextAt
        : 0;
  const fxUrl = contractFxUrl(now),
    dates = new Set(
      contracts
        .map((c) =>
          sourceDay((c as { data: { dateSigned?: unknown } }).data.dateSigned),
        )
        .filter(Boolean),
    );
  if (contracts.length && now >= fxNextAt) {
    fxNextAt = now + 86400000;
    try {
      const r = await fetchFeed(fxUrl, ["api.frankfurter.dev"], {
        Accept: "application/json",
      });
      if (!r.ok) {
        fxNextAt =
          now +
          Math.max(86400, retryDelay(r.headers.get("retry-after"))) * 1000;
        await r.body?.cancel();
        throw Error("fx_http_" + r.status);
      }
      fxRaw = JSON.parse(await limitedText(r, 2097152));
      if (Array.isArray(fxRaw)) {
        const latest = fxRaw
          .filter(
            (r) =>
              r &&
              r.base === "UAH" &&
              r.quote === "USD" &&
              sourceDay(r.date) &&
              r.date <= new Date(now).toISOString().slice(0, 10),
          )
          .map((r) => r.date)
          .sort()
          .slice(-1)[0];
        if (latest) dates.add(latest);
        fx = fxRaw.filter((r) => r && dates.has(r.date)).slice(0, 8);
      } else throw Error("fx_schema");
    } catch {
      fxWarning = "dated_fx_unavailable_native_prices_preserved";
    }
  }
  for (const c of contracts) {
    try {
      const parsed = parseContract(c, fx, now);
      if (parsed.length) {
        records.push(...parsed);
        raws.push(c);
      }
    } catch (e) {
      if (e instanceof Error && e.message === "dc_contract_amount_mismatch")
        warnings.push({
          id: (c as { data: { id: string } }).data.id,
          code: "contract_amount_mismatch_quarantined",
        });
      else throw e;
    }
  }
  return {
    url: feedUrl,
    raw: JSON.stringify({
      kind: "matched_prozorro_excerpts",
      license: "https://prozorro.gov.ua/openprocurement",
      source: feedUrl,
      excerpts: raws,
      contractsEndpoint: PROZORRO_ORIGIN + "/api/2.5/contracts",
      contractWarnings: warnings,
      fx: {
        sourceUrl: fxUrl,
        attribution: "Frankfurter v2 blended reference rates",
        rightsUrl: "https://frankfurter.dev/",
        warning: fxWarning,
        response: fxRaw ?? fx,
        cached: fxRaw === null,
      },
    }),
    records,
    seen: Math.max(seen, selected.length) + contractIds.length,
    cursor: {
      next: next ?? first,
      pending: cursor.seeded === true ? ids.slice(6) : ids,
      seeded: true,
      pendingContracts: queue.slice(1),
      contractWarnings: warnings,
      fxRates: fx,
      fxNextAt,
      coverage: "bounded_feed_sampling_not_complete_procurement_market",
    },
  };
}
