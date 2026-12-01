import { readFile, readdir, writeFile } from "node:fs/promises";
const dir = process.argv[2] ?? "dist";
const files = (await readdir(dir + "/assets")).filter((n) =>
  /^[\w-]+\.(js|css)$/.test(n),
);
if (files.length > 85) throw Error("Asset header rule limit exceeded");
// Unknown assets/404s are never immutable. Only files actually present receive long caching.
const rules = files
  .map(
    (n) =>
      `/assets/${n}\n  ! Cache-Control\n  Cache-Control: public, max-age=31536000, immutable`,
  )
  .join("\n");
await writeFile(
  dir + "/_headers",
  (await readFile("public/_headers", "utf8")) + "\n" + rules + "\n",
);
