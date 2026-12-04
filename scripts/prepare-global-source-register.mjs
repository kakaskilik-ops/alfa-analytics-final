import { readFile, writeFile, mkdir } from "node:fs/promises";
import { auditGlobalSources } from "../shared/globalSourceAudit.ts";

const read = async (path, optional = false) => {
  try { return JSON.parse(await readFile(path, "utf8")); }
  catch (error) { if (optional && error.code === "ENOENT") return null; throw error; }
};
const baseline = await read("research/global-existing-audit.json"),
  catalog = await read("research/data-center-candidates.json"),
  files = [
    "docs/data-center-source-audit.json",
    "research/final-optimization-sources.json",
    "research/independent-prices-2026-12-03.json",
    "research/rare-metals-source-audit.json",
    "research/global-russia-findings.json",
    "research/global-china-findings.json",
    "research/global-india-findings.json",
    "research/global-international-findings.json",
  ], documents = [], missing = [], rawRows = [];
const collectRows = (v, inherited = {}) => {
  if (Array.isArray(v)) return v.forEach((r) => collectRows(r, inherited));
  if (!v || typeof v !== "object") return;
  for (const key of ["sources", "candidates", "sourceInvestigations", "results"]) {
    if (Array.isArray(v[key])) return collectRows(v[key], { checkedAt: v.checkedAt ?? v.reviewedAt ?? v.generatedAt ?? inherited.checkedAt });
  }
  rawRows.push({ ...inherited, ...v });
};
for (const file of files) {
  const document = await read(file, true);
  if (!document) { missing.push(file); continue; }
  documents.push(document);
  collectRows(document);
}
const privateSnapshot = await read("work/global-expansion/audit-state.json", true),
  configs = baseline.registryConfiguration ?? [],
  telemetry = privateSnapshot?.sources ?? (baseline.registeredSourceIds ?? []).map((id) => {
    const c = catalog.find((row) => row[0] === id), h = baseline.sourceHealth.find((row) => row.id === id);
    return { id, name: c?.[1], url: c?.[3], metals: c?.[4], region: c?.[5], ...h };
  });
for (const row of telemetry) Object.assign(row, configs.find((c) => c.id === row.id) ?? {});
const selectedIds = baseline.registryMetrics.selectedPriceSourceIds,
  now = Date.now(),
  audit = auditGlobalSources(documents, telemetry, selectedIds, now),
  symbols = { W: "tungsten", Mo: "molybdenum", FeMo: "ferromolybdenum", FeW: "ferrotungsten", Sn: "tin", Zn: "zinc", Cu: "copper", Al: "aluminum", Cr: "chromium", Co: "cobalt", Zr: "zirconium", Nb: "niobium", Ta: "tantalum" },
  validMetals = new Set(Object.values(symbols)),
  oldIds = new Set(baseline.registeredSourceIds),
  literal = (s) => "'" + s.replace(/'/g, "''") + "'",
  generatedIds = new Set(),
  records = audit.sources.map((s) => {
    const raw = [...rawRows].reverse().find((r) => s.ids.includes(r.id ?? r.sourceId) || s.urls.includes(r.url)),
      existingId = s.ids.find((id) => oldIds.has(id)),
      proposedId = existingId ?? s.ids.find((id) => /^[a-z0-9-]+$/.test(id)) ?? "global-" + new URL(s.urls[0]).hostname.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""),
      id = generatedIds.has(proposedId) ? proposedId + "-" + (generatedIds.size + 1) : proposedId;
    generatedIds.add(id);
    const url = s.urls.find((u) => u.startsWith("https://")) ?? s.urls[0],
      limitation = raw?.limitation ?? raw?.review ?? raw?.decision ?? raw?.purpose ?? "No validated comparable commercial price feed enabled by this audit.",
      metadata = {
        checkedAt: s.checks.map((c) => c.checkedAt).sort().at(-1) ?? null,
        researched: s.researched, registeredAtSnapshot: s.registered,
        connectedAtSnapshot: s.connected, activeAtSnapshot: s.active,
        usedInPriceAtSnapshot: s.usedInPrice,
        independentChain: s.independentChain,
        checks: s.checks,
        aliases: s.ids,
        supportedMetalsAreCandidates: true,
        candidateMetals: s.metals,
        dataType: raw?.kind ?? raw?.type ?? raw?.role ?? raw?.category ?? "research_candidate",
        updateFrequency: raw?.updateFrequency ?? "unknown",
        usageRestrictions: raw?.usageRestrictions ?? raw?.rightsStatus ?? raw?.rights ?? "No new automatic/commercial reuse permission inferred from public access.",
        connectionStatus: s.connected ? "previously_saved_observations" : "research_only_not_connected",
        rejectionReason: s.connected ? null : limitation,
        reliability: "not_scored_without_comparable_observations",
        lastObservationDate: s.lastObservationDate,
        observationsAtSnapshot: s.observations,
        acceptedAtSnapshot: s.accepted,
        acceptedIsNotValidatedPhysicalPrice: true,
      };
    return {
      id, name: s.name, category: raw?.kind ?? raw?.type ?? raw?.category ?? "research",
      home_url: url, candidate_metals: [...new Set(s.metals.map((m) => symbols[m] ?? m).filter((m) => validMetals.has(m)))],
      region: s.regions.join("; ") || "Unknown", independence_group: s.independentChain,
      rights_status: "unconfirmed", license_url: null,
      allowed_hosts: url ? [new URL(url).hostname] : [],
      can_collect: false, min_interval_seconds: 86400,
      metadata: { globalExpansionAudit: metadata },
      audit: s,
    };
  });
const output = {
  schemaVersion: 1, generatedAt: new Date(now).toISOString(), productionSnapshotAt: baseline.capturedAt,
  scope: "Actual availability checks, existing registry telemetry and selected-price input source IDs. Research-only records never activate collection.",
  importedFiles: files.filter((f) => !missing.includes(f)), missingFiles: missing,
  metrics: audit.totals,
  countingNotes: [
    "Research means a dated HTTP/transport check, including failures; it is not legal approval or a usable price feed.",
    "Registered, configured, connected, active and used in price are separate snapshot metrics.",
    "Accepted means schema-accepted contextual observations, not independently validated physical quotations.",
    "Declared independence groups require per-series review; their count is not the number of independent prices per metal.",
    "Existing source IDs/settings/history are retained. New rows are disabled and require separate adapter, rights and data validation.",
  ],
  sources: records,
};
await mkdir("work/global-expansion", { recursive: true });
await writeFile("research/global-market-source-register.json", JSON.stringify(output, null, 2) + "\n");
const seedRecords = records.filter((r) => r.home_url?.startsWith("https://")).map(({ audit: _audit, ...row }) => row),
  json = literal(JSON.stringify(seedRecords)),
  from = `jsonb_to_recordset(${json}::jsonb) as r(id text,name text,category text,home_url text,candidate_metals text[],region text,independence_group text,rights_status text,license_url text,allowed_hosts text[],can_collect boolean,min_interval_seconds integer,metadata jsonb)`;
const sql = `-- Additive research register only: never enable a new collector or overwrite existing source rights/settings.\ninsert into public.data_center_sources(id,name,category,home_url,candidate_metals,region,independence_group,rights_status,license_url,allowed_hosts,can_collect,min_interval_seconds,metadata)\nselect r.id,r.name,r.category,r.home_url,r.candidate_metals,r.region,r.independence_group,r.rights_status,r.license_url,r.allowed_hosts,false,r.min_interval_seconds,r.metadata from ${from}\non conflict(id) do nothing;\nupdate public.data_center_sources s set metadata=s.metadata || r.metadata from ${from} where s.id=r.id;\ninsert into public.data_center_health(source_id,mode,adapter_enabled) select r.id,'research',false from ${from} on conflict(source_id) do nothing;\ninsert into analytics_internal.data_center_state(source_id) select r.id from ${from} on conflict(source_id) do nothing;\n`;
await writeFile("work/global-expansion/register-seed.sql", sql, { mode: 0o600 });
console.log(JSON.stringify({ ...audit.totals, rowsPrepared: seedRecords.length, newlyResearchedRegistryRows: seedRecords.filter((r) => !oldIds.has(r.id)).length, missingFiles: missing, noCollectorsEnabled: true }));
