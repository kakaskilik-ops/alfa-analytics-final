import { it, expect } from "vitest";
import {
  mkdtempSync,
  writeFileSync,
  readFileSync,
  statSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

it("runs the actual zero-cost CLI, protects its report and never overwrites it or logs malformed private input", () => {
  const dir = mkdtempSync(join(tmpdir(), "alfa-free-engine-test-"));
  const input = join(dir, "input.json"),
    registry = join(dir, "registry.json"),
    output = join(dir, "report.json");
  try {
    writeFileSync(
      input,
      JSON.stringify({
        observedOn: "2026-01-01",
        audience: "private",
        observations: [],
        specifications: [],
        fx: [],
      }),
    );
    writeFileSync(registry, "[]");
    const args = [
      "--experimental-strip-types",
      "scripts/assess-free-market.mjs",
      "--input",
      input,
      "--registry",
      registry,
      "--output",
      output,
    ];
    const run = () =>
      spawnSync(process.execPath, args, { encoding: "utf8", timeout: 10000 });
    const first = run();
    expect(first.status).toBe(0);
    const report = readFileSync(output, "utf8");
    expect(JSON.parse(report)).toMatchObject({
      calculatedMetalCount: 0,
      benchmarkAccuracy: "not_established",
      budget: { allowedCost: 0, networkRequests: 0 },
    });
    expect(JSON.parse(report).metals).toHaveLength(13);
    expect(JSON.parse(report).inputSha256).toMatch(/^[a-f0-9]{64}$/);
    if (process.platform !== "win32")
      expect(statSync(output).mode & 0o777).toBe(0o600);
    expect(run().status).toBe(1);
    expect(readFileSync(output, "utf8")).toBe(report);
    const marker = "TEST_ONLY_PRIVATE_INPUT_MUST_NOT_BE_LOGGED";
    writeFileSync(input, `{${marker}`);
    const malformed = run();
    expect(malformed.status).toBe(1);
    expect(malformed.stdout + malformed.stderr).not.toContain(marker);
    expect(readFileSync(output, "utf8")).toBe(report);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
