import { readFile, writeFile, mkdir } from "node:fs/promises";
const candidates = JSON.parse(
  await readFile("research/data-center-candidates.json", "utf8"),
);
const audit = JSON.parse(
  await readFile("docs/data-center-source-audit.json", "utf8"),
);
const symbols = {
  W: "tungsten",
  Mo: "molybdenum",
  FeMo: "ferromolybdenum",
  FeW: "ferrotungsten",
  Sn: "tin",
  Zn: "zinc",
  Cu: "copper",
  Al: "aluminum",
  Cr: "chromium",
  Co: "cobalt",
  Zr: "zirconium",
  Nb: "niobium",
  Ta: "tantalum",
};
const existing = [
  "world-bank",
  "un-comtrade",
  "nbs-circulation",
  "cftc-cot",
  "cbr",
  "frankfurter",
  "ted",
  "usaspending",
  "contracts-finder",
];
const remote = [
  "eurostat",
  "statcan",
  "ecb",
  "bank-canada",
  "find-a-tender",
  "prozorro",
  "bcrp",
];
const legal = {
  bcrp: [
    "https://estadisticas.bcrp.gob.pe/estadisticas/series/ayuda/condiciones-de-uso",
    ["estadisticas.bcrp.gob.pe"],
    "BCRPData permits full or partial reproduction with source attribution. Official API, two London statistical price reference series; retain upstream Reuters lineage. This does not grant access to the underlying Reuters feed, confirm cash/futures basis or allow a commercial assessment claim. Owner-private reference use only.",
  ],
  prozorro: [
    "https://prozorro.gov.ua/openprocurement",
    ["public.api.openprocurement.org", "prozorro.gov.ua"],
    "Official public API permits free reuse including commercial use with attribution; published data only. No private documents/contacts, no inheritance of tender quantities into awards or contracts.",
  ],
  "world-bank": [
    "https://www.worldbank.org/en/about/legal/terms-of-use-for-datasets",
    ["thedocs.worldbank.org", "www.worldbank.org", "api.worldbank.org"],
    "Monthly historical reference data only; preserve existing source attribution and exceptions",
  ],
  "un-comtrade": [
    "https://comtradeplus.un.org/UsageRights",
    ["comtradeapi.un.org"],
    "Existing free preview; official trade statistics, mixed HS and estimation flags retained",
  ],
  "nbs-circulation": [
    "https://www.stats.gov.cn/wzgl/202302/t20230217_1912857.html",
    ["www.stats.gov.cn"],
    "Section III statistical data reuse; accurate meaning/attribution, unknown VAT, period average",
  ],
  "cftc-cot": [
    "https://www.cftc.gov/WebPolicy/index.htm",
    ["publicreporting.cftc.gov", "www.cftc.gov"],
    "Federal government positions/open interest; no physical purchase interpretation",
  ],
  cbr: [
    "https://www.cbr.ru/development/SXML/",
    ["www.cbr.ru", "cbr.ru"],
    "Existing official reference FX; no real-time exchange claim",
  ],
  frankfurter: [
    "https://frankfurter.dev/",
    ["api.frankfurter.dev", "api.frankfurter.app"],
    "Existing FX aggregator; underlying provider lineage retained, no independent quote claim",
  ],
  ted: [
    "https://ted.europa.eu/en/legal-notice",
    ["ted.europa.eu", "api.ted.europa.eu"],
    "Official Search API metadata, no third-party attachments or personal contacts exposed",
  ],
  usaspending: [
    "https://www.usaspending.gov/about",
    ["www.usaspending.gov", "api.usaspending.gov"],
    "Public federal spending; cumulative obligations are not contract/unit prices",
  ],
  "contracts-finder": [
    "https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/",
    ["www.contractsfinder.service.gov.uk"],
    "OGL v3, existing metadata pipeline; current upstream error not hidden",
  ],
  "find-a-tender": [
    "https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/",
    ["www.find-tender.service.gov.uk"],
    "OGL v3 verified in real API package. Bounded cursor scan; exclude equipment/services, no total-to-kg price conversion",
  ],
  eurostat: [
    "https://ec.europa.eu/eurostat/help/copyright-notice",
    ["ec.europa.eu"],
    "Free commercial/noncommercial reuse with attribution. German reporter only; Swiss/Liechtenstein declaring-country exception not used. Values/masses are statistics, not spot",
  ],
  statcan: [
    "https://www.statcan.gc.ca/en/reference/licence",
    ["www150.statcan.gc.ca", "www.statcan.gc.ca"],
    "Statistics Canada Open Licence. Table 16100019 quantity/stock series; no logos; suppressed values excluded; concentrate/recoverable/refined separate",
  ],
  ecb: [
    "https://www.ecb.europa.eu/services/disclaimer/html/index.en.html",
    ["data-api.ecb.europa.eu"],
    "ECB statistical data reuse with attribution, available free; derived quantities disclosed; no framing of ECB pages",
  ],
  "bank-canada": [
    "https://www.bankofcanada.ca/terms/",
    ["www.bankofcanada.ca"],
    "Terms 1.1-1.3 allow attributed content reuse; daily average FX series, no logo or third-party content. Respect limits",
  ],
};
const registration = {
  "lme-mifid": {
    url: "https://datalicensing.lme.com/Data-Services",
    service: "MiFID II Data Services, free delayed internal-use feed",
    instruction:
      "Owner is arranging the free account. Store issued LME_MIFID_USERNAME and LME_MIFID_PASSWORD in ALFA Supabase Secrets; no payment details, passwords in chat or paid next-day feed. Actual entitlement must be verified.",
  },
  "sam-gov": {
    url: "https://sam.gov/content/account-details",
    service: "SAM.gov public Contract Opportunities API key",
    instruction:
      "Create a free owner account, obtain the public API key under Account Details. Do not send it in chat; integration and account-specific limits still need validation.",
  },
  "census-trade": {
    url: "https://api.census.gov/data/key_signup.html",
    service: "US Census Data API key",
    instruction:
      "Free owner API key is available. Current endpoint was blocked by Cloudflare; a key is not promised to resolve that restriction. No bypass.",
  },
  "mercado-publico": {
    url: "https://api.mercadopublico.cl/",
    service: "Mercado Publico official API ticket",
    instruction:
      "Request an owner-issued free ticket if the current service permits it. Do not use shared demo/third-party credentials. Terms and live access remain to be verified.",
  },
};
const groups = {
  bcrp: "reuters_london_reference",
  wolfram: "sandvik",
  sandvik: "sandvik",
  statcan: "statcan-nrcan",
  nrcan: "statcan-nrcan",
  ecb: "ecb",
  frankfurter: "provider_lineage_requires_review",
  "nbs-circulation": "nbs-sci",
  freeport: "freeport-climax",
};
const records = candidates.map(
  ([id, name, category, url, metals, region, purpose]) => {
    const a = audit.sources.find((s) => s.id === id);
    if (!a) throw Error("Unscreened candidate: " + id);
    const l = legal[id],
      rights = l
        ? "approved_open"
        : registration[id]
          ? "registration_required"
          : [
                "bgs",
                "cme-comex",
                "shfe",
                "ine",
                "asian-metal",
                "fastmarkets",
                "mysteel",
                "smm",
                "chinatungsten",
                "metalshub",
                "alibaba",
              ].includes(id)
            ? "permission_required"
            : ["gfex", "dce", "jpx", "bse-stara", "bursa-malaysia"].includes(id)
              ? "not_applicable"
              : "unconfirmed";
    return {
      id,
      name,
      category,
      home_url: url,
      candidate_metals: metals.split(" ").map((m) => {
        if (!symbols[m]) throw Error("Unknown metal " + m);
        return symbols[m];
      }),
      region,
      independence_group: groups[id] ?? null,
      rights_status: rights,
      license_url: l?.[0] ?? null,
      allowed_hosts: l?.[1] ?? [new URL(url).hostname],
      can_collect: !!l,
      min_interval_seconds:
        id === "cftc-cot"
          ? 21600
          : ["find-a-tender", "prozorro"].includes(id)
            ? 3600
            : 86400,
      metadata: {
        purpose,
        research: a,
        legalReview: l
          ? {
              date: "2026-12-02",
              scope: "owner_private_evidence_only",
              conditions: l[2],
              url: l[0],
            }
          : {
              status: rights,
              note:
                id === "bgs"
                  ? "Dataset-specific IPR allows noncommercial academic/research use; commercial/third-party use requires permission despite generic OGL page. Not collected."
                  : "Page availability is not legal permission or a working data integration.",
            },
        registration: registration[id] ?? null,
        qualityEvidence: l
          ? "Official structured channel; semantics checked, not proof of a commercial metal price"
          : "Not assessed for ingestion",
        sourceMode: existing.includes(id)
          ? "existing_pipeline"
          : remote.includes(id)
            ? "remote"
            : "research",
        adapterEnabled: existing.includes(id) || remote.includes(id),
      },
    };
  },
);
const literal = (s) => "'" + s.replace(/'/g, "''") + "'";
const json = literal(JSON.stringify(records));
const sql = `insert into public.data_center_sources(id,name,category,home_url,candidate_metals,region,independence_group,rights_status,license_url,allowed_hosts,can_collect,min_interval_seconds,metadata)
select r.id,r.name,r.category,r.home_url,r.candidate_metals,r.region,r.independence_group,r.rights_status,r.license_url,r.allowed_hosts,r.can_collect,r.min_interval_seconds,r.metadata from jsonb_to_recordset(${json}::jsonb) as r(id text,name text,category text,home_url text,candidate_metals text[],region text,independence_group text,rights_status text,license_url text,allowed_hosts text[],can_collect boolean,min_interval_seconds integer,metadata jsonb)
on conflict(id) do nothing;
insert into public.data_center_health(source_id,mode,adapter_enabled) select id,metadata->>'sourceMode',(metadata->>'adapterEnabled')::boolean from public.data_center_sources on conflict(source_id) do nothing;
insert into analytics_internal.data_center_state(source_id) select id from public.data_center_sources on conflict(source_id) do nothing;
`;
await mkdir("work/data-center", { recursive: true });
await writeFile("work/data-center/catalog-seed.sql", sql, { mode: 0o600 });
await writeFile(
  "work/data-center/catalog-records.json",
  JSON.stringify(records, null, 2),
  { mode: 0o600 },
);
console.log(
  JSON.stringify({
    candidates: records.length,
    approvedChannels: records.filter((r) => r.can_collect).length,
    existingPipelines: existing.length,
    newAdapters: remote.length,
    registeredIsNotConnected: true,
  }),
);
