import { CenterSourceError } from "./errors.ts";
import { retryDelay } from "../collect-market-engine/sourceTypes.ts";
import { fetchFeed, limitedText } from "../_shared/network.ts";
import {
  PROZORRO_ORIGIN,
  PROZORRO_SEEDS,
  parseProzorro,
  prozorroExcerpt,
} from "../../../shared/prozorro.ts";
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
    raws = [];
  for (const id of selected) {
    await new Promise((r) => setTimeout(r, 350));
    const body = await get(PROZORRO_ORIGIN + path + "/" + id);
    if (body.data?.id !== id) throw Error("dc_prozorro_id_mismatch");
    const excerpt = prozorroExcerpt(body),
      rows = parseProzorro(excerpt, now);
    if (rows.length) {
      raws.push(excerpt);
      records.push(...rows);
    }
  }
  return {
    url: feedUrl,
    raw: JSON.stringify({
      kind: "matched_prozorro_excerpts",
      license: "https://prozorro.gov.ua/openprocurement",
      source: feedUrl,
      excerpts: raws,
    }),
    records,
    seen: Math.max(seen, selected.length),
    cursor: {
      next: next ?? first,
      pending: cursor.seeded === true ? ids.slice(6) : ids,
      seeded: true,
      coverage: "bounded_feed_sampling_not_complete_procurement_market",
    },
  };
}
