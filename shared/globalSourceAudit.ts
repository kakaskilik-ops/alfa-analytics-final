/** Reporting only: never changes source permissions, observations or the pricing core. */
type Row = Record<string, unknown>;
export interface SourceAuditCheck {
  checkedAt: string;
  url: string;
  httpStatus: number | null;
  error: string | null;
}
export interface AuditedSource {
  identity: string;
  ids: string[];
  name: string;
  urls: string[];
  metals: string[];
  regions: string[];
  independentChain: string | null;
  checks: SourceAuditCheck[];
  researched: boolean;
  registered: boolean;
  configured: boolean;
  connected: boolean;
  active: boolean;
  usedInPrice: boolean;
  observations: number;
  accepted: number;
  quarantined: number;
  upstreamSuccessAt: string | null;
  lastObservationDate: string | null;
}
const object = (v: unknown): Row =>
  v !== null && typeof v === "object" && !Array.isArray(v) ? v as Row : {};
const text = (v: unknown) => typeof v === "string" && v.trim() ? v.trim() : null;
const date = (v: unknown) => {
  const s = text(v);
  return s && Number.isFinite(Date.parse(s)) ? s : null;
};
const count = (v: unknown) =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : 0;
const list = (v: unknown): string[] => Array.isArray(v)
  ? v.flatMap((s) => text(s) ? [text(s)!] : [])
  : text(v)?.split(/[;,\s]+/).filter(Boolean) ?? [];

/** Preserve price-series query parameters; only remove fragments and tracking parameters. */
export function canonicalSourceUrl(input: unknown): string | null {
  const s = text(input);
  if (!s) return null;
  try {
    const u = new URL(s);
    if (!["http:", "https:"].includes(u.protocol) || u.username || u.password) return null;
    u.hash = "";
    for (const k of [...u.searchParams.keys()]) {
      if (/^(utm_.+|fbclid|gclid)$/i.test(k)) u.searchParams.delete(k);
    }
    u.searchParams.sort();
    return u.href;
  } catch { return null; }
}

function flattened(document: unknown, inherited: Row = {}): Row[] {
  if (Array.isArray(document)) {
    // Existing 139-row candidate catalogue is deliberately not successful research evidence.
    if (document.length >= 4 && typeof document[0] === "string" && typeof document[3] === "string") {
      const [id, name, category, url, metals, region, note] = document;
      return [{ ...inherited, id, name, category, url, metals, region, note }];
    }
    return document.flatMap((d) => flattened(d, inherited));
  }
  const r = object(document);
  const checksAt = date(r.checkedAt ?? r.checked_at ?? r.reviewedAt ?? r.reviewedOn ?? r.generatedAt ?? inherited.checkedAt);
  for (const key of ["sources", "results", "checks", "candidates", "sourceInvestigations"]) {
    if (Array.isArray(r[key])) return flattened(r[key], { checkedAt: checksAt });
  }
  return Object.keys(r).length ? [{ ...inherited, ...r }] : [];
}
const sourceId = (r: Row) => text(r.id ?? r.sourceId ?? r.source_id ?? r.key);
const sourceUrl = (r: Row) => canonicalSourceUrl(r.url ?? r.home_url ?? r.sourceUrl ?? r.endpoint);

/**
 * Registry telemetry must come from the actual source-status view. A candidate's
 * `connected`, `working`, or adapter label is never evidence of a successful import.
 */
export function auditGlobalSources(
  documents: unknown[],
  registryTelemetry: unknown[] = [],
  usedPriceSourceIds: string[] = [],
  now = Date.now(),
): { sources: AuditedSource[]; totals: Record<string, number> } {
  const sources: AuditedSource[] = [], byId = new Map<string, AuditedSource>(),
    byUrl = new Map<string, AuditedSource>(), used = new Set(usedPriceSourceIds),
    conflictingChains = new WeakSet<AuditedSource>();
  const upsert = (r: Row) => {
    const id = sourceId(r), url = sourceUrl(r);
    if (!id && !url) return null;
    let s = (id ? byId.get(id) : null) ?? (url ? byUrl.get(url) : null);
    if (!s) {
      s = { identity: id ? `id:${id}` : `url:${url}`, ids: [], name: text(r.name ?? r.source ?? r.title) ?? id ?? url!, urls: [], metals: [], regions: [], independentChain: null, checks: [], researched: false, registered: false, configured: false, connected: false, active: false, usedInPrice: false, observations: 0, accepted: 0, quarantined: 0, upstreamSuccessAt: null, lastObservationDate: null };
      sources.push(s);
    }
    if (id) { byId.set(id, s); if (!s.ids.includes(id)) s.ids.push(id); }
    if (url) { byUrl.set(url, s); if (!s.urls.includes(url)) s.urls.push(url); }
    s.metals = [...new Set([...s.metals, ...list(r.metals ?? r.candidate_metals ?? r.symbols ?? r.targetMetals)])];
    s.regions = [...new Set([...s.regions, ...list(r.region ?? r.country ?? r.market)])];
    const chain = text(r.independence_group ?? r.independenceGroup ?? r.chainId ?? r.independentChain);
    if (chain && !/(unknown|unconfirmed|undisclosed|requires_review)/i.test(chain) && !conflictingChains.has(s)) {
      // Conflicting attributions do not establish independence.
      if (s.independentChain && s.independentChain !== chain) { s.independentChain = null; conflictingChains.add(s); }
      else s.independentChain = chain;
    }
    return s;
  };
  for (const r of documents.flatMap((d) => flattened(d))) {
    // A heading or narrative record with an ID but no URL is not a new source.
    if (!sourceUrl(r) && !byId.has(sourceId(r) ?? "")) continue;
    const s = upsert(r);
    if (!s) continue;
    const http = object(r.http), probe = object(r.probe),
      checkedAt = date(r.checkedAt ?? r.checked_at ?? r.checkedOn ?? http.checkedAt),
      statusValue = r.httpStatus ?? r.http_status ?? r.statusCode ?? http.status ?? probe.status ?? r.status,
      status = typeof statusValue === "number" && Number.isInteger(statusValue) && statusValue >= 100 && statusValue <= 599 ? statusValue : null,
      error = text(r.error ?? r.errorCode ?? http.error ?? probe.error);
    if (checkedAt && Date.parse(checkedAt) <= now + 120000 && (status !== null || error)) {
      const check = { checkedAt, url: sourceUrl(r) ?? s.urls[0] ?? "", httpStatus: status, error };
      if (!s.checks.some((c) => JSON.stringify(c) === JSON.stringify(check))) s.checks.push(check);
      s.researched = true;
    }
  }
  for (const input of registryTelemetry) {
    const r = object(input), s = upsert(r);
    if (!s) continue;
    s.registered = true;
    s.configured ||= r.adapter_enabled === true || r.can_collect === true || r.adapterEnabled === true;
    s.observations = Math.max(s.observations, count(r.observations));
    s.accepted = Math.max(s.accepted, count(r.accepted));
    s.quarantined = Math.max(s.quarantined, count(r.quarantined));
    s.connected = s.observations > 0;
    const success = date(r.upstream_success_at ?? r.upstreamSuccessAt),
      interval = count(r.min_interval_seconds ?? r.intervalSeconds),
      error = text(r.error_code ?? r.error),
      freshSuccess = !!success && Date.parse(success) <= now + 120000 && interval > 0 && now - Date.parse(success) <= interval * 2000;
    s.upstreamSuccessAt = success;
    s.lastObservationDate = date(r.last_observation_date ?? r.lastObservationDate);
    s.active = s.connected && r.working === true && !error && freshSuccess;
  }
  for (const s of sources) s.usedInPrice = s.ids.some((id) => used.has(id));
  const priceSources = sources.filter((s) => s.usedInPrice);
  return { sources, totals: {
    candidates: sources.length,
    researched: sources.filter((s) => s.researched).length,
    registered: sources.filter((s) => s.registered).length,
    configured: sources.filter((s) => s.configured).length,
    connected: sources.filter((s) => s.connected).length,
    active: sources.filter((s) => s.active).length,
    usedInPrice: priceSources.length,
    declaredIndependentChains: new Set(sources.map((s) => s.independentChain).filter(Boolean)).size,
    priceChainsWithKnownAttribution: new Set(priceSources.map((s) => s.independentChain).filter(Boolean)).size,
    priceSourcesWithoutChainAttribution: priceSources.filter((s) => !s.independentChain).length,
  } };
}
