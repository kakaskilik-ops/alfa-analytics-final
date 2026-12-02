import { readFile, writeFile, mkdir } from "node:fs/promises";
import { createHash } from "node:crypto";
// Explicit, read-only research; not a production collector or a licence decision.
if (!process.argv.includes("--live"))
  throw Error(
    "Pass --live to inspect the documented candidate pages; no database writes.",
  );
const candidates = JSON.parse(
  await readFile("research/data-center-candidates.json", "utf8"),
);
await mkdir("work/data-center/research", { recursive: true });
let index = 0;
const result = [];
const hostTail = new Map();
const root = (host) =>
  host
    .replace(/^www\./, "")
    .split(".")
    .slice(-2)
    .join(".");
async function inspect(c) {
  const [id, name, category, url, symbols, region, purpose] = c;
  const out = {
    id,
    name,
    category,
    url,
    symbols: symbols.split(" "),
    region,
    purpose,
    checkedAt: new Date().toISOString(),
    depth: "access_and_channel_screen",
    rights: "unconfirmed",
    connected: false,
  };
  try {
    let at = new URL(url),
      r;
    for (let redirects = 0; redirects < 4; redirects++) {
      const host = at.hostname,
        next = hostTail.get(host) ?? 0;
      if (next > Date.now())
        await new Promise((resolve) => setTimeout(resolve, next - Date.now()));
      hostTail.set(host, Date.now() + 1200);
      r = await fetch(at, {
        redirect: "manual",
        signal: AbortSignal.timeout(15000),
        headers: {
          "User-Agent":
            "ALFA-Analytics-Source-Research/1.0 (+https://alfammetal.ru)",
          Accept: "text/html,application/json;q=0.9",
        },
      });
      if (![301, 302, 303, 307, 308].includes(r.status)) break;
      const location = r.headers.get("location");
      await r.body?.cancel();
      if (!location) throw Error("redirect_without_location");
      const target = new URL(location, at);
      if (
        target.protocol !== "https:" ||
        target.username ||
        target.password ||
        target.port ||
        root(target.hostname) !== root(new URL(url).hostname)
      ) {
        out.redirectTarget = target.href;
        out.access = "external_redirect_not_followed";
        break;
      }
      at = target;
    }
    out.status = r.status;
    out.effectiveUrl = r.url;
    out.contentType = r.headers.get("content-type");
    let size = 0,
      body = "",
      complete = true;
    if (!out.redirectTarget) {
      const reader = r.body?.getReader(),
        decoder = new TextDecoder();
      if (reader)
        for (;;) {
          const x = await reader.read();
          if (x.done) break;
          size += x.value.length;
          if (size > 1048576) {
            complete = false;
            await reader.cancel();
            break;
          }
          body += decoder.decode(x.value, { stream: true });
        }
      body += decoder.decode();
    }
    out.bytesRead = size;
    out.fullResponse = complete;
    out.sha256 = createHash("sha256").update(body).digest("hex");
    out.title = (body.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "")
      .replace(/\s+/g, " ")
      .slice(0, 200);
    const challenge =
      /cf-chl-|challenge-platform|captcha|HW_CHECK|Access Denied|Just a moment/i.test(
        body,
      );
    out.access ??= challenge
      ? "challenge_or_access_restriction"
      : r.ok
        ? "page_accessible_not_data_connected"
        : "http_unavailable";
    out.legalLinks = [
      ...body.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi),
    ]
      .filter((m) =>
        /terms|copyright|licen[cs]|legal|услов|著作|版权|使用/i.test(
          m[1] + m[2],
        ),
      )
      .slice(0, 6)
      .flatMap((m) => {
        try {
          return [new URL(m[1], at).href];
        } catch {
          return [];
        }
      });
    await writeFile(`work/data-center/research/${id}.response`, body, {
      mode: 0o600,
    });
  } catch (e) {
    out.access =
      e.name === "TimeoutError" ? "timeout" : "transport_or_response_error";
    out.errorCode = e.name;
  }
  result.push(out);
  await writeFile(
    "work/data-center/research-progress.json",
    JSON.stringify(result, null, 2),
  );
}
await Promise.all(
  Array.from({ length: 6 }, async () => {
    while (index < candidates.length) await inspect(candidates[index++]);
  }),
);
result.sort((a, b) => a.id.localeCompare(b.id));
const report = {
  checkedAt: new Date().toISOString(),
  scope:
    `${candidates.length} potential channels screened, not ${candidates.length} connected or legally approved sources`,
  sources: result,
};
await writeFile(
  "docs/data-center-source-audit.json",
  JSON.stringify(report, null, 2) + "\n",
);
console.log(
  JSON.stringify({
    candidates: result.length,
    access: result.reduce(
      (a, r) => ((a[r.access] = (a[r.access] ?? 0) + 1), a),
      {},
    ),
    connectedByThisScript: 0,
  }),
);
