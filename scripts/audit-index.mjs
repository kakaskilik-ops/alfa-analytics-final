/** Offline owner-private audit. No network, database mutations, benchmark fitting or live publication. */
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { resolve, relative, dirname } from "node:path";
import {
  auditComparison,
  auditFreshness,
  auditIndependence,
} from "../shared/indexAudit.ts";
const args = Object.fromEntries(
  process.argv.slice(2).map((s) => {
    const [k, ...v] = s.replace(/^--/, "").split("=");
    return [k, v.join("=")];
  }),
);
if (!args.before || !args.candidate || !args.controls || !args.out)
  throw Error(
    "Use --before=private.json --candidate=private.json --controls=private.json --out=work/private-audit.json",
  );
const destination = resolve(args.out),
  rel = relative(process.cwd(), destination);
if (!rel.startsWith("work/") && !rel.startsWith("../"))
  throw Error(
    "Audit contains private reference values; choose ignored work/ or a location outside the public repository",
  );
const read = async (p) => JSON.parse(await readFile(p, "utf8"));
const snapshot = await read(args.before),
  before = snapshot.reports?.[0]?.report ?? snapshot.report ?? snapshot,
  candidate = await read(args.candidate),
  after = candidate.report ?? candidate,
  controls = await read(args.controls);
if (
  before.scope !== "owner_experimental" ||
  after.scope !== "owner_experimental" ||
  before.metals.length !== 13 ||
  after.metals.length !== 13 ||
  new Set(after.metals.map((m) => m.metalId)).size !== 13
)
  throw Error("Requires complete saved 13-metal reports");
const rows = after.metals.map((m) => {
  const old = before.metals.find((r) => r.metalId === m.metalId);
  if (!old) throw Error("Mismatched metal sets");
  const inputs =
    m.analytical?.inputs ??
    m.commercialInputs?.map((r) => ({
      sourceId: r.sourceId,
      publisher: r.publisherId,
    })) ??
    [];
  const observation = {
    metalId: m.metalId,
    usdKg: m.usdKg,
    observedOn: m.sourceAsOf,
    massBasis: m.massBasis,
    spec: m.comparisonSpec ?? null,
    sourceDocumentVerified: m.commercialValidated === true,
    rightsConfirmed: !!m.comparisonSpec,
  };
  const comparisons = controls
    .filter((c) => c.metalId === m.metalId)
    .map((c) => ({
      provider: c.provider,
      controlUsdKg: c.usdKg,
      controlDate: c.observedOn,
      dateWindow: c.dateWindow,
      controlSpec: c.description,
      ...auditComparison(observation, c),
    }));
  return {
    metalId: m.metalId,
    symbol: m.symbol,
    name: m.material,
    oldUsdKg: old.usdKg,
    proposedUsdKg: m.usdKg,
    oldRubKg: old.rubKg,
    proposedRubKg: m.rubKg,
    oldSourceDate: old.sourceAsOf,
    sourceDate: m.sourceAsOf,
    calculatedOn: m.calculatedOn,
    minimum: m.minimum,
    maximum: m.maximum,
    rangeEvidence: m.rangeEvidence,
    massBasis: m.massBasis,
    taxStatus: m.taxStatus,
    specification: m.specification,
    category: m.categoryLabel,
    algorithm: m.analytical?.method ?? m.research?.method ?? null,
    independentSources: m.independentSources,
    lineage: auditIndependence(inputs),
    freshness: auditFreshness(m.sourceAsOf, m.calculatedOn),
    sources: inputs.map((i) => ({
      id: i.sourceId,
      chain: i.publisher,
      url: i.sourceUrl,
      date: i.date,
      value: i.price,
      basis: i.massBasis,
      tax: i.taxStatus,
      fx: i.fx,
    })),
    comparisons,
    limitations: m.analytical?.limitations ?? m.missing,
  };
});
const audit = {
  generatedAt: new Date().toISOString(),
  scope: "owner_private_offline_audit",
  publicationAuthorized: false,
  beforeCalculatedAt: before.generatedAt,
  candidateCalculatedAt: after.generatedAt,
  rows,
  comparableSmm: rows.filter((r) =>
    r.comparisons.some((c) => c.provider === "smm" && c.comparable),
  ).length,
  comparableArgus: rows.filter((r) =>
    r.comparisons.some((c) => c.provider === "argus" && c.comparable),
  ).length,
  calculated: rows.filter((r) => r.proposedUsdKg !== null).length,
  sourceCountIsNotVerification: true,
};
await mkdir(dirname(destination), { recursive: true });
await writeFile(destination, JSON.stringify(audit, null, 2) + "\n", {
  mode: 0o600,
});
console.log(
  JSON.stringify({
    path: destination,
    rows: rows.length,
    calculated: audit.calculated,
    comparableSmm: audit.comparableSmm,
    comparableArgus: audit.comparableArgus,
    productionMutations: 0,
  }),
);
