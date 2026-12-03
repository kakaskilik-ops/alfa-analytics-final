import { extractTextItems, getDocumentProxy } from "unpdf";
import { fetchFeed, limitedText } from "../_shared/network.ts";
import { CenterSourceError } from "./errors.ts";
import { retryDelay } from "../collect-market-engine/sourceTypes.ts";
import { guideRobotsAllowed } from "./foundry.ts";
import {
  PRODUCER_CATALOG,
  PRODUCER_DOCUMENT_HOST,
  PRODUCER_RIGHTS,
  producerDocuments,
  producerFacts,
  producerFxRequest,
  producerObservations,
  producerRightsAllowed,
} from "../../../shared/producerPrices.ts";
const AGENT = "ALFAAnalytics/1.0 (+https://alfammetal.ru)";
async function response(url: string, accept: string) {
  const u = new URL(url);
  const allowed = [
    "www.hzlindia.com",
    "www.balcoindia.com",
    "browse.vedantametalbazaar.com",
    PRODUCER_DOCUMENT_HOST,
    "api.frankfurter.dev",
  ];
  if (!allowed.includes(u.hostname)) throw Error("dc_producer_document_host");
  const r = await fetchFeed(url, [u.hostname], {
    Accept: accept,
    "User-Agent": AGENT,
  });
  if (!r.ok) {
    const wait = retryDelay(r.headers.get("retry-after"));
    await r.body?.cancel();
    throw new CenterSourceError("dc_producer_http_" + r.status, wait);
  }
  return r;
}
const read = async (url: string, max = 2097152) =>
  limitedText(
    await response(url, "text/html,text/plain,application/json;q=0.9"),
    max,
  );
const digest = async (bytes: Uint8Array) =>
  [
    ...new Uint8Array(
      await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>),
    ),
  ]
    .map((n) => n.toString(16).padStart(2, "0"))
    .join("");
async function pdfBytes(url: string) {
  const r = await response(
    url,
    "application/pdf,application/octet-stream;q=0.9",
  );
  if (Number(r.headers.get("content-length")) > 524288) {
    await r.body?.cancel();
    throw Error("dc_producer_pdf_size");
  }
  const reader = r.body?.getReader();
  if (!reader) throw Error("dc_producer_pdf_empty");
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > 524288) throw Error("dc_producer_pdf_size");
      chunks.push(value);
    }
  } catch (e) {
    await reader.cancel();
    throw e;
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const c of chunks) {
    bytes.set(c, offset);
    offset += c.length;
  }
  if (new TextDecoder().decode(bytes.slice(0, 5)) !== "%PDF-") {
    throw Error("dc_producer_pdf_signature");
  }
  return bytes;
}
function base64(bytes: Uint8Array) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 8192) {
    s += String.fromCharCode(...bytes.slice(i, i + 8192));
  }
  return btoa(s);
}
export async function collectProducers(
  cursor: Record<string, unknown>,
  now: number,
) {
  // Fail closed on new publisher restrictions. Attribution/noncommercial scope stays attached to every observation.
  const review = await Promise.all(
    Object.entries(PRODUCER_RIGHTS).map(async ([metal, url]) => {
      const u = new URL(url),
        robots = await read(u.origin + "/robots.txt", 65536);
      if (!guideRobotsAllowed(robots, u.pathname)) {
        throw Error("dc_producer_robots_disallowed");
      }
      const legal = await read(url);
      if (!producerRightsAllowed(legal)) {
        throw Error("dc_producer_rights_changed");
      }
      return {
        metal,
        url,
        sha256: await digest(new TextEncoder().encode(legal)),
      };
    }),
  );
  const robots = await read(
    "https://browse.vedantametalbazaar.com/robots.txt",
    65536,
  );
  if (!guideRobotsAllowed(robots, new URL(PRODUCER_CATALOG).pathname)) {
    throw Error("dc_producer_robots_disallowed");
  }
  const html = await read(PRODUCER_CATALOG),
    documents = producerDocuments(html, now),
    selected =
      cursor.backfilled === true
        ? documents.filter(
            (d, i, all) => all.findIndex((r) => r.metal === d.metal) === i,
          )
        : documents;
  const records = [],
    snapshots = [],
    rates = new Map<string, unknown>();
  for (const d of selected) {
    const bytes = await pdfBytes(d.url),
      hash = await digest(bytes);
    const pdf = await getDocumentProxy(bytes.slice(), {
      useSystemFonts: false,
      maxImageSize: 0,
    });
    let items;
    try {
      if (pdf.numPages > 4) throw Error("dc_producer_pdf_pages");
      items = (await extractTextItems(pdf)).items;
    } finally {
      await pdf.loadingTask.destroy();
    }
    const facts = producerFacts(items, d);
    if (!rates.has(d.date)) {
      rates.set(d.date, JSON.parse(await read(producerFxRequest(d.date))));
    }
    records.push(
      ...producerObservations(facts, d, rates.get(d.date), hash, now),
    );
    snapshots.push({ ...d, sha256: hash, pdfBase64: base64(bytes) });
  }
  if (!records.length) throw Error("dc_producer_no_observations");
  return {
    url: PRODUCER_CATALOG,
    raw: JSON.stringify({
      catalogSha256: await digest(new TextEncoder().encode(html)),
      review,
      documents: snapshots,
      fx: Object.fromEntries(rates),
    }),
    records,
    seen: records.length,
    cursor: {
      backfilled: true,
      latest: documents
        .filter((d, i, all) => all.findIndex((r) => r.metal === d.metal) === i)
        .map((d) => ({ metal: d.metal, date: d.date })),
    },
  };
}
