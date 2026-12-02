import { open, readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
import { runFreeMarketEngine } from "../shared/freeMarketEngine.ts";

const args = process.argv.slice(2);
async function boundedJson(path) {
  const s = await stat(path);
  if (!s.isFile() || s.size > 2 * 1024 * 1024)
    throw Error("invalid_input_file");
  const bytes = await readFile(path);
  if (bytes.length > 2 * 1024 * 1024) throw Error("invalid_input_file");
  return {
    value: JSON.parse(bytes.toString("utf8")),
    sha256: createHash("sha256").update(bytes).digest("hex"),
  };
}
try {
  if (
    args.length !== 6 ||
    args[0] !== "--input" ||
    args[2] !== "--registry" ||
    args[4] !== "--output"
  )
    throw Error(
      "usage: npm run prices:assess -- --input INPUT --registry TRUSTED_REGISTRY --output NEW_PRIVATE_REPORT",
    );
  const inputPath = resolve(args[1]),
    registryPath = resolve(args[3]),
    outputPath = resolve(args[5]);
  if (
    inputPath === registryPath ||
    [inputPath, registryPath].includes(outputPath)
  )
    throw Error("separate_files_required");
  const [input, registry] = await Promise.all([
    boundedJson(inputPath),
    boundedJson(registryPath),
  ]);
  const result = runFreeMarketEngine(input.value, registry.value);
  // EXCL prevents overwriting an existing file or following an existing output symlink.
  const output = await open(outputPath, "wx", 0o600);
  try {
    await output.writeFile(
      JSON.stringify(
        {
          ...result,
          inputSha256: input.sha256,
          registrySha256: registry.sha256,
        },
        null,
        2,
      ) + "\n",
    );
  } finally {
    await output.close();
  }
  // No raw offers, personal data or source permission documents in terminal logs.
  console.log(
    JSON.stringify({
      output: outputPath,
      configuredMetals: result.metals.filter((m) => m.status === "evaluated")
        .length,
      calculatedMetals: result.calculatedMetalCount,
      marketGoalComplete: false,
      budgetUsd: 0,
    }),
  );
} catch (error) {
  const message = error instanceof Error ? error.message : "engine_failed";
  const allowed = [
    "invalid_engine_input",
    "ambiguous_source_registry",
    "invalid_engine_metal",
    "duplicate_engine_specification",
    "invalid_input_file",
    "separate_files_required",
  ];
  console.error(
    message.startsWith("usage:") || allowed.includes(message)
      ? message
      : "engine_failed_check_private_inputs_or_output_path",
  );
  process.exitCode = 1;
}
