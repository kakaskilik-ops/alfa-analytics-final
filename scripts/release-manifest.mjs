import { readdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
const dir = resolve(process.argv[2] ?? "dist");
const assets = [];
for (const name of (await readdir(dir + "/assets")).sort()) {
  if (!/^[\w-]+\.(js|css)$/.test(name)) continue;
  const content = await readFile(dir + "/assets/" + name);
  assets.push({
    path: "/assets/" + name,
    bytes: content.length,
    sha256: createHash("sha256").update(content).digest("hex"),
  });
}
const html = await readFile(dir + "/index.html", "utf8");
const entries = [...html.matchAll(/(?:src|href)="(\/assets\/[^\"]+)"/g)].map(
  (m) => m[1],
);
if (
  !assets.length ||
  !entries.length ||
  entries.some((e) => !assets.some((a) => a.path === e))
)
  throw Error("Incomplete production asset graph");
const release =
  process.env.GITHUB_SHA ??
  execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
await writeFile(
  dir + "/release.json",
  JSON.stringify(
    {
      version: 1,
      release,
      generatedAt: new Date().toISOString(),
      entries,
      assets,
    },
    null,
    2,
  ),
);
console.log(`Release ${release.slice(0, 7)}: ${assets.length} hashed assets`);
