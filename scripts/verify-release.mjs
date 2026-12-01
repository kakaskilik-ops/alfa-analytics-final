import { createHash } from "node:crypto";
const root = new URL(process.argv[2] ?? "https://alfammetal.ru").origin;
let report;
for (let attempt = 0; attempt < 6; attempt++) {
  try {
    const headers = { "Cache-Control": "no-cache" };
    const r = await fetch(root + "/release.json?verify=" + Date.now(), {
      headers,
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) throw Error("Release manifest unavailable");
    report = await r.json();
    if (
      process.env.EXPECTED_RELEASE &&
      report.release !== process.env.EXPECTED_RELEASE
    )
      throw Error("Previous release still served");
    for (const asset of report.assets) {
      if (!/^\/assets\/[\w-]+\.(js|css)$/.test(asset.path))
        throw Error("Unsafe asset path");
      const a = await fetch(root + asset.path, {
          signal: AbortSignal.timeout(20000),
        }),
        body = Buffer.from(await a.arrayBuffer());
      if (
        !a.ok ||
        !(
          asset.path.endsWith(".css")
            ? /^text\/css\b/i
            : /^(?:application|text)\/(?:java|ecma)script\b/i
        ).test(a.headers.get("content-type") ?? "") ||
        createHash("sha256").update(body).digest("hex") !== asset.sha256
      )
        throw Error("Asset not available: " + asset.path);
    }
    const html = await fetch(root + "/?verify=" + Date.now(), {
      headers,
      signal: AbortSignal.timeout(15000),
    });
    const text = await html.text();
    if (!html.ok || !report.entries.every((e) => text.includes(e)))
      throw Error("HTML and release manifest mismatch");
    const missing = await fetch(root + "/assets/missing-release-check.js", {
      signal: AbortSignal.timeout(15000),
    });
    if (missing.status !== 404)
      throw Error("Missing module must return 404, never cached SPA HTML");
    if (!(missing.headers.get("cache-control") ?? "").includes("no-store"))
      throw Error(
        "Missing modules must not be stored in CDN or browser caches",
      );
    console.log(
      JSON.stringify({
        release: report.release,
        assets: report.assets.length,
        allHashesVerified: true,
        htmlMatches: true,
        missingAssetStatus: missing.status,
      }),
    );
    process.exit(0);
  } catch (error) {
    if (attempt === 5) throw error;
    await new Promise((r) => setTimeout(r, 5000));
  }
}
