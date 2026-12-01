import { readFile, writeFile, access } from "node:fs/promises";
import { createHash } from "node:crypto";
const root = "https://alfammetal.ru",
  current = JSON.parse(await readFile("dist/release.json", "utf8"));
const kept = new Set(current.assets.map((a) => a.path));
let previous = [];
const get = async (path) => {
  const r = await fetch(root + path, {
    signal: AbortSignal.timeout(20000),
    headers: { "Cache-Control": "no-cache" },
  });
  if (!r.ok) throw Error("Previous asset HTTP " + r.status);
  return r;
};
const manifest = await get("/release.json?previous=" + Date.now());
if ((manifest.headers.get("content-type") ?? "").includes("application/json")) {
  const data = await manifest.json();
  if (
    data.version !== 1 ||
    !Array.isArray(data.assets) ||
    data.assets.length > 150
  )
    throw Error("Invalid previous release manifest");
  previous = data.assets;
} else {
  // First migration: enumerate only hash-named JS/CSS files referenced by the previous module graph.
  const html = await (await get("/?previous=" + Date.now())).text();
  let pending = [...html.matchAll(/(?:src|href)="(\/assets\/[^\"]+)"/g)].map(
    (m) => m[1],
  );
  const seen = new Set();
  while (pending.length) {
    const path = pending.shift();
    if (seen.has(path)) continue;
    seen.add(path);
    if (!/^\/assets\/[\w-]+-[\w-]+\.(js|css)$/.test(path))
      throw Error("Invalid old asset path");
    const r = await get(path);
    if ((r.headers.get("content-type") ?? "").includes("text/html"))
      throw Error("HTML returned for previous module");
    const data = Buffer.from(await r.arrayBuffer());
    previous.push({
      path,
      bytes: data.length,
      sha256: createHash("sha256").update(data).digest("hex"),
    });
    for (const name of data
      .toString("utf8")
      .matchAll(
        /["'`]\.?(?:\/assets\/|\.\/)?([\w-]+-[\w-]+\.(?:js|css))["'`]/g,
      )) {
      const next = "/assets/" + name[1];
      if (!seen.has(next)) pending.push(next);
    }
    if (seen.size > 150) throw Error("Previous graph exceeds safety bound");
  }
}
let total = 0,
  copied = 0;
for (const asset of previous) {
  if (
    !/^\/assets\/[\w-]+-[\w-]+\.(js|css)$/.test(asset.path) ||
    !Number.isInteger(asset.bytes) ||
    asset.bytes > 4e6 ||
    !/^[a-f0-9]{64}$/.test(asset.sha256)
  )
    throw Error("Invalid previous asset metadata");
  total += asset.bytes;
  if (total > 15e6) throw Error("Previous release exceeds preservation budget");
  if (kept.has(asset.path)) continue;
  try {
    await access("dist" + asset.path);
    continue;
  } catch {
    /* absent */
  }
  const r = await get(asset.path);
  const content = Buffer.from(await r.arrayBuffer());
  if (
    content.length !== asset.bytes ||
    createHash("sha256").update(content).digest("hex") !== asset.sha256
  )
    throw Error("Previous asset integrity mismatch");
  await writeFile("dist" + asset.path, content);
  copied++;
}
console.log(
  `Retained ${copied} previous-release assets for already open browser tabs`,
);
